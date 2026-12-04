import test from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { storage } from "./storage";
import { commercialReadSchemaReady } from "./services/quoteReadSchema";
import { commercialEvidence } from "./services/quoteLifecycle";
import { installPrivateConsole } from "./privateLogging";
import { salesStage } from "@shared/quoteSalesWorkspace";
import { transitionBlockedReason } from "@shared/quoteLifecycle";

test("admin quotes remain visible on pre-commercial production schema without changing data or enabling finance", async () => {
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.MIGRATION_MODE = "true";
  pool.options.options = "-c default_transaction_read_only=on";
  const admin = getAccountDatabase();
  const logs: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  try {
    assert.equal(await commercialReadSchemaReady(), true);
    const records = await admin.execute(sql`INSERT INTO quotes
      (id, from_address, to_address, home_size, service_mode, is_partial, workflow_status, commercial_stage, contact_email)
      VALUES
      ('synthetic-submitted', 'Synthetic origin', 'Synthetic destination', 'medium', 'general_move', false, 'solicited', NULL, 'synthetic@example.test'),
      ('synthetic-draft', 'Synthetic origin', 'Synthetic destination', 'medium', 'general_move', true, 'intake', NULL, 'synthetic@example.test'),
      ('synthetic-reviewed', 'Synthetic origin', 'Synthetic destination', 'medium', 'general_move', false, 'intake', 'under_review', 'synthetic@example.test'),
      ('synthetic-conflicted', 'Synthetic origin', 'Synthetic destination', 'medium', 'general_move', false, 'completed', 'completed', 'synthetic@example.test')
      RETURNING id`);
    assert.equal(records.rows.length, 4);
    await admin.execute(sql`INSERT INTO inventory_items(quote_id,item_name,quantity)
      VALUES ('synthetic-submitted','Synthetic chair',13)`);
    const before = await admin.execute(sql`SELECT jsonb_agg(to_jsonb(q) ORDER BY id) AS rows FROM quotes q`);
    const completeSchemaList = await storage.getAdminQuotesList();
    assert.equal(completeSchemaList.length, 4);
    assert.equal(completeSchemaList.find(row => row.id === "synthetic-submitted")?.commercialEvidenceUnavailable, false);
    const conflicted = completeSchemaList.find(row => row.id === "synthetic-conflicted")!;
    assert.equal(conflicted.commercialStage, "completed", "stored history is not rewritten");
    assert.equal(conflicted.commercialState, "needs_review", "command evidence remains conflicted");
    assert.equal(salesStage(conflicted), "submitted_new");
    assert.equal((conflicted as any).commercialEvidenceConflict, true);
    assert.ok(transitionBlockedReason(conflicted.commercialState!, "under_review",
      { currentSend: false, fullyPaid: false, hasFundsOrUncertainty: false }));
    // Match the independently observed production drift. Even an empty offer
    // table fails SELECT * if newer snapshot columns are missing.
    await admin.execute(sql.raw(`ALTER TABLE quote_offer_revisions DROP COLUMN snapshot, DROP COLUMN payment_request, DROP COLUMN prepared_at;
      DROP TABLE quote_final_offer_states;
      DROP TABLE quote_payment_receipts CASCADE;
      ALTER TABLE service_collections DROP COLUMN offer_revision_id`));
    assert.equal(await commercialReadSchemaReady(), false);
    const list = await storage.getAdminQuotesList();
    assert.equal(list.length, 4, "A missing optional schema must not look like an empty quote list");
    const submitted = list.find(row => row.id === "synthetic-submitted")!;
    assert.equal(submitted.isPartial, false);
    assert.equal(submitted.inventoryItems?.[0].quantity, 13);
    assert.equal(submitted.commercialState, "submitted_new");
    assert.equal(submitted.commercialClassificationFallback, true);
    assert.equal(submitted.commercialEvidenceUnavailable, true);
    assert.equal(list.find(row => row.id === "synthetic-draft")?.commercialState, "draft");
    assert.equal(list.find(row => row.id === "synthetic-reviewed")?.commercialState, "under_review");
    const schemaWarnings = logs.filter(line => line.includes('"event":"quote.read_schema"')).length;
    assert.deepEqual((await storage.getAdminQuotesList("needs_review")).map(q => q.id).sort(),
      ["synthetic-conflicted", "synthetic-submitted"]);
    assert.equal((await storage.getAdminQuotesList("submitted_new")).length, 2);
    assert.equal((await storage.getAdminQuotesList("confirmed")).length, 0);
    assert.equal(logs.filter(line => line.includes('"event":"quote.read_schema"')).length, schemaWarnings,
      "repeated list reads reuse the unavailable probe instead of repeating catalog queries and diagnostics");
    const details = await storage.getQuoteWithDetails("synthetic-submitted");
    assert.equal(details?.inventoryItems?.[0].quantity, 13);
    assert.equal(details?.commercialEvidenceUnavailable, true);
    // Mutation/finance evidence remains strict: read compatibility is not a
    // replacement for verified payment or permission to transition a record.
    await assert.rejects(commercialEvidence(db, submitted));
    assert.equal((await db.execute(sql`SELECT current_setting('transaction_read_only') AS mode`)).rows[0].mode, "on");
    assert.deepEqual((await admin.execute(sql`SELECT jsonb_agg(to_jsonb(q) ORDER BY id) AS rows FROM quotes q`)).rows, before.rows);
    assert.ok(logs.some(line => line.includes('"event":"quote.read_schema"') && line.includes('"result":"not-ready"')));
    assert.ok(!logs.join("\n").includes("synthetic@example.test"));
    assert.equal(process.env.MIGRATION_MODE, "true");
    // Historical local PostgreSQL logs name commercial_stage, but do not prove
    // the cause of the later preview incident. Exercise strict required drift
    // without pretending it is an optional commercial-evidence gap.
    for (const [table, column, stage] of [
      ["quotes", "commercial_stage", "quote-base"],
      ["users", "timezone_source", "quote-base"],
      ["assisted_draft_closures", "discarded_by", "quote-closures"],
      ["quote_services", "follow_up_owner_id", "quote-services"],
    ]) {
      await admin.execute(sql.raw(`ALTER TABLE ${table} RENAME COLUMN ${column} TO fixture_retained_column`));
      logs.length = 0;
      await assert.rejects(storage.getAdminQuotesList());
      const event = logs.map(line => JSON.parse(line)).find(event =>
        event.event === "quote.read_failed" && event.stage === stage);
      assert.ok(event, `Expected authored diagnostic for ${stage}`);
      assert.ok(event.missingIdentifiers.includes(`${table}.${column}`));
      assert.equal(event.code, "42703");
      assert.ok(!logs.join("\n").includes("synthetic@example.test"));
      await admin.execute(sql.raw(`ALTER TABLE ${table} RENAME COLUMN fixture_retained_column TO ${column}`));
      assert.equal((await storage.getAdminQuotesList()).length, 4, "Retry retains saved quotes");
    }
    // Unexpected query failures are not disguised as missing commercial
    // evidence. Only the explicit schema capability check permits the marker.
    await admin.execute(sql`ALTER TABLE inventory_items DROP COLUMN notes`);
    await assert.rejects(storage.getAdminQuotesList());
    await assert.rejects(storage.getQuoteWithDetails("synthetic-submitted"));
    assert.ok(logs.map(line => JSON.parse(line)).some(event =>
      event.stage === "quote-inventory" && event.missingIdentifiers.includes("inventory_items.notes")));
  } finally {
    restore();
    await closeAccountDatabase();
    await pool.end();
  }
});
