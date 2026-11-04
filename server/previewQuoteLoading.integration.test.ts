import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { freshLaunchState } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { installPrivateConsole } from "./privateLogging";
import { readFile } from "node:fs/promises";
import { storage } from "./storage";
import { quoteAcquisitionReady } from "./services/quoteAcquisitionMetadata";
import { makeAcquisitionTouch } from "@shared/quoteAttribution";

test("admin HTTP list/detail retry, denied access and retained closures with missing optional schema", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_preview_quote_session";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  let identity = "fixture-root";
  mock.method(clerkClient.sessions, "getSession", async () => ({ status: "active", userId: identity }));
  mock.method(clerkClient.users, "getUser", async () => ({
    id: identity, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: identity === "fixture-root" ? INITIAL_ADMIN_EMAIL : "client@example.test",
      verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).auth = Object.assign(() => ({
      tokenType: "session_token", userId: identity || null, sessionId: identity || null,
    }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  const logs: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  try {
    await registerRoutes(server, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); assert.ok(address && typeof address !== "string");
    const request = (path: string) => fetch(`http://127.0.0.1:${address.port}${path}`);
    const session = await request("/api/impersonate/current");
    assert.equal(session.status, 200);
    const actor = (await session.json()).user.id;
    await db.execute(sql`INSERT INTO users(id,email,full_name) VALUES ('fixture-customer','customer@example.test','Synthetic customer')`);
    await db.execute(sql`INSERT INTO quotes(id,user_id,from_address,to_address,home_size,service_mode,is_partial,quote_origin)
      VALUES ('fixture-saved','fixture-customer','Synthetic origin','Synthetic destination','studio','general_move',false,'public'),
      ('fixture-closed','fixture-customer','Synthetic origin','Synthetic destination','studio','general_move',true,'assisted')`);
    await db.execute(sql`INSERT INTO inventory_items(quote_id,item_name,quantity) VALUES ('fixture-saved','Synthetic chair',7)`);
    await db.execute(sql`INSERT INTO assisted_draft_closures(quote_id,discarded_by) VALUES ('fixture-closed','fixture-customer')`);
    const path = "/api/admin/quotes";
    const read = async () => {
      const response = await request(path);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.quotes.length, 1);
      assert.equal(body.quotes[0].user.id, "fixture-customer");
      assert.equal(body.quotes[0].inventoryItems[0].quantity, 7);
      return body.quotes[0];
    };
    assert.equal((await read()).commercialEvidenceUnavailable, false);
    // Both alerted endpoints used to SELECT missing optional columns and fail.
    // Rename and restore the real fixture column to retain its original type.
    await db.execute(sql`ALTER TABLE quote_offer_revisions RENAME COLUMN snapshot TO fixture_saved_snapshot`);
    try {
      const workspaceResponse = await request(`${path}/fixture-saved/review-workspace`);
      assert.equal(workspaceResponse.status, 200);
      const workspace = await workspaceResponse.json();
      assert.equal(workspace.availability, "setup_required");
      assert.equal(workspace.editable, false);
      assert.equal(workspace.readOnly, true);
      assert.equal(workspace.quote.fromAddress, "Synthetic origin");
      assert.equal(workspace.quote.inventoryItems[0].quantity, 7);
      const finalResponse = await request(`${path}/fixture-saved/final-review`);
      assert.equal(finalResponse.status, 200);
      const final = await finalResponse.json();
      assert.equal(final.availability, "setup_required");
      assert.equal(final.readOnly, true);
      assert.equal("offers" in final, false, "unknown offers must not be represented as an empty list");
      assert.equal("calculated" in final, false, "setup absence does not fabricate calculation evidence");
    } finally {
      await db.execute(sql`ALTER TABLE quote_offer_revisions RENAME COLUMN fixture_saved_snapshot TO snapshot`);
    }
    for (const suffix of ["review-workspace", "final-review"]) {
      const restored = await request(`${path}/fixture-saved/${suffix}`);
      assert.equal(restored.status, 200);
      assert.notEqual((await restored.json()).availability, "setup_required");
    }
    const first = makeAcquisitionTouch({ landingPage: "/", capturedAt: Date.now() - 1000, utmSource: "google" })!;
    const latest = makeAcquisitionTouch({ landingPage: "/quote", capturedAt: Date.now(), utmSource: "instagram" })!;
    const acquisition = { version: 1 as const, first, latest };
    await db.execute(sql`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode,is_partial,quote_origin,created_by_admin_id,acting_employee_id,utm_source)
      VALUES ('fixture-open','Synthetic origin','Synthetic destination','studio','general_point_to_point',true,'assisted',${actor},${actor},'legacy')`);
    const optionalReads = async (available: boolean, evidence: unknown) => {
      const list = await request(path);
      assert.equal(list.status, 200);
      const saved = (await list.json()).quotes.find((q: any) => q.id === "fixture-saved");
      assert.equal(saved.acquisitionAvailable, available);
      assert.deepEqual(saved.acquisition, evidence);
      const detail = await request(`${path}/fixture-saved`);
      assert.equal(detail.status, 200);
      assert.deepEqual((await detail.json()).quote.acquisition, evidence);
      for (const prefix of ["/api/admin/assisted-quotes", "/api/admin/quotes/assisted"]) {
        const drafts = await request(`${prefix}/drafts`);
        assert.equal(drafts.status, 200);
        const open = (await drafts.json()).drafts.find((q: any) => q.id === "fixture-open");
        assert.ok(open);
        assert.equal(open.acquisitionAvailable, available);
        assert.equal(open.utmSource, "legacy");
        const resumed = await request(`${prefix}/drafts/fixture-open`);
        assert.equal(resumed.status, 200);
        assert.equal((await resumed.json()).quote.acquisitionAvailable, available);
        const metrics = await request(`${prefix}/metrics`);
        assert.equal(metrics.status, 200);
        assert.ok((await metrics.json()).startedCount >= 1);
      }
    };
    await optionalReads(false, null);
    await db.execute(sql`ALTER TABLE quotes ADD COLUMN acquisition jsonb`);
    await db.execute(sql`UPDATE quotes SET acquisition=${JSON.stringify(acquisition)}::jsonb WHERE id='fixture-saved'`);
    await optionalReads(true, acquisition); // Installed history remains visible without write authority.
    assert.equal(await quoteAcquisitionReady(), false);
    await assert.rejects(storage.updateQuote("fixture-open", { acquisition, contactName: "Must roll back" }),
      (error: any) => error.code === "QUOTE_ACQUISITION_UNAVAILABLE");
    assert.equal((await storage.getQuote("fixture-open"))!.contactName, null);
    const migration = await readFile("migrations/0068_quote_acquisition.sql", "utf8");
    await db.execute(sql.raw(migration));
    assert.equal(await quoteAcquisitionReady(), true);
    await optionalReads(true, acquisition);
    await storage.updateQuote("fixture-open", { acquisition });
    await assert.rejects(storage.updateQuote("fixture-saved", { acquisition: { ...acquisition, latest: first } }));
    for (const damage of [
      "ALTER TABLE quotes DISABLE TRIGGER quote_acquisition_guard",
      "DROP TRIGGER quote_acquisition_guard ON quotes",
      "CREATE OR REPLACE FUNCTION guard_quote_acquisition() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$",
      "DROP TRIGGER quote_acquisition_guard ON quotes; CREATE TRIGGER quote_acquisition_guard AFTER UPDATE OF acquisition ON quotes FOR EACH ROW EXECUTE FUNCTION guard_quote_acquisition()",
    ]) {
      await db.execute(sql.raw(damage));
      assert.equal(await quoteAcquisitionReady(), false);
      await optionalReads(true, acquisition);
      await assert.rejects(storage.updateQuote("fixture-open", { acquisition }),
        (error: any) => error.code === "QUOTE_ACQUISITION_UNAVAILABLE");
      await db.execute(sql.raw(migration));
    }
    await db.execute(sql`DELETE FROM quotes WHERE id='fixture-open'`);
    await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name)
      VALUES ('fixture-mover','fixture-customer','Historical Mover')`);
    await db.execute(sql`INSERT INTO quote_invitations(id,quote_id,mover_profile_id,status,email_status,message)
      VALUES ('fixture-invitation','fixture-saved','fixture-mover','accepted','sent','Original invitation')`);
    await db.execute(sql`INSERT INTO quote_bids(id,quote_id,mover_profile_id,invitation_id,amount,notes)
      VALUES ('fixture-bid','fixture-saved','fixture-mover','fixture-invitation',1200,'Original bid')`);
    await db.execute(sql`ALTER TABLE quote_bids DROP COLUMN round_id, DROP COLUMN bid_terms;
      ALTER TABLE quote_invitations DROP COLUMN round_id, DROP COLUMN delivery_evidence`);
    const retained = await read();
    assert.equal(retained.biddingMetadataUnavailable, true);
    assert.equal(retained.bids[0].notes, "Original bid");
    assert.equal(retained.invitations[0].message, "Original invitation");
    assert.deepEqual(retained.bids[0].biddingMetadataAvailability, { roundId: false, bidTerms: false });
    const retainedDetail = await request(`${path}/fixture-saved`);
    assert.equal(retainedDetail.status, 200);
    assert.equal((await retainedDetail.json()).quote.bids[0].amount, "1200.00");
    const denied = await fetch(`http://127.0.0.1:${address.port}${path}/fixture-saved/sourcing/bidding/close`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${address.port}` },
      body: JSON.stringify({ key: "fixture-command", expectedVersion: 0, expectedReviewVersion: 0,
        expectedCommercialVersion: 0, roundId: "unknown" }),
    });
    assert.equal(denied.status, 503);
    const filtered = await request(`${path}?status=${retained.commercialState}`);
    assert.equal(filtered.status, 200);
    assert.equal((await filtered.json()).quotes[0].bids[0].notes, "Original bid");
    // Absent optional measurements match the existing rehearsal. Remove a
    // commercial dependency only in this disposable, marker-verified fixture.
    await db.execute(sql`ALTER TABLE quote_offer_revisions RENAME COLUMN snapshot TO fixture_retained_snapshot`);
    assert.equal((await read()).commercialEvidenceUnavailable, true);
    const detail = await request(`${path}/fixture-saved`);
    assert.equal(detail.status, 200);
    const body = await detail.json();
    assert.equal(body.quote.commercialState, "submitted_new");
    assert.equal(body.quote.commercialEvidenceUnavailable, true);
    const commercial = await request("/api/admin/quotes/fixture-saved/commercial");
    assert.equal(commercial.status, 200);
    const workflow = await commercial.json();
    assert.equal(workflow.stage, "submitted_new");
    assert.equal(workflow.commercialEvidenceUnavailable, true);
    assert.equal(workflow.fullyPaid, null, "unavailable evidence is not evidence of unpaid status");
    assert.deepEqual(workflow.transitions, []);
    assert.equal(workflow.intakeBlockedReason, null, "ownership-only review entry is independent of optional evidence; downstream transitions remain unavailable");
    assert.equal(body.quote.storageExistingMeasurementsAvailable, false);
    assert.equal(body.quote.inventoryItems[0].quantity, 7);
    assert.equal((await request(`${path}/fixture-closed`)).status, 410);
    await db.execute(sql`ALTER TABLE quotes RENAME COLUMN commercial_stage TO fixture_retained_stage`);
    assert.equal((await request(path)).status, 503);
    assert.equal((await request("/api/admin/assisted-quotes/drafts")).status, 503);
    assert.equal((await request("/api/admin/assisted-quotes/metrics")).status, 500);
    const failedDetail = await request(`${path}/fixture-saved`);
    assert.equal(failedDetail.status, 503);
    assert.deepEqual(await failedDetail.json(), {
      code: "QUOTE_VIEW_UNAVAILABLE", message: "Quote viewing authority could not be verified. Please retry.",
    });
    await db.execute(sql`ALTER TABLE quotes RENAME COLUMN fixture_retained_stage TO commercial_stage`);
    await read(); // Retry after actual required-schema recovery, not an empty success.
    assert.equal((await request("/api/admin/assisted-quotes/drafts")).status, 200);
    assert.equal((await request("/api/admin/assisted-quotes/metrics")).status, 200);
    identity = "";
    assert.equal((await request(path)).status, 401);
    assert.equal((await request(`${path}/fixture-saved`)).status, 401);
    assert.equal((await request("/api/admin/assisted-quotes/drafts")).status, 401);
    assert.equal((await request("/api/admin/assisted-quotes/metrics")).status, 401);
    identity = "fixture-client";
    assert.equal((await request(path)).status, 403);
    assert.equal((await request(`${path}/fixture-saved`)).status, 403);
    assert.equal((await request("/api/admin/assisted-quotes/drafts")).status, 403);
    assert.equal((await request("/api/admin/assisted-quotes/metrics")).status, 403);
    const client = await (await request("/api/impersonate/current")).json();
    await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES (${client.user.id},'client')`);
    await db.execute(sql`INSERT INTO quotes(id,user_id,from_address,to_address,home_size,service_mode,is_partial)
      VALUES ('fixture-client-owned',${client.user.id},'Synthetic origin','Synthetic destination','studio','general_move',false)`);
    const preference = await fetch(`http://127.0.0.1:${address.port}/api/client/quotes/fixture-client-owned/preferences`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bidRankings: [{ bidId: "fixture-bid", rank: 1 }] }),
    });
    assert.equal(preference.status, 409, "Historical read compatibility must not reopen direct bid writes");
    assert.ok(logs.map(line => JSON.parse(line)).some(event =>
      event.stage === "quote-base" && event.missingIdentifiers?.includes("quotes.commercial_stage")));
    assert.ok(!logs.join("\n").includes("customer@example.test"));
  } finally {
    restore();
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    server.closeAllConnections();
    await pool.end();
  }
});
