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
    // Absent optional measurements match the existing rehearsal. Remove a
    // commercial dependency only in this disposable, marker-verified fixture.
    await db.execute(sql`ALTER TABLE quote_offer_revisions RENAME COLUMN snapshot TO fixture_retained_snapshot`);
    assert.equal((await read()).commercialEvidenceUnavailable, true);
    const detail = await request(`${path}/fixture-saved`);
    assert.equal(detail.status, 200);
    const body = await detail.json();
    assert.equal(body.quote.commercialState, "needs_review");
    assert.equal(body.quote.commercialEvidenceUnavailable, true);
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
