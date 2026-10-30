import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { commercialReadSchemaReady } from "./services/quoteReadSchema";
import { commercialQuoteReadProjection, commercialEvidence, quoteCommand } from "./services/quoteLifecycle";
import { commercialEvidenceIdentifiers, commercialGuardTriggers } from "./commercialEvidenceContract";
import { commercialCompatibilityMigrations } from "../scripts/commercial-compatibility-plan";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { users, userRoles, adminPermissions, quotes, quoteOfferRevisions, quoteFinalOfferStates, quotePaymentReceipts } from "@shared/schema";
import { matchesSalesStage, salesStageCounts, partitionSalesQuotes } from "@shared/quoteSalesWorkspace";
import { installPrivateConsole } from "./privateLogging";

test("retained 88-gap schema repairs forward with guarded review and no historical resubmission", { timeout: 120_000 }, async () => {
  assertIsolatedTestTarget(process.env);
  const manifest = JSON.parse(await readFile(process.env.ISOLATED_TEST_MANIFEST!, "utf8"));
  assert.equal((await pool.query("SELECT run_id FROM isolated_test_marker")).rows[0]?.run_id, manifest.runId);
  const logs: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  const repair = async () => {
    // Atomic, repeatable rehearsal only. There is deliberately no target URL
    // argument or reusable production migration executor.
    await db.transaction(async tx => {
      for (const file of commercialCompatibilityMigrations)
         await tx.execute(sql.raw(await readFile(`migrations/${file}`, "utf8"))).catch((error: any) => {
           throw new Error(`${file}: ${error.cause?.message}`, { cause: error });
         });
    });
  };
  const gaps = async () => {
    const present = new Set((await pool.query(
      "SELECT table_name||'.'||column_name AS identifier FROM information_schema.columns WHERE table_schema='public'")).rows.map(r => r.identifier));
    return commercialEvidenceIdentifiers.filter(id => !present.has(id));
  };
  const snapshot = async () => (await pool.query(`SELECT
    (SELECT jsonb_agg(to_jsonb(q) ORDER BY id) FROM quotes q) AS quotes,
    (SELECT jsonb_agg(to_jsonb(o)-ARRAY['snapshot','payment_request','prepared_at'] ORDER BY id) FROM quote_offer_revisions o) AS offers,
    (SELECT jsonb_agg(to_jsonb(d)-'delivery_key' ORDER BY id) FROM quote_customer_decisions d) AS decisions,
    (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM operational_services s) AS services,
    (SELECT jsonb_agg(to_jsonb(c)-'offer_revision_id' ORDER BY id) FROM service_collections c) AS collections,
    (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM quote_audit_events a) AS audit,
    (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM quote_activity_log a) AS activity
  `)).rows;
  try {
    const [actor] = await db.insert(users).values({ fullName: "Synthetic reviewer", isActive: true }).returning();
    await db.insert(userRoles).values({ userId: actor.id, role: "admin", isActive: true });
    await db.insert(adminPermissions).values({ userId: actor.id, isSuperAdmin: true, canManageQuotes: true });
    for (const [id, stage, partial, workflow] of [
      ["unresolved", null, false, "completed"], ["invalid", "unrecognized", false, "cancelled"],
      ["draft", null, true, "intake"], ["explicit", "under_review", false, "intake"],
      ["sent", null, false, "sent"], ["linked", null, false, "intake"], ["funds", null, false, "intake"],
    ] as const) await db.insert(quotes).values({
      id, commercialStage: stage, isPartial: partial, workflowStatus: workflow,
      fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_move",
      createdAt: new Date("2020-01-02T12:00:00Z"), updatedAt: new Date("2020-01-03T12:00:00Z"),
      createdByAdminId: actor.id, actingEmployeeId: actor.id, quoteOrigin: "manual_admin",
      priceProposalVersion: 1, priceProposalAmount: "100.00", priceProposalCurrency: "MXN",
    });
    await db.execute(sql`INSERT INTO quote_offer_revisions(id,quote_id,version,amount,currency,sent_by)
      VALUES ('old-offer','sent',1,100,'MXN',${actor.id})`);
    await db.execute(sql`INSERT INTO quote_customer_decisions(quote_id,offer_revision_id,decision,actor_id)
      VALUES ('sent','old-offer','offer_sent',${actor.id})`);
    await db.execute(sql`INSERT INTO operational_services(id,quote_id,stage,snapshot)
      VALUES ('old-service','linked','scheduled','{}'),('funded-service','funds','scheduled','{}')`);
    await db.execute(sql`INSERT INTO service_collections(service_id,method,status,amount,currency)
      VALUES ('funded-service','bank_transfer','awaiting_validation',30,'MXN')`);
    // Exactly the 88 missing dependencies observed in the workspace catalog.
    // Retain all old rows; only empty newer tables/fields are absent.
    await db.execute(sql.raw(`ALTER TABLE quote_offer_revisions DROP COLUMN snapshot, DROP COLUMN payment_request, DROP COLUMN prepared_at;
      ALTER TABLE quote_customer_decisions DROP COLUMN delivery_key;
      ALTER TABLE service_collections DROP COLUMN offer_revision_id;
      DROP TABLE quote_final_offer_states, quote_payment_receipts, quote_service_completions,
        service_physical_completions, quote_cancellations, quote_additional_charge_receipts, quote_finance_events CASCADE`));
    assert.equal((await gaps()).length, 88);
    const before = await snapshot();
    assert.equal(await commercialReadSchemaReady(), false);
    assert.equal((await storage.getAdminQuotesList()).find(q => q.id === "unresolved")?.commercialEvidenceUnavailable, true);
    const loggedIdentifiers = new Set(logs.flatMap(line => JSON.parse(line).missingIdentifiers || []));
    for (const identifier of await gaps()) assert.ok(loggedIdentifiers.has(identifier), `Safe diagnostic omitted ${identifier}`);
    await repair();
    assert.deepEqual(await gaps(), []);
    assert.equal(await commercialReadSchemaReady(), true);
    assert.deepEqual(await snapshot(), before, "Repair must not rewrite dates, attribution, commitments, funds or services");
    await repair();
    assert.deepEqual(await snapshot(), before, "Repeated repair must not create submission/audit events");
    for (const [table, trigger] of commercialGuardTriggers) {
      const result = await pool.query(`SELECT t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=$1 AND t.tgname=$2`, [table, trigger]);
      assert.equal(result.rows[0]?.tgenabled, "O", `${table}.${trigger}`);
    }
    const list = await storage.getAdminQuotesList();
    const submitted = partitionSalesQuotes(list).submitted;
    assert.equal(salesStageCounts(submitted).submitted_new, 4);
    assert.equal(submitted.filter(q => matchesSalesStage(q, "submitted_new")).length, 4);
    for (const id of ["unresolved", "invalid", "linked", "funds"]) {
      const detail = await storage.getQuoteWithDetails(id);
      assert.equal(detail?.commercialState, "submitted_new");
      assert.equal(detail?.commercialEvidenceUnavailable, false);
    }
    assert.equal(list.find(q => q.id === "draft")?.commercialState, "draft");
    assert.equal(list.find(q => q.id === "explicit")?.commercialState, "under_review");
    assert.equal(list.find(q => q.id === "sent")?.commercialState, "sent");
    assert.equal((await storage.getAdminQuotesList("submitted_new")).length, 4);
     for (const id of ["sent", "draft", "explicit"]) {
      const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, id) }))!;
      await assert.rejects(quoteCommand({ quoteId: id, actorId: actor.id, command: "claim_review",
        expectedVersion: q.commercialVersion, key: `blocked-${id}`, reason: "claim_to_review" }));
    }
     for (const id of ["linked", "funds"]) {
       const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, id) }))!;
       assert.equal((await quoteCommand({ quoteId: id, actorId: actor.id, command: "claim_review",
         expectedVersion: q.commercialVersion, key: `retained-${id}`, reason: "claim_to_review" })).commercialStage, "under_review");
     }
    // Guards, not just column presence: sent history is immutable and neither
    // generic initialization nor payment/completion promotion may bypass proof.
    await assert.rejects(db.execute(sql`UPDATE quote_customer_decisions SET decision='accepted' WHERE quote_id='sent'`));
    await assert.rejects(db.execute(sql`UPDATE quotes SET commercial_stage='confirmed' WHERE id='unresolved'`));
    await assert.rejects(db.execute(sql`UPDATE quotes SET commercial_stage='completed' WHERE id='unresolved'`));
    const historical = (await db.query.quotes.findFirst({ where: eq(quotes.id, "unresolved") }))!;
    const result = await quoteCommand({ quoteId: historical.id, actorId: actor.id, command: "claim_review",
      expectedVersion: historical.commercialVersion, key: "historical-review", reason: "claim_to_review" });
    assert.equal(result.commercialStage, "under_review");
    const claimed = (await db.query.quotes.findFirst({ where: eq(quotes.id, historical.id) }))!;
    assert.equal(+claimed.createdAt!, +historical.createdAt!);
    assert.equal(claimed.actingEmployeeId, historical.actingEmployeeId);
    assert.equal(claimed.ownerAtSendId, historical.ownerAtSendId);
    assert.equal(claimed.ownerAtConfirmationId, historical.ownerAtConfirmationId);
    const activity = await pool.query("SELECT action_type FROM quote_activity_log WHERE quote_id='unresolved'");
    assert.ok(!activity.rows.some(row => /submitted|confirmed|offer_sent/.test(row.action_type)));
    // A real evidence query error after a successful metadata check is not New.
    await db.execute(sql`ALTER TABLE quote_offer_revisions RENAME COLUMN snapshot TO retained_snapshot`);
    const invalid = (await db.query.quotes.findFirst({ where: eq(quotes.id, "invalid") }))!;
    assert.equal((await commercialQuoteReadProjection(invalid)).commercialEvidenceUnavailable, true);
     assert.equal((await commercialQuoteReadProjection(invalid, true)).commercialEvidenceUnavailable, true);
    await db.execute(sql`ALTER TABLE quote_offer_revisions RENAME COLUMN retained_snapshot TO snapshot`);
    assert.equal((await commercialQuoteReadProjection(invalid)).commercialState, "submitted_new");
    assert.equal((await commercialEvidence(db, invalid)).hasFundsOrUncertainty, false);
    // Retained newer evidence also survives reapplication. A pending receipt
    // is never converted to payment, and frozen outgoing content stays frozen.
    const [frozen] = await db.insert(quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
      homeSize: "studio", serviceMode: "general_move", isPartial: false }).returning();
    const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: frozen.id, version: 1, amount: "100.00",
      currency: "MXN", sentBy: actor.id, snapshot: { synthetic: true } as any,
      paymentRequest: { synthetic: true } as any }).returning();
    await db.insert(quoteFinalOfferStates).values({ quoteId: frozen.id, offerRevisionId: offer.id,
      sendKey: "synthetic-frozen", pdfEs: "synthetic-es", pdfEn: "synthetic-en" });
    const [receipt] = await db.insert(quotePaymentReceipts).values({ quoteId: frozen.id, offerRevisionId: offer.id,
      key: "synthetic-receipt", fingerprint: "synthetic", amount: "30.00", currency: "MXN",
      reference: "synthetic-transfer", evidenceReference: "synthetic-proof", effectiveAt: new Date(),
      transactionFee: "0", feeEvidence: "", actorId: actor.id, status: "awaiting_validation" }).returning();
    const retainedEvidence = async () => (await pool.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM quote_offer_revisions o) AS offers,
      (SELECT jsonb_agg(to_jsonb(s) ORDER BY offer_revision_id) FROM quote_final_offer_states s) AS states,
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM quote_payment_receipts r) AS receipts`)).rows;
    const frozenBefore = await retainedEvidence();
    await repair();
    assert.deepEqual(await retainedEvidence(), frozenBefore);
    await assert.rejects(db.execute(sql`UPDATE quote_offer_revisions SET snapshot='{}' WHERE id=${offer.id}`));
    await assert.rejects(db.execute(sql`UPDATE quote_final_offer_states SET pdf_es='changed' WHERE offer_revision_id=${offer.id}`));
    await assert.rejects(db.execute(sql`DELETE FROM quote_payment_receipts WHERE id=${receipt.id}`));
    const funds = await commercialEvidence(db, frozen);
    assert.equal(funds.fullyPaid, false);
    assert.equal(funds.hasFundsOrUncertainty, true);
     assert.equal((await quoteCommand({ quoteId: frozen.id, actorId: actor.id, command: "claim_review",
       expectedVersion: frozen.commercialVersion, key: "frozen-review", reason: "claim_to_review" })).commercialStage, "under_review");
     assert.deepEqual(await retainedEvidence(), frozenBefore);
     await assert.rejects(db.execute(sql`UPDATE quote_offer_revisions SET snapshot='{}' WHERE id=${offer.id}`));
     await assert.rejects(quoteCommand({ quoteId: frozen.id, actorId: actor.id, command: "transition", toStage: "confirmed",
       expectedVersion: frozen.commercialVersion + 1, key: "review-is-not-payment", reason: "synthetic" }), /structured/);
     const [missingOptional] = await db.insert(quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
       homeSize: "studio", serviceMode: "general_move", isPartial: false }).returning();
     const optionalTables = ["quote_payment_receipts", "quote_service_completions", "quote_cancellations",
       "service_physical_completions", "quote_finance_events", "quote_additional_charge_receipts"];
     for (const table of optionalTables) await db.execute(sql.raw(`ALTER TABLE ${table} RENAME TO fixture_retained_${table}`));
     try {
       const entered = await quoteCommand({ quoteId: missingOptional.id, actorId: actor.id, command: "claim_review",
         expectedVersion: missingOptional.commercialVersion, key: "missing-receipts-review", reason: "claim_to_review" })
         .catch((error: any) => { throw new Error(`Core claim failed: ${error.cause?.message}; ${error.cause?.where}`, { cause: error }); });
       assert.equal(entered.commercialStage, "under_review", "full guards do not require optional receipt storage for review entry");
       const historicalWithoutEvidence = (await db.query.quotes.findFirst({ where: eq(quotes.id, "invalid") }))!;
       const historicalClaim = await quoteCommand({ quoteId: historicalWithoutEvidence.id, actorId: actor.id, command: "claim_review",
         expectedVersion: historicalWithoutEvidence.commercialVersion, key: "historical-missing-optional", reason: "claim_to_review" });
       assert.equal(historicalClaim.commercialStage, "under_review");
     } finally {
       for (const table of optionalTables) await db.execute(sql.raw(`ALTER TABLE fixture_retained_${table} RENAME TO ${table}`));
     }
  } finally { restore(); await pool.end(); }
});
