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
    assert.equal((await request("/api/impersonate/current")).status, 200);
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
    assert.ok(workflow.intakeBlockedReason, "workflow placement never authorizes unverified commercial commands");
    assert.equal(body.quote.storageExistingMeasurementsAvailable, false);
    assert.equal(body.quote.inventoryItems[0].quantity, 7);
    assert.equal((await request(`${path}/fixture-closed`)).status, 410);
    await db.execute(sql`ALTER TABLE quotes RENAME COLUMN commercial_stage TO fixture_retained_stage`);
    assert.equal((await request(path)).status, 503);
    const failedDetail = await request(`${path}/fixture-saved`);
    assert.equal(failedDetail.status, 503);
    assert.deepEqual(await failedDetail.json(), {
      code: "QUOTE_DETAIL_UNAVAILABLE", message: "Quote could not be loaded. Please retry.",
    });
    await db.execute(sql`ALTER TABLE quotes RENAME COLUMN fixture_retained_stage TO commercial_stage`);
    await read(); // Retry after actual required-schema recovery, not an empty success.
    identity = "";
    assert.equal((await request(path)).status, 401);
    assert.equal((await request(`${path}/fixture-saved`)).status, 401);
    identity = "fixture-client";
    assert.equal((await request(path)).status, 403);
    assert.equal((await request(`${path}/fixture-saved`)).status, 403);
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
