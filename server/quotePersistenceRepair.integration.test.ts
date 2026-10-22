import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { sql } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase, closeQuoteDatabase } from "./db";
import { initializeQuotePersistence, inspectQuotePersistenceSchema, QUOTE_SAVING_REPAIR_DIGEST } from "./quotePersistenceRepair";
import { isQuotePersistenceRoute, setQuotePersistenceReady } from "./quotePersistenceContext";
import { registerRoutes } from "./routes";
import { requestLogging, installPrivateConsole } from "./privateLogging";
import { storageRentalIntentForQuote } from "../shared/storageRentalIntent";

test("approved quote repair preserves legacy data and enables only quote requests, not general writes or outbound", { timeout: 90_000 }, async () => {
  process.env.NODE_ENV = "production";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.MIGRATION_MODE = "true";
  process.env.SESSION_SECRET = "synthetic_quote_persistence_secret";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.QUOTE_SAVING_REPAIR_APPROVAL = QUOTE_SAVING_REPAIR_DIGEST;
  // Match the actual production connection option, but only in this disposable
  // database whose isolated marker was verified before importing this test.
  pool.options.options = "-c default_transaction_read_only=on";
  const admin = getAccountDatabase();
  // Reproduce the reported deployment mismatch: the only unavailable quote
  // columns are separately rolled-out existing-bodega measurements.
  await admin.execute(sql`ALTER TABLE quotes ADD COLUMN storage_existing_area_m2 numeric,
    ADD COLUMN storage_existing_height_m numeric`);
  await admin.execute(sql`ALTER TABLE quotes DROP COLUMN storage_existing_area_m2,
    DROP COLUMN storage_existing_height_m`);
  assert.deepEqual(await inspectQuotePersistenceSchema(), []);
  const statement = await readFile("quote-saving-repair.sql", "utf8");
  assert.equal(createHash("sha256").update(statement).digest("hex"), QUOTE_SAVING_REPAIR_DIGEST);
  const legacyId = randomUUID();
  await admin.execute(sql`INSERT INTO quotes(id, from_address, to_address, home_size, service_mode, status, workflow_status)
    VALUES (${legacyId}, 'Synthetic old origin', 'Synthetic old destination', 'medium', 'general_move', 'pending', 'intake')`);
  const original = await admin.execute(sql`SELECT to_jsonb(q) AS record FROM quotes q WHERE id=${legacyId}`);
  await admin.execute(sql.raw(`DROP TABLE guest_quote_submissions; DROP TABLE quote_access_rate_limits;
    ALTER TABLE quotes DROP COLUMN commercial_stage, DROP COLUMN commercial_version,
      DROP COLUMN owner_at_send_id, DROP COLUMN owner_at_confirmation_id,
      DROP COLUMN commercial_sent_at, DROP COLUMN commercial_confirmed_at,
      DROP COLUMN commercial_closed_reason, DROP COLUMN final_review`));
  assert.equal((await inspectQuotePersistenceSchema()).length, 3);
  const logs: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  let server: ReturnType<typeof createServer> | undefined;
  try {
    // Approval mismatch must neither repair nor enable scoped writes.
    process.env.QUOTE_SAVING_REPAIR_APPROVAL = "not-approved";
    await initializeQuotePersistence();
    assert.equal((await inspectQuotePersistenceSchema()).length, 3);
    process.env.QUOTE_SAVING_REPAIR_APPROVAL = QUOTE_SAVING_REPAIR_DIGEST;
    await initializeQuotePersistence();
    assert.deepEqual(await inspectQuotePersistenceSchema(), []);
    const repaired = await admin.execute(sql`SELECT to_jsonb(q) AS record FROM quotes q WHERE id=${legacyId}`);
    assert.deepEqual(repaired.rows[0].record, original.rows[0].record, "Legacy business data must be unchanged");
    await initializeQuotePersistence();
    assert.equal((await admin.execute(sql`SELECT count(*)::int AS count FROM quotes`)).rows[0].count, 1);
    await admin.execute(sql`UPDATE ustorage_settings SET general_moves_enabled = true`);
    const app = express();
    app.use(express.json());
    app.use(requestLogging);
    app.use((req, _res, next) => {
      (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: null, sessionId: null }),
        { [Symbol.for("@clerk/express.auth")]: true });
      next();
    });
    server = createServer(app);
    await registerRoutes(server, app);
    app.post("/api/fixture-general-writes", async (_req, res) => {
      try {
        await db.execute(sql`INSERT INTO quotes(from_address,to_address) VALUES ('Forbidden', 'Forbidden')`);
        res.sendStatus(200);
      } catch (error: any) { res.status(503).json({ code: error.cause?.code || error.code }); }
    });
    await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const post = (path: string, body: unknown) => fetch(base + path, {
      method: "POST", headers: { "Content-Type": "application/json", "Accept-Language": "es" },
      body: JSON.stringify(body),
    });
    const input = {
      quoteSessionId: `qs_${randomUUID()}`, fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
      contactName: "Synthetic client", contactEmail: "synthetic@example.test", homeSize: "medium",
      moveAvailabilityStart: "2035-02-01", moveAvailabilityEnd: "2035-02-03",
      preferredMoveDates: ["2035-02-02"], blockedMoveDates: [],
      inventoryItems: [{ name: "Synthetic chair", quantity: 2, category: "chairs", room: "living" }],
    };
    setQuotePersistenceReady(false);
    const paused = await post("/api/quotes/partial", input);
    assert.equal(paused.status, 503);
    assert.equal((await paused.json()).code, "QUOTE_SAVING_UNAVAILABLE");
    assert.ok(paused.headers.get("X-Request-ID"));
    await initializeQuotePersistence();
    const first = await post("/api/quotes/partial", input);
    assert.equal(first.status, 200, await first.clone().text());
    const { quote } = await first.json();
    const retry = await post("/api/quotes/partial", input);
    assert.equal(retry.status, 200, await retry.clone().text());
    assert.equal((await retry.json()).quote.id, quote.id);
    // Reproduce the wizard's needs-unit path: an unset decision is rejected,
    // then explicitly continuing without reserving permits the same draft.
    const undecided = await post("/api/quotes/partial", {
      ...input, storageContractStatus: "needs_unit", storageRentalIntent: null,
    });
    assert.equal(undecided.status, 200, await undecided.clone().text());
    const incomplete = await post(`/api/quotes/${quote.id}/submit`, input);
    assert.equal(incomplete.status, 422);
    const continued = await post("/api/quotes/partial", {
      ...input, storageContractStatus: "needs_unit",
      storageRentalIntent: storageRentalIntentForQuote("needs_unit", null),
    });
    assert.equal(continued.status, 200, await continued.clone().text());
    assert.equal((await continued.json()).quote.id, quote.id);
    const receipt = await post(`/api/quotes/${quote.id}/submit`, input);
    assert.equal(receipt.status, 200, await receipt.clone().text());
    assert.deepEqual(Object.keys(await receipt.json()), ["reference"]);
    const guest = await admin.execute(sql`SELECT is_partial, user_id FROM quotes WHERE id=${quote.id}`);
    assert.equal(guest.rows[0].is_partial, false);
    assert.equal(guest.rows[0].user_id, null);
    assert.equal((await admin.execute(sql`SELECT count(*)::int AS count FROM guest_quote_submissions`)).rows[0].count, 1);
    const unrelated = await post("/api/fixture-general-writes", {});
    assert.equal(unrelated.status, 503);
    assert.equal((await unrelated.json()).code, "25006");
    assert.equal((await db.execute(sql`SELECT current_setting('transaction_read_only') AS mode`)).rows[0].mode, "on");
    assert.equal(process.env.MIGRATION_MODE, "true");
    assert.ok(logs.some(line => line.includes('"event":"quote.schema_repair"') && line.includes('"result":"completed"')));
    assert.ok(logs.some(line => line.includes('"quoteStage":"readiness"')));
    assert.ok(!logs.join("\n").includes("synthetic@example.test"));
    // Unknown schema drift is not a license to apply unrelated migrations.
    await admin.execute(sql`ALTER TABLE quotes DROP COLUMN from_address`);
    await initializeQuotePersistence();
    const refused = await post("/api/quotes/partial", input);
    assert.equal(refused.status, 503);
    assert.ok((await inspectQuotePersistenceSchema()).some(item => item.columns.includes("from_address")));
  } finally {
    setQuotePersistenceReady(false);
    restore();
    await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
    await closeQuoteDatabase();
    await closeAccountDatabase();
    await pool.end();
  }
});

test("write scope excludes admin, finance, workers, telemetry, arbitrary paths and read methods", () => {
  for (const path of ["/quotes/partial", "/quotes/calculate-estimate", "/quotes/example/submit",
    "/quotes/example/link-user", "/quote-access/claim", "/quote-access/prepare"]) {
    assert.equal(isQuotePersistenceRoute("POST", path), true, path);
    assert.equal(isQuotePersistenceRoute("GET", path), false, path);
  }
  for (const path of ["/admin/quotes", "/quotes", "/quotes/example/pay", "/internal/workers/run",
    "/track/pageview", "/quotes/example/submit/extra", "/roles", "/toku/checkout"]) {
    assert.equal(isQuotePersistenceRoute("POST", path), false, path);
  }
});
