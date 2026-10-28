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
import { storage } from "./storage";
import { inspectProspectWriteReadiness, QuoteSavingUnavailable } from "./services/quoteProspectReadiness";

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
  await admin.execute(sql`ALTER TABLE quotes ADD COLUMN fixture_preserved_metadata jsonb
    DEFAULT '{"reviewed":true}'::jsonb`);
  await admin.execute(sql`INSERT INTO quotes(id, from_address, to_address, home_size, service_mode, status, workflow_status)
    VALUES (${legacyId}, 'Synthetic old origin', 'Synthetic old destination', 'medium', 'general_move', 'pending', 'intake')`);
  const original = await admin.execute(sql`SELECT to_jsonb(q) AS record FROM quotes q WHERE id=${legacyId}`);
  assert.deepEqual(await inspectProspectWriteReadiness(admin), [],
    "The schema export must independently contain the complete prospect contract");
  const sequenceBeforePreparation = await admin.execute(sql`SELECT last_value, is_called FROM quote_number_seq`);
  const nativeGuards = () => admin.execute(sql`SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid) AS definition
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY c.relname,t.tgname`);
  const guardsBeforePreparation = await nativeGuards();
  // Rehearse the approved managed-development delta on this disposable target,
  // not on the restored database. Neither startup nor the old hash-approved
  // repair may manufacture these newly required objects.
  await admin.execute(sql.raw(`DROP TABLE quote_prospects, client_prospects, quote_client_intakes;
    ALTER TABLE quotes DROP COLUMN sourcing_required, DROP COLUMN sourcing_version`));
  await initializeQuotePersistence();
  assert.ok((await inspectProspectWriteReadiness(admin)).length > 0);
  assert.deepEqual((await inspectQuotePersistenceSchema()).map(item => item.columns),
    [["sourcing_required", "sourcing_version"]]);
  await admin.transaction(async tx => {
    await tx.execute(sql.raw(await readFile("migrations/0030_claimable_client_profiles.sql", "utf8")));
    await tx.execute(sql`ALTER TABLE quotes ADD COLUMN sourcing_required boolean NOT NULL DEFAULT false,
      ADD COLUMN sourcing_version integer NOT NULL DEFAULT 0`);
  });
  assert.deepEqual(await inspectProspectWriteReadiness(admin), []);
  assert.deepEqual(await inspectQuotePersistenceSchema(), []);
  assert.deepEqual((await admin.execute(sql`SELECT to_jsonb(q) AS record FROM quotes q WHERE id=${legacyId}`)).rows,
    original.rows, "The bounded preparation must preserve existing records and optional metadata");
  assert.deepEqual((await admin.execute(sql`SELECT last_value, is_called FROM quote_number_seq`)).rows,
    sequenceBeforePreparation.rows, "Preparation must not allocate or reset quote numbers");
  assert.deepEqual((await nativeGuards()).rows, guardsBeforePreparation.rows,
    "Preparation must preserve database-native guards");
  assert.deepEqual((await admin.execute(sql`SELECT
    (SELECT count(*)::int FROM quote_client_intakes) AS intakes,
    (SELECT count(*)::int FROM client_prospects) AS prospects,
    (SELECT count(*)::int FROM quote_prospects) AS links`)).rows, [{ intakes: 0, prospects: 0, links: 0 }],
    "Schema preparation must not backfill historical quotes or contacts");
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
      contactName: "Synthetic client", contactEmail: "synthetic@example.test", contactPhone: "+52 55 0000 1234", homeSize: "medium",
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
    assert.deepEqual(await inspectProspectWriteReadiness(admin), [],
      "The exported schema must include native prospect guards without a test-only migration");
    const allocation = async () => (await admin.execute(sql`SELECT last_value, is_called FROM quote_number_seq`)).rows;
    const counts = async () => (await admin.execute(sql`SELECT
      (SELECT count(*)::int FROM quotes) AS quotes,
      (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM client_prospects) AS prospects,
      (SELECT count(*)::int FROM quote_prospects) AS links,
      (SELECT count(*)::int FROM quote_client_intakes) AS intakes`)).rows;

    // Reproduce each production-missing relation without manufacturing tables
    // on startup. Check both the startup flag and a stale ready flag at runtime.
    for (const table of ["quote_client_intakes", "client_prospects", "quote_prospects"]) {
      const sequenceBefore = await allocation();
      await admin.execute(sql.raw(`ALTER TABLE ${table} RENAME TO fixture_hidden_${table}`));
      try {
        await initializeQuotePersistence();
        const startupBlocked = await post("/api/quotes/partial", input);
        assert.equal(startupBlocked.status, 503);
        setQuotePersistenceReady(true);
        for (const contact of [input, { ...input, contactEmail: undefined, contactName: undefined }]) {
          const blocked = await post("/api/quotes/partial", contact);
          assert.equal(blocked.status, 503, await blocked.clone().text());
          const payload = await blocked.json();
          assert.equal(payload.code, "QUOTE_SAVING_UNAVAILABLE");
          assert.equal(payload.outcome, "not_saved");
          assert.match(payload.supportReference, /^[a-f0-9-]{36}$/);
          assert.ok(!JSON.stringify(payload).includes(table));
          assert.ok(!JSON.stringify(payload).includes("synthetic@example.test"));
        }
        await assert.rejects(storage.createQuote({ fromAddress: "Synthetic blocked origin", toAddress: "Synthetic blocked destination" }),
          QuoteSavingUnavailable);
        assert.deepEqual(await allocation(), sequenceBefore, "Schema failure must precede sequence allocation");
        assert.equal((await admin.execute(sql`SELECT count(*)::int AS count FROM quotes`)).rows[0].count, 1);
      } finally {
        await admin.execute(sql.raw(`ALTER TABLE fixture_hidden_${table} RENAME TO ${table}`));
        await initializeQuotePersistence();
      }
    }
    // A table-only readiness probe is insufficient: lifecycle and uniqueness
    // safeguards must be represented in the schema export and remain installed.
    for (const [disable, restoreGuard] of [
      ["ALTER TABLE client_prospects RENAME CONSTRAINT client_prospects_lifecycle TO fixture_hidden_guard",
        "ALTER TABLE client_prospects RENAME CONSTRAINT fixture_hidden_guard TO client_prospects_lifecycle"],
      ["ALTER TABLE quote_prospects RENAME CONSTRAINT quote_prospects_state TO fixture_hidden_guard",
        "ALTER TABLE quote_prospects RENAME CONSTRAINT fixture_hidden_guard TO quote_prospects_state"],
      ["ALTER INDEX client_prospects_claimable_email RENAME TO fixture_hidden_index",
        "ALTER INDEX fixture_hidden_index RENAME TO client_prospects_claimable_email"],
    ]) {
      const sequenceBefore = await allocation();
      await admin.execute(sql.raw(disable));
      try {
        const gaps = await inspectProspectWriteReadiness(admin);
        assert.ok(gaps.length > 0);
        assert.ok(gaps.every(gap => gap.missingIdentifiers.length === gap.missingCount));
        const blocked = await post("/api/quotes/partial", input);
        assert.equal(blocked.status, 503);
        const payload = await blocked.json();
        const failure = logs.map(line => JSON.parse(line)).findLast(record =>
          record.event === "quote.persistence_failed" && record.supportReference === payload.supportReference);
        assert.equal(failure.reason, "quote-schema-not-ready");
        assert.deepEqual(failure.missingIdentifiers, [...new Set(gaps.flatMap(gap => gap.missingIdentifiers))]);
        assert.deepEqual(await allocation(), sequenceBefore);
      } finally { await admin.execute(sql.raw(restoreGuard)); }
    }

    // A failure after prospect allocation still rolls the entire quote/user/
    // role/intake/link transaction back. A retry is a new attempt, not a replay
    // of outbound delivery, and must not duplicate the saved quote.
    const beforeFailure = await counts();
    await admin.execute(sql.raw(`CREATE FUNCTION fixture_reject_prospect_save() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic prospect save failure'; END $$;
      CREATE TRIGGER fixture_reject_prospect_save AFTER INSERT ON quote_prospects
      FOR EACH ROW EXECUTE FUNCTION fixture_reject_prospect_save();`));
    try {
      const failed = await post("/api/quotes/partial", input);
      assert.equal(failed.status, 500);
      assert.deepEqual(await counts(), beforeFailure);
    } finally {
      await admin.execute(sql.raw(`DROP TRIGGER fixture_reject_prospect_save ON quote_prospects;
        DROP FUNCTION fixture_reject_prospect_save();`));
    }
    const first = await post("/api/quotes/partial", input);
    assert.equal(first.status, 200, await first.clone().text());
    const { quote } = await first.json();
    assert.deepEqual(Object.keys(quote), ["id"], "Anonymous saves must not echo private contact data");
    assert.equal((await storage.getQuote(quote.id))?.contactPhone, input.contactPhone);
    const retry = await post("/api/quotes/partial", input);
    assert.equal(retry.status, 200, await retry.clone().text());
    assert.equal((await retry.json()).quote.id, quote.id);
    assert.equal((await storage.getQuote(quote.id))?.contactPhone, input.contactPhone);
    assert.equal((await admin.execute(sql`SELECT count(*)::int AS count FROM quote_client_intakes WHERE quote_id=${quote.id}`)).rows[0].count, 1);
    assert.equal((await admin.execute(sql`SELECT count(*)::int AS count FROM quote_prospects WHERE quote_id=${quote.id}`)).rows[0].count, 1);
    assert.equal((await admin.execute(sql`SELECT count(*)::int AS count FROM client_prospects WHERE email='synthetic@example.test'`)).rows[0].count, 1);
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
    const submittedReceipt = await receipt.json();
    assert.deepEqual(Object.keys(submittedReceipt).sort(), ["reference", "storageReceipt"]);
    assert.equal(submittedReceipt.reference, (await storage.getQuote(quote.id))?.quoteNumber);
    const receiptRetry = await post(`/api/quotes/${quote.id}/submit`, input);
    assert.equal(receiptRetry.status, 200, await receiptRetry.clone().text());
    const guest = await admin.execute(sql`SELECT is_partial, user_id FROM quotes WHERE id=${quote.id}`);
    assert.equal(guest.rows[0].is_partial, false);
    assert.equal(guest.rows[0].user_id, null);
    assert.equal((await admin.execute(sql`SELECT count(*)::int AS count FROM guest_quote_submissions`)).rows[0].count, 1);
    // Uninstalled optional sourcing cannot become a prerequisite for basic
    // public capture, or implicitly activate direct allocation.
    await admin.execute(sql`ALTER TABLE sourcing_launch RENAME TO fixture_hidden_sourcing_launch`);
    try {
      const blank = await post("/api/quotes/partial", {
        ...input, quoteSessionId: `qs_${randomUUID()}`, contactName: undefined, contactEmail: undefined,
        contactPhone: "525500001111",
      });
      assert.equal(blank.status, 200, await blank.clone().text());
      const blankId = (await blank.json()).quote.id;
      assert.equal((await storage.getQuote(blankId))?.contactPhone, "525500001111");
      const saved = await admin.execute(sql`SELECT user_id, sourcing_required FROM quotes WHERE id=${blankId}`);
      assert.equal(saved.rows[0].user_id, null);
      assert.equal(saved.rows[0].sourcing_required, false);
      assert.equal((await admin.execute(sql`SELECT count(*)::int AS count FROM quote_client_intakes WHERE quote_id=${blankId}`)).rows[0].count, 1);
      assert.equal((await admin.execute(sql`SELECT count(*)::int AS count FROM quote_prospects WHERE quote_id=${blankId}`)).rows[0].count, 1);
    } finally { await admin.execute(sql`ALTER TABLE fixture_hidden_sourcing_launch RENAME TO sourcing_launch`); }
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
