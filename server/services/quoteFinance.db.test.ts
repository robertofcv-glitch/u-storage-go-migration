import { companies } from "@shared/schema";
import { before } from "node:test";
import { historicalCatchup } from "@shared/historicalQuotation";
before(() => { historicalCatchup.enabled = false; }); // Strict-policy regressions.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { quotePriceAdjustments } from "@shared/schema";
import { quoteAdjustmentRefunds, quoteAdditionalCharges } from "@shared/schema";
import { sendAdjustment } from "./quoteAdjustmentDelivery";
import { customerQuoteAdjustments } from "./customerQuoteAdjustments";
import { adjustmentCommand, getQuoteAdjustments } from "./quoteAdjustments";
import { additionalChargeCommand } from "./quoteAdditionalCharges";
import { quotes, users, userRoles, adminPermissions, quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions,
  quotePaymentReceipts, quoteOfferPaymentWindows, quoteFollowupAttempts, quoteFinanceEvents, quoteCancellations, quoteRefunds,
  operationalServices, dispatchAssignments, assignmentReservations, partnerVehicles, moverProfiles, partnerParticipation, serviceCollections, quoteStatusHistory,
  serviceConfirmations, serviceTimelineEvents, assignmentVehicles, assignmentCrews, crewAssignmentReservations, partnerCrews, vehicleAvailabilityWindows, crewAvailabilityWindows, quoteIntakeAttachments, quoteServiceCompletions, serviceFeedbackRequests, servicePreparations, SERVICE_CHECKLIST_KEYS } from "@shared/schema";
import { COMMERCIAL_POLICY } from "@shared/quoteFinance";
import { financeCommand, getQuoteFinance, expireQuotePayments, confirmQuoteFromLedger, settlementContractReady } from "./quoteFinance";
import { adjustmentStorageReady } from "./quotePaymentReadiness";
import { commercialEvidence, quoteCommand, applyCommercialStage, setAuditActor, quoteReopeningReadiness } from "./quoteLifecycle";
import express from "express";
import { registerFinalOfferRouter } from "../finalOfferRouter";
import { tokuLinks, quoteActivityLog } from "@shared/schema";
import { finalReviewContext } from "./finalOffers";
import { recordCustomerDecision, transitionService, updateCollection, listOperationalServices } from "./serviceOperations";
import { proposeAssignment, respondToAssignment } from "./dispatchService";
import { serviceCommand } from "./serviceExecution";
import { confirmSyntheticDriver, installSyntheticAllocationGuards } from "../testSupport/serviceAllocationFixture";
import { directCapacityFixture } from "../testSupport/directCapacityFixture";
import { getQuoteFunnel } from "./quoteFunnel";
import { queueSentReminder, dispatchSentReminder, getSentQuoteFollowup, sentFollowupCommand } from "./sentQuoteFollowup";
import { DefinitiveRejection } from "./durableDelivery";
import { queueServiceConfirmation, dispatchServiceConfirmation, retryServiceConfirmation, getPaidHandoff, confirmationMessage, recoverInterruptedServiceConfirmationClaims, processServiceConfirmations } from "./paidServiceConfirmation";
import { handoffAcceptedQuote, ensureAcceptedServiceTx, setChecklist } from "./serviceOperations";
import { advanceQuoteWithoutSending } from "./quoteAdministrativeProgression";
import { randomUUID } from "node:crypto";

test.before(async () => {
  for (const f of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql", "0023_quote_additional_charges.sql", "0029_sent_quote_followup.sql", "0059_paid_service_handoff.sql", "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql", "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql", "0080_quote_price_adjustments.sql"])
    await db.execute(sql.raw(await readFile(`migrations/${f}`, "utf8")));
  await installSyntheticAllocationGuards();
  await db.execute(sql.raw(await readFile("migrations/0086_sent_quote_settlement.sql", "utf8")));
  // Current application commands require the current subsection-completion
  // guard as well; do not manufacture retired team approvals in fixtures.
  for (const file of ["0091_service_working_details.sql", "0092_service_subsection_completion.sql"])
    await db.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
});
test.after(async () => { await pool.end(); });

test("Enviada isolates optional histories and operational failures from the ledger and supports scoped retries", async () => {
  const f = await fixture();
  for (const [table, section] of [
    ["quote_followup_attempts", "contacts"], ["quote_reminder_intents", "reminders"],
    ["toku_links", "toku"], ["operational_services", "confirmation"],
  ] as const) {
    await pool.query(`ALTER TABLE ${table} RENAME TO sent_isolation_hidden`);
    try {
      const view = await getSentQuoteFollowup(f.q.id, f.admin.id);
      assert.equal(view.sections[section]?.status, "unavailable", section);
      assert.equal(view.sections.finance?.status, "available", "optional failures do not hide available ledger");
      assert.equal(view.finance.offer.id, f.offer.id);
      assert.equal(view.finance.verified, "0.00");
      const failure = view.sections[section] as any;
      assert.match(failure.supportReference, /^[0-9a-f-]{36}$/);
      assert.equal(failure.errorClass, "setup");
      assert.equal(failure.stage, `sent-${section}`);
      assert.ok(!JSON.stringify(failure).includes(table), "response never exposes query details");
      const retry = await getSentQuoteFollowup(f.q.id, f.admin.id, "finance");
      assert.deepEqual(Object.keys(retry.sections), ["finance"], "retry does not read unrelated histories");
    } finally { await pool.query(`ALTER TABLE sent_isolation_hidden RENAME TO ${table}`); }
    assert.equal((await getSentQuoteFollowup(f.q.id, f.admin.id, section)).sections[section]?.status, "available");
  }
});

test("Enviada ledger failures remain unverified while independent contact commands work", async () => {
  const f = await fixture();
  await pool.query("ALTER TABLE quote_payment_receipts RENAME TO sent_isolation_hidden");
  try {
    const view = await getSentQuoteFollowup(f.q.id, f.admin.id);
    assert.equal(view.sections.finance?.status, "unavailable");
    assert.equal(view.paymentState, "unknown");
    assert.equal(view.finance.receipts, undefined);
    assert.equal(view.finance.balance, undefined);
    assert.equal(view.finance.verified, undefined);
    assert.equal(view.finance.confirmation, undefined, "a separately successful snapshot cannot restore unverified financial authority");
    assert.equal(view.finance.offer.id, f.offer.id);
    assert.equal(view.sections.contacts?.status, "available");
    await f.command({ action: "followup", key: randomUUID(), offerRevisionId: f.offer.id, channel: "phone",
      outcome: "contacted", evidenceReference: "synthetic-call-during-ledger-outage" });
    await assert.rejects(f.command({ action: "confirm_booking", reason: "Must not confirm unread funds" }));
    await assert.rejects(queueSentReminder(f.q.id, { action: "reminder", key: randomUUID(),
      offerRevisionId: f.offer.id, channel: "email" }, f.operator.id));
  } finally { await pool.query("ALTER TABLE sent_isolation_hidden RENAME TO quote_payment_receipts"); }
  const restored = await getSentQuoteFollowup(f.q.id, f.admin.id);
  assert.equal(restored.sections.finance?.status, "available");
  assert.equal(restored.finance.followups.length, 1);
  assert.equal(restored.finance.verified, "0.00");
  await assert.rejects(getSentQuoteFollowup(f.q.id, f.customer.id), (error: any) => error.status === 403);
  await assert.rejects(getSentQuoteFollowup(randomUUID(), f.admin.id), (error: any) => error.status === 404);
});

test("older settlement capabilities are reported without blocking Enviada ledger reads or inventing eligibility", async () => {
  const f = await fixture();
  await pool.query("ALTER FUNCTION quote_historical_payment_terms(quotes,quote_offer_revisions) RENAME TO sent_hidden_terms");
  try {
    const view = await getSentQuoteFollowup(f.q.id, f.admin.id);
    assert.equal(view.sections.readiness?.status, "available");
    assert.equal(view.finance.guidedVerificationReady, false);
    assert.equal(view.sections.finance?.status, "available");
    assert.equal(view.finance.historicalPaymentEligible, false);
    const receipt = await f.receive();
    await assert.rejects(f.command({ action: "verify", receiptId: receipt.id, reason: "not installed",
      evidenceReference: "synthetic-bank", settlement: {} }), /Falta preparar/);
  } finally { await pool.query("ALTER FUNCTION sent_hidden_terms(quotes,quote_offer_revisions) RENAME TO quote_historical_payment_terms"); }
});

test("missing adjustment tables preserve original financial evidence without granting any financial authority", async () => {
  const f = await fixture();
  const receipt = await f.receive();
  for (const table of ["quote_price_adjustments", "quote_adjustment_refunds"]) {
    await pool.query(`ALTER TABLE ${table} RENAME TO payment_setup_hidden`);
    try {
      const view = await getQuoteFinance(f.q.id, f.admin.id);
      assert.equal(view.offer?.id, f.offer.id);
      assert.equal(view.receipts[0].id, receipt.id);
      assert.equal(view.received, "10000.00");
      assert.equal(view.adjustments, null, "unavailable is not empty history");
      assert.equal(view.charges, null, "dependent evidence is not an empty charge list");
      assert.equal(view.adjustmentAvailability.status, "unavailable");
      assert.match((view.adjustmentAvailability as any).supportReference, /^[a-f0-9-]{36}$/);
      assert.equal(view.remainingRefundable, null);
      assert.equal(view.refundPreview?.calculation.eligible, null);
      for (const flag of ["canAmend", "canManageAdjustments", "canCreateCharge", "canApprove", "canVerify",
        "canCancel", "canSupervise", "canOperate", "payable"] as const) assert.equal(view[flag], false, flag);
      assert.equal(view.canRecordFollowup, true, "independent contact recording retains its own authorized availability");
      assert.equal(view.confirmation.eligible, false);
      assert.equal((await getSentQuoteFollowup(f.q.id, f.admin.id)).finance.canVerify, false);
      for (const body of [
        { action: "mark_paid", key: randomUUID(), offerRevisionId: f.offer.id, receiptId: receipt.id },
        { action: "verify", receiptId: receipt.id, reason: "No authority from incomplete evidence", evidenceReference: "synthetic" },
        { action: "confirm_booking", reason: "No booking from incomplete evidence" },
        { action: "cancel", initiator: "customer", reasonCode: "other", reason: "synthetic", evidenceReference: "synthetic" },
        { action: "refund", cancellationId: randomUUID(), key: randomUUID(), amount: "1.00" },
      ]) await assert.rejects(f.command(body), (error: any) =>
        error.status === 503 && error.details?.code === "QUOTE_ADJUSTMENTS_SETUP_REQUIRED");
      await assert.rejects(f.command({ action: "mark_paid", key: randomUUID(), offerRevisionId: f.offer.id }, f.operator.id),
        (error: any) => error.status === 403, "authorization precedes setup disclosure");
      await f.command({ action: "followup", key: randomUUID(), offerRevisionId: f.offer.id,
        channel: "phone", outcome: "contacted", evidenceReference: randomUUID() });
      assert.equal((await db.query.quotePaymentReceipts.findFirst({ where: eq(quotePaymentReceipts.id, receipt.id) }))?.status, "awaiting_validation");
      assert.equal((await getPaidHandoff(f.q.id)).service, null);
    } finally { await pool.query(`ALTER TABLE payment_setup_hidden RENAME TO ${table}`); }
    assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).adjustmentAvailability.status, "available");
  }
});

test("mark-paid missing settlement setup is actionable, rolls back and recovers idempotently without booking", async () => {
  const f = await fixture({ ack: false });
  const input = { action: "mark_paid", key: randomUUID(), offerRevisionId: f.offer.id };
  const before = await db.select().from(quoteFinanceEvents).where(eq(quoteFinanceEvents.quoteId, f.q.id));
  await pool.query("ALTER FUNCTION quote_historical_payment_terms(quotes,quote_offer_revisions) RENAME TO payment_setup_hidden_terms");
  try {
    await assert.rejects(f.command(input), (error: any) => {
      assert.equal(error.status, 503);
      assert.equal(error.details?.code, "QUOTE_PAYMENT_SETUP_REQUIRED");
      assert.match(error.details?.supportReference, /^[a-f0-9-]{36}$/);
      assert.match(error.message, /soporte.*instalación revisada/);
      assert.ok(!error.message.includes("Reintenta"));
      return true;
    });
    assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, f.q.id))).length, 0);
    assert.deepEqual(await db.select().from(quoteFinanceEvents).where(eq(quoteFinanceEvents.quoteId, f.q.id)), before);
    assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).guidedVerificationReady, false);
  } finally {
    await pool.query("ALTER FUNCTION payment_setup_hidden_terms(quotes,quote_offer_revisions) RENAME TO quote_historical_payment_terms");
  }
  const rows = await Promise.all([f.command(input), f.command(input)]);
  assert.equal(rows[0].id, rows[1].id);
  assert.equal(rows[0].status, "verified");
  assert.equal((await getPaidHandoff(f.q.id)).service, null);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
});

test("bounded preparation atomically refuses drift and missing prerequisites, then installs both contracts", async () => {
  const { quotePaymentPreparation } = await import("../../scripts/lib/quote-payment-preparation.mjs");
  const client = await pool.connect();
  // All destructive fixture changes stay inside a transaction on a disposable DB.
  // Savepoints let the real BEGIN/COMMIT repair batch be exercised without losing
  // the fixture's original, already-installed objects.
  await client.query("BEGIN");
  try {
    await client.query("DROP TABLE quote_adjustment_refunds, quote_price_adjustments");
    await client.query(await readFile("migrations/0020_quote_finance.sql", "utf8"));
    await client.query(await readFile("migrations/0077_current_platform_role_guards.sql", "utf8"));
    await client.query("ALTER FUNCTION quote_historical_payment_terms(quotes,quote_offer_revisions) RENAME TO preparation_original_terms");
    const hashes = (await client.query(`select md5(pg_get_functiondef('guard_quote_receipt()'::regprocedure)) as "receiptGuardHash",
      md5(pg_get_functiondef('quote_has_full_payment(quotes)'::regprocedure)) as "fullPaymentHash"`)).rows[0];
    const batch = await quotePaymentPreparation(hashes);
    // Invoke the same complete SQL body under a savepoint; the outer transaction
    // is only test cleanup, never an alternative production installation path.
    const body = batch.replace(/^BEGIN;/, "").replace(/COMMIT;$/, "");
    await client.query("SAVEPOINT attempt");
    await assert.rejects(client.query(body.replace(hashes.receiptGuardHash, "0".repeat(32))), /Financial guard drift/);
    await client.query("ROLLBACK TO SAVEPOINT attempt");
    assert.equal((await client.query("select to_regclass('quote_price_adjustments') is null as absent")).rows[0].absent, true);
    await client.query("ALTER FUNCTION platform_actor_has_permission(text,text) RENAME TO preparation_hidden_authority");
    await assert.rejects(client.query(body), /authority prerequisite/);
    await client.query("ROLLBACK TO SAVEPOINT attempt");
    await client.query(body);
    const executor = { execute: async () => client.query(`select table_name,column_name from information_schema.columns
      where table_schema='public' and table_name in ('quote_price_adjustments','quote_adjustment_refunds')`) };
    assert.equal(await adjustmentStorageReady(executor), true);
    assert.equal((await client.query("select to_regprocedure('quote_historical_payment_terms(quotes,quote_offer_revisions)') is not null as ready")).rows[0].ready, true);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
  assert.equal(await settlementContractReady(db), true);
});

test("missing settlement extensions or disabled receipt guard reject mark-paid before writing evidence", async () => {
  const f = await fixture();
  for (const [signature, marker] of [
    ["guard_quote_receipt()", "quote_historical_payment_terms"],
    ["quote_has_full_payment(quotes)", "payment.commercial_acceptance"],
  ]) {
    const original = (await pool.query("select pg_get_functiondef(to_regprocedure($1)) as body", [signature])).rows[0].body;
    await pool.query(original.replaceAll(marker, "uninstalled_settlement_extension"));
    try {
      assert.equal(await settlementContractReady(db), false);
      await assert.rejects(f.command({ action: "mark_paid", key: randomUUID(), offerRevisionId: f.offer.id }),
        (e: any) => e.details?.code === "QUOTE_PAYMENT_SETUP_REQUIRED");
    } finally { await pool.query(original); }
  }
  await pool.query("ALTER TABLE quote_payment_receipts DISABLE TRIGGER quote_receipt_guard");
  try {
    assert.equal(await settlementContractReady(db), false);
    await assert.rejects(f.command({ action: "mark_paid", key: randomUUID(), offerRevisionId: f.offer.id }),
      (e: any) => e.details?.code === "QUOTE_PAYMENT_SETUP_REQUIRED");
  } finally { await pool.query("ALTER TABLE quote_payment_receipts ENABLE TRIGGER quote_receipt_guard"); }
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, f.q.id))).length, 0);
  assert.equal((await db.select().from(quoteFinanceEvents).where(eq(quoteFinanceEvents.quoteId, f.q.id))).length, 0);
});

test("missing numbering guard aborts commercial confirmation and every required handoff record", async () => {
  const f = await fixture();
  await f.verifyOnly(await f.receive());
  await pool.query("ALTER TABLE operational_services DISABLE TRIGGER operational_service_number_guard");
  try {
    await assert.rejects(f.command({ action: "confirm_booking", reason: "Schema readiness test" }), /approved installation/);
  } finally {
    await pool.query("ALTER TABLE operational_services ENABLE TRIGGER operational_service_number_guard");
  }
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
  assert.equal((await getPaidHandoff(f.q.id)).service, null);
  assert.equal((await getPaidHandoff(f.q.id)).confirmation, null);
  assert.equal((await db.select().from(quoteFinanceEvents).where(and(eq(quoteFinanceEvents.quoteId, f.q.id), eq(quoteFinanceEvents.type, "payment.confirmed")))).length, 0);
  await f.command({ action: "confirm_booking", reason: "Recovered after schema installation" });
  assert.match((await getPaidHandoff(f.q.id)).service!.serviceNumber!, /^USG-\d{6,}$/);
});

test("concurrent explicit confirmation returns one numbered unscheduled move and frozen scope; reads never create moves", async () => {
  const f = await fixture({ snapshot: { agreedServiceStart: null, serviceTimezone: null,
    attachments: [{ id: "accepted-reference", fileName: "accepted.pdf", mimeType: "application/pdf", fileSize: 10 }],
    inventory: [{ itemName: "Accepted cabinet", quantity: 3 }], details: { originAccess: "Accepted lift" },
    quote: { contactName: "Accepted contact", fromAddress: "Accepted origin" } } });
  assert.equal((await getPaidHandoff(f.q.id)).service, null);
  assert.equal((await getPaidHandoff(f.q.id)).service, null);
  const receipt = await f.receive();
  await f.verifyOnly(receipt);
  assert.equal((await getPaidHandoff(f.q.id)).service, null, "verification alone is manual-first, not booking");
  const results = await Promise.all(Array.from({ length: 5 }, () => f.command({
    action: "confirm_booking", reason: "Explicit fixture confirmation" })));
  assert.equal(new Set(results.map((r: any) => r.service.id)).size, 1);
  assert.equal(new Set(results.map((r: any) => r.service.serviceNumber)).size, 1);
  const identity = (results[0] as any).service;
  assert.match(identity.serviceNumber, /^USG-\d{6,}$/);
  const service = (await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, identity.id) }))!;
  assert.equal(service.assignmentId, null);
  const frozen = service.snapshot as any;
  assert.equal(frozen.serviceStart, null); assert.equal(frozen.timezone, null);
  assert.equal(frozen.contact.name, "Accepted contact");
  assert.deepEqual(frozen.attachments, (f.offer.snapshot as any).attachments);
  await assert.rejects(db.update(quotes).set({ fromAddress: "Later live origin", contactName: "Later live contact" }).where(eq(quotes.id, f.q.id)),
    "Existing accepted-quote guards must not be weakened to permit a live agreement rewrite");
  await db.update(users).set({ fullName: "Later live contact", phone: "+525555555556" }).where(eq(users.id, f.customer.id));
  const retained = (await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, identity.id) }))!;
  assert.deepEqual(retained.snapshot, frozen);
  assert.equal((await listOperationalServices({ search: identity.serviceNumber })).some(s => s.id === identity.id), true);
  assert.equal((await db.select().from(serviceCollections).where(eq(serviceCollections.serviceId, identity.id))).length, 1);
  assert.equal((await db.select().from(serviceConfirmations).where(eq(serviceConfirmations.serviceId, identity.id))).length, 1);
  assert.equal((await db.select().from(serviceTimelineEvents).where(and(eq(serviceTimelineEvents.serviceId, identity.id),
    eq(serviceTimelineEvents.type, "service.booking_created")))).length, 1);
});
test("manual Programada stage command creates exactly one numbered unassigned unscheduled service and replays atomically", async () => {
  const f = await fixture({ snapshot: { agreedServiceStart: null, serviceTimezone: null,
    inventory: [{ itemName: "Stage accepted cabinet", quantity: 2 }], details: { originAccess: "Accepted stage scope" } } });
  await f.verifyOnly(await f.receive());
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const input = { quoteId: q.id, actorId: f.admin.id, command: "transition" as const, toStage: "confirmed" as const,
    expectedVersion: q.commercialVersion, offerRevisionId: f.offer.id, key: randomUUID(), reason: "Manually close as Programada" };
  const beforeDecisions = await db.query.quoteCustomerDecisions.findMany({ where: eq(quoteCustomerDecisions.quoteId, q.id) });
  const results = await Promise.all(Array.from({ length: 5 }, () => quoteCommand(input)));
  assert.ok(results.every(r => r.commercialStage === "confirmed"));
  assert.equal(new Set(results.map(r => r.service!.id)).size, 1);
  assert.deepEqual(await quoteCommand(input), results[0]);
  const linked = (await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }))!;
  assert.match(linked.serviceNumber!, /^USG-\d{6,}$/);
  assert.equal(linked.assignmentId, null);
  assert.equal((linked.snapshot as any).serviceStart, null);
  assert.deepEqual((linked.snapshot as any).commercialTerms.snapshot, f.offer.snapshot);
  assert.deepEqual((linked.snapshot as any).inventory, (f.offer.snapshot as any).inventory);
  assert.ok((await listOperationalServices({ search: linked.serviceNumber! })).some(row => row.id === linked.id));
  assert.equal((await db.query.serviceConfirmations.findMany({ where: eq(serviceConfirmations.serviceId, linked.id) })).length, 1);
  assert.equal((await db.query.serviceTimelineEvents.findMany({ where: and(eq(serviceTimelineEvents.serviceId, linked.id),
    eq(serviceTimelineEvents.type, "service.paid_handoff")) })).length, 1);
  assert.equal((await db.query.quoteCustomerDecisions.findMany({ where: eq(quoteCustomerDecisions.quoteId, q.id) })).length, beforeDecisions.length);
  await assert.rejects(quoteCommand({ ...input, actorId: f.operator.id }), (e: any) => e.status === 403);
  await assert.rejects(quoteCommand({ ...input, actorId: f.customer.id }), (e: any) => e.status === 403);
});

test("manual Programada rejects stale versions, offers, missing payment, acceptance and authority without creating services", async () => {
  for (const scenario of ["version", "offer", "payment", "acceptance", "authority", "reason", "delivery"] as const) {
    const f = await fixture({ ack: scenario !== "acceptance", unsent: scenario === "delivery" });
    if (!["payment", "delivery"].includes(scenario)) await f.verifyOnly(await f.receive());
    const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    await assert.rejects(quoteCommand({ quoteId: q.id, actorId: scenario === "authority" ? f.operator.id : f.admin.id,
      command: "transition", toStage: "confirmed", expectedVersion: q.commercialVersion + (scenario === "version" ? 1 : 0),
      offerRevisionId: scenario === "offer" ? randomUUID() : f.offer.id, key: randomUUID(),
      reason: scenario === "reason" ? "" : "Must preserve booking guards" }),
      scenario === "version" ? /Quote changed/ : scenario === "offer" ? /offer changed/ : scenario === "authority" ? /authority/ :
        scenario === "reason" ? /reason/ : scenario === "delivery" ? /sent offer/ : /100%/);
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))?.commercialStage, q.commercialStage);
    assert.equal((await getPaidHandoff(q.id)).service, null);
  }
});

test("manual Programada rolls back every booking write on service failure and retries with the same identity", async () => {
  const f = await fixture();
  await f.verifyOnly(await f.receive());
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const input = { quoteId: q.id, actorId: f.admin.id, command: "transition" as const, toStage: "confirmed" as const,
    expectedVersion: q.commercialVersion, offerRevisionId: f.offer.id, key: randomUUID(), reason: "Stage rollback test" };
  await pool.query("ALTER TABLE operational_services DISABLE TRIGGER operational_service_number_guard");
  try { await assert.rejects(quoteCommand(input), /approved installation/); }
  finally { await pool.query("ALTER TABLE operational_services ENABLE TRIGGER operational_service_number_guard"); }
  const unchanged = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(unchanged.commercialStage, "sent"); assert.equal(unchanged.commercialVersion, q.commercialVersion);
  assert.equal(unchanged.commercialConfirmedAt, null);
  assert.equal((await getPaidHandoff(q.id)).service, null);
  assert.equal((await getPaidHandoff(q.id)).confirmation, null);
  assert.equal((await db.query.quoteFinanceEvents.findMany({ where: and(eq(quoteFinanceEvents.quoteId, q.id),
    eq(quoteFinanceEvents.type, "payment.confirmed")) })).length, 0);
  assert.equal((await quoteCommand(input)).commercialStage, "confirmed");
});
let serial = 0;
async function fixture(options: { expired?: boolean; ack?: boolean; serviceInHours?: number; disclosedExtraHours?: number; snapshot?: any; weight?: number; unsent?: boolean; hostedUrl?: string } = {}) {
  await db.execute(sql`insert into platform_role_modules(role_id,module_key)
    select id,'action:quotes:manage' from platform_roles where slug='ventas' on conflict do nothing`);
  const suffix = ++serial;
  const [admin, customer, operator] = await db.insert(users).values([
    { email: `finance-admin-${suffix}@example.test`, userType: "admin" },
    { email: `finance-client-${suffix}@example.test`, userType: "client" },
    { email: `finance-operator-${suffix}@example.test`, userType: "admin" },
  ]).returning();
  await db.insert(userRoles).values([{ userId: admin.id, role: "admin" }, { userId: admin.id, role: "super_admin" }, { userId: customer.id, role: "client" },
    { userId: operator.id, role: "ventas" }]);
  await db.insert(adminPermissions).values([{ userId: admin.id, isSuperAdmin: false, canManageQuotes: false },
    { userId: operator.id, isSuperAdmin: false, canManageQuotes: false }]);
  let [q] = await db.insert(quotes).values({ userId: customer.id, fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
    homeSize: "studio", serviceMode: "general_point_to_point", workflowMode: "dispatch", isPartial: false,
     contactName: "Synthetic client", contactEmail: customer.email, contactPhone: "+525555555555", requiredVehicleWeightKg: options.weight,
    utmSource: `finance-fixture-${suffix}`, moveDate: new Date(Date.now() + 10 * 86400_000) }).returning();
  [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review", priceProposalVersion: 1,
    priceProposalAmount: "10000.00", priceProposalCurrency: "MXN" }).where(eq(quotes.id, q.id)).returning();
  const start = new Date(Date.now() + (options.serviceInHours || 240) * 3600_000);
  const sentAt = new Date(Date.now() - (options.expired ? 3 * 86400_000 : 3600_000));
  const deadline = new Date(Math.min(sentAt.getTime() + 48 * 3600_000, start.getTime() - 24 * 3600_000));
  const context = await finalReviewContext(db, q);
  const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: q.id, version: 1, amount: "10000.00", currency: "MXN",
    sentBy: admin.id, deadline: new Date(deadline.getTime() + (options.disclosedExtraHours || 0) * 3600_000), snapshot: { fingerprints: context.fingerprints,
      paymentPolicy: COMMERCIAL_POLICY, agreedServiceStart: start.toISOString(), serviceTimezone: "America/Mexico_City", taxes: "1379.31", ...options.snapshot,
      quote: { ...q, contactName: customer.fullName || "Synthetic customer", contactEmail: customer.email, contactPhone: "+525555555555", ...(options.snapshot?.quote || {}) } },
    ...(options.unsent ? { preparedAt: new Date(), terms: "Synthetic exact terms" } : {}),
    paymentRequest: { instructions: "Synthetic only", amount: "10000.00", currency: "MXN",
      ...(options.hostedUrl ? { method: "hosted_link", hostedUrl: options.hostedUrl } : {}) } }).returning();
  await db.insert(quoteFinalOfferStates).values({ quoteId: q.id, offerRevisionId: offer.id,
    deliveryState: options.unsent ? "prepared" : "accepted", sendKey: `synthetic-${suffix}`, pdfEs: "synthetic", pdfEn: "synthetic",
    ...(options.unsent ? {} : { acceptedAt: sentAt, providerEvidence: { offerRevisionId: offer.id, recipient: customer.email } }) });
  if (!options.unsent) {
  await db.insert(quoteCustomerDecisions).values({ quoteId: q.id, offerRevisionId: offer.id, decision: "offer_sent", actorId: admin.id });
  if (options.ack !== false) await db.insert(quoteCustomerDecisions).values({ quoteId: q.id, offerRevisionId: offer.id, decision: "accepted", actorId: customer.id });
  await db.insert(quoteOfferPaymentWindows).values({ quoteId: q.id, offerRevisionId: offer.id, sentAt, expiresAt: deadline,
    timezone: "America/Mexico_City", serviceStart: start, policy: COMMERCIAL_POLICY });
   [q] = await db.update(quotes).set({ commercialStage: "sent", workflowStatus: "sent",
     priceClientResponse: options.ack === false ? null : "accepted" }).where(eq(quotes.id, q.id)).returning();
  }
  const command = (body: any, actorId = admin.id) => financeCommand(q.id,
    body.action === "confirm_booking" ? { offerRevisionId: offer.id, ...body } : body, actorId);
  const receive = (overrides: Record<string, unknown> = {}) => command({ action: "receipt", key: `receipt-${suffix}-${Math.random()}`, offerRevisionId: offer.id,
    amount: "10000.00", currency: "MXN", reference: `bank-${suffix}-${Math.random()}`, evidenceReference: "synthetic-settlement", effectiveAt: new Date().toISOString(),
    transactionFee: "300.00", feeEvidence: "synthetic-fee-evidence", ...overrides });
  const verifyOnly = (r: any, action = "verify") => command({ action, receiptId: r.id, reason: "Synthetic bank settlement verified", evidenceReference: "synthetic-bank-statement" });
  // Legacy journeys assume payment is followed by the explicit confirmation command.
  const verify = async (r: any, action = "verify") => {
    const out = await verifyOnly(r, action);
    await command({ action: "confirm_booking", reason: "Synthetic explicit confirmation" }).catch(() => undefined);
    return out;
  };
  return { q, offer, command, receive, verify, verifyOnly, admin, customer, operator, deadline, start };
}

test("return readiness exposes every stored external link, including unsent revisions; evidence then return retains frozen history", async () => {
  const f = await fixture({ unsent: true, hostedUrl: "https://external.example.test/first" });
  const [older] = await db.insert(quoteOfferRevisions).values({ quoteId: f.q.id, version: 0,
    amount: f.offer.amount, currency: f.offer.currency, sentBy: f.admin.id,
    snapshot: f.offer.snapshot, paymentRequest: { hostedUrl: "https://external.example.test/older" } }).returning();
  await db.insert(quoteFinalOfferStates).values({ quoteId: f.q.id, offerRevisionId: older.id,
    deliveryState: "prepared", sendKey: randomUUID(), pdfEs: "older-frozen-pdf", pdfEn: "older-frozen-pdf-en" });
  await advanceQuoteWithoutSending(f.q.id, f.admin.id, { key: randomUUID(), action: "advance", acknowledgeNoSend: true });
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const readiness = () => quoteReopeningReadiness(db, q);
  const beforeStates = await db.query.quoteFinalOfferStates.findMany({ where: eq(quoteFinalOfferStates.quoteId, q.id) });
  const beforeOffers = await db.query.quoteOfferRevisions.findMany({ where: eq(quoteOfferRevisions.quoteId, q.id) });
  const command = { quoteId: q.id, actorId: f.admin.id, command: "reopen" as const, expectedVersion: q.commercialVersion,
    offerRevisionId: f.offer.id, key: randomUUID(), reason: "Synthetic return after real offline reconciliation evidence" };
  const initial = await readiness();
  assert.equal(initial.ready, false);
  assert.deepEqual(new Set(initial.holds.filter(h => h.code === "external").map(h => h.offerId)), new Set([f.offer.id, older.id]));
  assert.ok(initial.holds.every(h => h.canReconcile));
  await assert.rejects(quoteCommand(command), /Verify external link/);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", registerFinalOfferRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const call = (suffix: string, body?: any, actor = f.admin.id) => fetch(`${base}/api/admin/quotes/${q.id}/${suffix}`, {
    method: body ? "POST" : "GET", headers: { "x-fixture-user": actor, Origin: base, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try {
    const evidence = { evidence: "Synthetic provider statement: previous link deactivated, reference OFFLINE-001.", expectedVersion: q.commercialVersion };
    assert.equal((await call("reopening-readiness", undefined, f.customer.id)).status, 403);
    assert.equal((await call(`final-offers/${older.id}/deactivate`, evidence, f.customer.id)).status, 403);
    assert.equal((await call(`final-offers/${older.id}/deactivate`, { ...evidence, evidence: "short" })).status, 400);
    assert.equal((await call(`final-offers/${older.id}/deactivate`, { ...evidence, expectedVersion: q.commercialVersion - 1 })).status, 409);
    const read = await call("reopening-readiness");
    assert.equal(read.status, 200);
    assert.equal((await read.json()).holds.length, 2);
    assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }), q, "readiness never modifies the quote");
    assert.deepEqual(await db.query.quoteFinalOfferStates.findMany({ where: eq(quoteFinalOfferStates.quoteId, q.id) }), beforeStates);
    await pool.query("ALTER TABLE quote_payment_receipts RENAME TO reopening_hidden_receipts");
    try {
      const unavailable = await call("reopening-readiness");
      assert.equal(unavailable.status, 503);
      assert.equal((await unavailable.json()).ready, undefined, "missing evidence is never readiness");
    } finally { await pool.query("ALTER TABLE reopening_hidden_receipts RENAME TO quote_payment_receipts"); }
    for (const offer of [f.offer, older]) {
      const response = await call(`final-offers/${offer.id}/deactivate`, evidence);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { recorded: true, providerEnforced: false });
      assert.equal((await call(`final-offers/${offer.id}/deactivate`, evidence)).status, 200, "same evidence is repeat-safe");
    }
    assert.equal((await readiness()).ready, true);
    assert.equal((await db.query.quoteActivityLog.findMany({ where: and(eq(quoteActivityLog.quoteId, q.id),
      eq(quoteActivityLog.actionType, "quote.external_link_manual_reconciliation")) })).length, 2);
    await assert.rejects(quoteCommand({ ...command, offerRevisionId: older.id }), /Quote changed/);
    await assert.rejects(quoteCommand({ ...command, expectedOfferRevisionId: null }), /Quote changed/);
    const results = await Promise.all([quoteCommand(command), quoteCommand(command), quoteCommand(command)]);
    assert.ok(results.every(r => r.commercialStage === "under_review"));
    assert.deepEqual(results[0], results[1]);
    await assert.rejects(quoteCommand({ ...command, key: randomUUID() }), /Quote changed/);
    const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    assert.equal(saved.quoteNumber, q.quoteNumber);
    assert.equal(saved.priceProposalVersion, q.priceProposalVersion + 1);
    assert.deepEqual(await db.query.quoteOfferRevisions.findMany({ where: eq(quoteOfferRevisions.quoteId, q.id) }), beforeOffers);
    for (const before of beforeStates) {
      const after = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, before.offerRevisionId) }))!;
      assert.ok(after.supersededAt);
      assert.equal(after.pdfEs, before.pdfEs); assert.equal(after.pdfEn, before.pdfEn);
      assert.equal(after.deliveryState, "prepared", "return never fabricates sending");
    }
    assert.equal((await db.query.quoteCustomerDecisions.findMany({ where: eq(quoteCustomerDecisions.quoteId, q.id) })).length, 0);
    assert.equal((await db.query.quoteActivityLog.findMany({ where: and(eq(quoteActivityLog.quoteId, q.id),
      eq(quoteActivityLog.actionType, "commercial.reopened")) })).length, 1);
    assert.equal((await call(`final-offers/${older.id}/deactivate`, evidence)).status, 409, "cannot write stale retired offer evidence");
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("return readiness and command preserve no-link, unresolved delivery, funds, booking and unavailable-evidence safeguards", async () => {
  for (const scenario of ["direct", "delivery", "receipt", "paid", "booking", "unavailable"] as const) {
    const f = await fixture();
    if (scenario === "delivery") await db.update(quoteFinalOfferStates).set({ deliveryState: "review" })
      .where(eq(quoteFinalOfferStates.offerRevisionId, f.offer.id));
    if (["receipt", "paid", "booking"].includes(scenario)) {
      const receipt = await f.receive();
      if (scenario !== "receipt") await f.verifyOnly(receipt);
      if (scenario === "booking") await f.command({ action: "confirm_booking", reason: "Synthetic protected booking" });
    }
    const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    const run = () => quoteCommand({ quoteId: q.id, actorId: f.admin.id, command: "reopen", key: randomUUID(),
      expectedVersion: q.commercialVersion, reason: "Synthetic readiness parity check" });
    if (scenario === "unavailable") {
      await pool.query("ALTER TABLE quote_payment_receipts RENAME TO reopening_hidden_receipts");
      try { await assert.rejects(quoteReopeningReadiness(db, q)); await assert.rejects(run()); }
      finally { await pool.query("ALTER TABLE reopening_hidden_receipts RENAME TO quote_payment_receipts"); }
    } else {
      const readiness = await quoteReopeningReadiness(db, q);
      assert.equal(readiness.ready, scenario === "direct", scenario);
      if (scenario === "direct") assert.equal((await run()).commercialStage, "under_review");
      else {
        assert.ok(readiness.holds.some(h => h.code === (scenario === "delivery" ? "delivery" : scenario === "booking" ? "service" : "funds")));
        await assert.rejects(run());
        assert.equal((await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, f.offer.id) }))!.supersededAt, null);
      }
    }
  }
});

test("managed payment holds cannot be cleared with external-link evidence", async () => {
  const f = await fixture({ hostedUrl: "https://managed.example.test/synthetic" });
  await db.insert(tokuLinks).values({
    key: randomUUID(), token: randomUUID(), tokenHash: randomUUID(), payloadHash: "synthetic",
    customerName: "Synthetic", customerEmail: "synthetic@example.test", customerPhone: "+525555555555",
    concept: "Synthetic", amount: f.offer.amount, creatorId: f.admin.id, quoteId: f.q.id, offerRevisionId: f.offer.id,
    dryRun: false, methods: ["card"], delivery: "none", wantsFactura: false, publicoGeneral: true, fiscal: {},
    expiresAt: new Date(Date.now() + 86400_000), providerSessionId: `synthetic-${randomUUID()}`,
  });
  const readiness = await quoteReopeningReadiness(db, f.q);
  assert.equal(readiness.ready, false);
  assert.ok(readiness.holds.some(h => h.code === "managed" && h.offerId === f.offer.id));
  assert.equal(readiness.holds.some(h => h.code === "external"), false);
  await assert.rejects(quoteCommand({ quoteId: f.q.id, actorId: f.admin.id, command: "reopen", key: randomUUID(),
    expectedVersion: f.q.commercialVersion, reason: "Cannot fake provider cancellation" }), /managed payment/);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = f.admin.id; next(); });
  app.use("/api", registerFinalOfferRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const result = await fetch(`${base}/api/admin/quotes/${f.q.id}/final-offers/${f.offer.id}/deactivate`, {
      method: "POST", headers: { Origin: base, "Content-Type": "application/json" },
      body: JSON.stringify({ evidence: "Manual text cannot retire a managed provider operation.", expectedVersion: f.q.commercialVersion }),
    });
    assert.equal(result.status, 409);
    assert.equal((await db.query.quoteFinalOfferStates.findFirst({
      where: eq(quoteFinalOfferStates.offerRevisionId, f.offer.id),
    }))!.deactivationEvidence, null);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("guided exact external payment verifies once, records no customer click, and requires explicit booking", async () => {
  const f = await fixture({ ack: false });
  const verification = { reason: "Checked synthetic bank deposit" };
  const body = { action: "receipt", key: randomUUID(), offerRevisionId: f.offer.id, amount: f.offer.amount, currency: "MXN",
    effectiveAt: new Date().toISOString(), reference: randomUUID(), evidenceReference: "bank-proof", transactionFee: "0", verification };
  await assert.rejects(f.command(body, f.operator.id), /authority/);
  const rows = await Promise.all([f.command(body), f.command(body)]);
  assert.equal(rows[0].id, rows[1].id);
  assert.equal(rows[0].status, "verified");
  const view = await getSentQuoteFollowup(f.q.id, f.admin.id);
  assert.equal(view.acknowledgment, null);
  assert.equal(view.acceptanceFromPayment, true);
  assert.equal(view.paymentState, "confirmed");
  assert.equal(view.finance.confirmation.eligible, true);
  assert.equal((await getPaidHandoff(f.q.id)).service, null);
  assert.equal((await db.select().from(quoteFinanceEvents).where(and(eq(quoteFinanceEvents.quoteId, f.q.id),
    eq(quoteFinanceEvents.type, "receipt.verified")))).length, 1);
  assert.equal((await f.command({ action: "confirm_booking", reason: "Explicit approval after settlement" })).confirmed, true);
});

test("simple mark-paid accepts optional evidence and records one truthful administrator attestation", async () => {
  const f = await fixture({ ack: false });
  const input = { action: "mark_paid", key: randomUUID(), offerRevisionId: f.offer.id };
  const [first, replay] = await Promise.all([f.command(input), f.command(input)]);
  assert.equal(first.id, replay.id);
  assert.equal(first.status, "verified");
  assert.equal(first.amount, f.offer.amount);
  assert.equal(first.source, "external_other");
  const entries = await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, f.q.id));
  assert.equal(entries.length, 1);
  const attestation = await db.query.quoteFinanceEvents.findFirst({ where: and(
    eq(quoteFinanceEvents.quoteId, f.q.id), eq(quoteFinanceEvents.type, "payment.manual_attestation")) });
  assert.equal((attestation?.data as any)?.supportingEvidenceProvided, false);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
  assert.equal((await getPaidHandoff(f.q.id)).service, null, "payment does not implicitly book");
  assert.equal((await f.command({ ...input, key: randomUUID() })).id, first.id, "a fresh click does not duplicate a fully paid ledger");
  await assert.rejects(f.command({ ...input, evidenceReference: "changed payload" }), /key reused/);
});

test("simple mark-paid verifies an existing pending receipt without recapturing its amount or evidence", async () => {
  const f = await fixture();
  const receipt = await f.receive();
  const paid = await f.command({ action: "mark_paid", key: randomUUID(), offerRevisionId: f.offer.id, receiptId: receipt.id });
  assert.equal(paid.id, receipt.id);
  assert.equal(paid.status, "verified");
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, f.q.id))).length, 1);
  await assert.rejects(f.command({ action: "mark_paid", key: randomUUID(), offerRevisionId: f.offer.id }, f.operator.id), /authority/);
});

test("simple mark-paid supports historical unsent quotes without manufacturing sending or booking", async () => {
  const f = await fixture({ unsent: true });
  await advanceQuoteWithoutSending(f.q.id, f.admin.id, { key: randomUUID(), action: "advance", acknowledgeNoSend: true });
  const paid = await f.command({ action: "mark_paid", key: randomUUID(), offerRevisionId: f.offer.id });
  assert.equal(paid.status, "verified");
  const view = await getSentQuoteFollowup(f.q.id, f.admin.id);
  assert.equal(view.paymentState, "confirmed");
  assert.equal(view.sendEvidence.currentSend, false);
  assert.equal(view.acknowledgment, null);
  assert.equal((await getPaidHandoff(f.q.id)).service, null);
});

test("warning-based Programada advances an unpaid unsent quote and creates only one pending-collection service", async () => {
  const f = await fixture({ unsent: true });
  await advanceQuoteWithoutSending(f.q.id, f.admin.id, { key: randomUUID(), action: "advance", acknowledgeNoSend: true });
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const input = { quoteId: q.id, actorId: f.admin.id, command: "transition" as const, toStage: "confirmed" as const,
    expectedVersion: q.commercialVersion, acknowledgeWarnings: true, key: randomUUID(), reason: "Explicit administrative scheduling" };
  const first = await quoteCommand(input);
  const replay = await quoteCommand(input);
  assert.equal(first.workQueueStage, "confirmed");
  assert.equal(replay.service?.id, first.service?.id);
  assert.ok(first.service?.serviceNumber);
  const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(saved.commercialStage, "under_review");
  assert.equal(saved.commercialConfirmedAt, null);
  const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) });
  assert.equal((service?.snapshot as any)?.source.scope, "administrative_booking");
  const collection = await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, service!.id) });
  assert.equal(collection?.status, "pending");
  assert.equal(collection?.verifiedAt, null);
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, q.id))).length, 0);
  assert.equal((await db.select().from(quoteCustomerDecisions).where(eq(quoteCustomerDecisions.quoteId, q.id))).length, 0);
  assert.equal((await db.select().from(quoteOfferPaymentWindows).where(eq(quoteOfferPaymentWindows.quoteId, q.id))).length, 0);
  await assert.rejects(quoteCommand({ ...input, key: randomUUID() }), /Quote changed/);
  await assert.rejects(quoteCommand({ ...input, actorId: f.customer.id, key: randomUUID() }), /quote-management/);
});

test("quote-management staff can progress with warnings but cannot confirm a payment", async () => {
  const f = await fixture({ ack: false });
  const advanced = await quoteCommand({ quoteId: f.q.id, actorId: f.operator.id, command: "transition", toStage: "confirmed",
    expectedVersion: f.q.commercialVersion, acknowledgeWarnings: true, key: randomUUID(), reason: "Sales administrator explicitly advanced the queue" });
  assert.equal(advanced.workQueueStage, "confirmed");
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
  await assert.rejects(f.command({ action: "mark_paid", key: randomUUID(), offerRevisionId: f.offer.id }, f.operator.id), /authority/);
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, f.q.id))).length, 0);
});

test("warning acknowledgement preserves the ordinary financially confirmed booking when all evidence is already verified", async () => {
  const f = await fixture();
  await f.verifyOnly(await f.receive());
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const result = await quoteCommand({ quoteId: q.id, actorId: f.admin.id, command: "transition", toStage: "confirmed",
    expectedVersion: q.commercialVersion, offerRevisionId: f.offer.id, acknowledgeWarnings: true,
    key: randomUUID(), reason: "Schedule the already fully paid and accepted booking" });
  assert.equal(result.commercialStage, "confirmed");
  assert.ok(result.service?.serviceNumber);
  const collection = await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, result.service!.id) });
  assert.equal(collection?.status, "verified");
});

test("an absent prepared revision warns without preventing administrative Programada", async () => {
  const f = await fixture({ unsent: true });
  await advanceQuoteWithoutSending(f.q.id, f.admin.id, { key: randomUUID(), action: "advance", acknowledgeNoSend: true });
  const [q] = await db.update(quotes).set({ priceProposalVersion: 2 }).where(eq(quotes.id, f.q.id)).returning();
  const result = await quoteCommand({ quoteId: q.id, actorId: f.operator.id, command: "transition", toStage: "confirmed",
    expectedVersion: q.commercialVersion, acknowledgeWarnings: true, key: randomUUID(), reason: "Advance with missing agreement details" });
  assert.equal(result.workQueueStage, "confirmed");
  const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) });
  assert.equal((service?.snapshot as any)?.commercialTerms, null, "no invented contract or zero price");
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, q.id))).length, 0);
});

test("unavailable optional payment reads do not prevent warning-based Programada", async () => {
  const f = await fixture();
  await pool.query("ALTER TABLE quote_payment_receipts RENAME TO advisory_hidden_receipts");
  try {
    const result = await quoteCommand({ quoteId: f.q.id, actorId: f.operator.id, command: "transition", toStage: "confirmed",
      expectedVersion: f.q.commercialVersion, acknowledgeWarnings: true, key: randomUUID(), reason: "Advance while optional payment status cannot be read" });
    assert.equal(result.workQueueStage, "confirmed");
    const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    assert.equal(q.commercialStage, "sent");
    assert.ok((q.finalReview as any).administrativeOutcome.warnings.some((value: string) => value.includes("No se pudo verificar")));
  } finally { await pool.query("ALTER TABLE advisory_hidden_receipts RENAME TO quote_payment_receipts"); }
});

test("warning-based Programada remains possible when optional service numbering is unavailable", async () => {
  const f = await fixture();
  await pool.query("ALTER TABLE operational_services DISABLE TRIGGER operational_service_number_guard");
  try {
    const result = await quoteCommand({ quoteId: f.q.id, actorId: f.admin.id, command: "transition", toStage: "confirmed",
      expectedVersion: f.q.commercialVersion, acknowledgeWarnings: true, key: randomUUID(), reason: "Scheduling with a service-setup warning" });
    assert.equal(result.workQueueStage, "confirmed");
    assert.equal(result.service, undefined);
    const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    assert.ok((q.finalReview as any).administrativeOutcome.warnings.some((s: string) => s.includes("Servicio pendiente")));
    assert.equal(q.commercialStage, "sent");
  } finally { await pool.query("ALTER TABLE operational_services ENABLE TRIGGER operational_service_number_guard"); }
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const retry = await quoteCommand({ quoteId: q.id, actorId: f.admin.id, command: "transition", toStage: "confirmed",
    expectedVersion: q.commercialVersion, acknowledgeWarnings: true, key: randomUUID(), reason: "Retry the pending service setup" });
  assert.ok(retry.service?.serviceNumber);
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id))).length, 1);
});

test("administrative loss preserves unresolved funds instead of falsely clearing financial obligations", async () => {
  const f = await fixture();
  const receipt = await f.receive();
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const result = await quoteCommand({ quoteId: q.id, actorId: f.admin.id, command: "close_lost", reasonCode: "other",
    expectedVersion: q.commercialVersion, acknowledgeWarnings: true, key: randomUUID(), reason: "Administrative loss, financial review still pending" });
  assert.equal(result.workQueueStage, "lost");
  const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(saved.commercialStage, "sent");
  assert.equal((await db.query.quotePaymentReceipts.findFirst({ where: eq(quotePaymentReceipts.id, receipt.id) }))?.status, receipt.status);
  assert.equal((saved.finalReview as any).administrativeOutcome.target, "lost");
  const preview = await sentFollowupCommand(q.id, { action: "preview", offerRevisionId: f.offer.id,
    channel: "manual_whatsapp", purpose: "move" }, f.admin.id) as any;
  assert.equal(preview.blocked, "closed_or_cancelled", "administrative loss also stops queued reminders at dispatch");
});

test("move-only reminders remain available after payment without requesting another payment", async () => {
  const f = await fixture();
  await f.verifyOnly(await f.receive());
  const paidPreview = await sentFollowupCommand(f.q.id, {
    action: "preview", offerRevisionId: f.offer.id, channel: "manual_whatsapp", purpose: "payment",
  }, f.admin.id);
  assert.equal((paidPreview as any).blocked, "funds_recorded_review_before_contact");
  const movePreview = await sentFollowupCommand(f.q.id, {
    action: "preview", offerRevisionId: f.offer.id, channel: "manual_whatsapp", purpose: "move",
  }, f.admin.id) as any;
  assert.equal(movePreview.blocked, null);
  assert.match(movePreview.body, /seguimiento a tu mudanza/);
  assert.doesNotMatch(movePreview.body, /10000|10,000|https:|paga|pago/i);
  const queued = await sentFollowupCommand(f.q.id, { action: "reminder", key: randomUUID(), offerRevisionId: f.offer.id,
    channel: "manual_whatsapp", purpose: "move", previewToken: movePreview.previewToken }, f.admin.id) as any;
  assert.ok(queued.id);
  assert.equal(queued.status, "queued");
});

test("an administratively unsent quote can return to review without retaining its Enviada placement", async () => {
  const f = await fixture({ unsent: true });
  await advanceQuoteWithoutSending(f.q.id, f.admin.id, { key: randomUUID(), action: "advance", acknowledgeNoSend: true });
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const result = await quoteCommand({ quoteId: q.id, actorId: f.admin.id, command: "reopen",
    expectedVersion: q.commercialVersion, key: randomUUID(), reason: "Adjust price and reissue the same quote" });
  assert.equal(result.workQueueStage, "under_review");
  const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal((saved.finalReview as any).administrativeProgression, null);
  assert.equal(saved.priceProposalVersion, q.priceProposalVersion + 1);
});

test("historical external verification requires an audited advance and exact terms; it never sends or books", async () => {
  const f = await fixture({ unsent: true });
  const body = { key: randomUUID(), reference: randomUUID(), effectiveAt: new Date(Date.now() - 86_400_000).toISOString(),
    verification: { reason: "Verified off-platform transfer", historicalTermsEvidence: "Signed work order with exact date, amount, and scope" } };
  await assert.rejects(f.receive(body), /avance histórico/);
  await advanceQuoteWithoutSending(f.q.id, f.admin.id, { key: randomUUID(), action: "advance", acknowledgeNoSend: true });
  assert.equal((await getSentQuoteFollowup(f.q.id, f.admin.id)).finance.historicalPaymentEligible, true);
  await assert.rejects(f.receive({ ...body, verification: { reason: "Insufficient evidence" } }), /acuerdo histórico/);
  const [first, replay] = await Promise.all([f.receive(body), f.receive(body)]);
  assert.equal(first.status, "verified");
  assert.equal(first.id, replay.id);
  const view = await getSentQuoteFollowup(f.q.id, f.admin.id);
  assert.equal(view.paymentState, "confirmed");
  assert.equal(view.finance.historicalUnsent, true);
  assert.equal(view.finance.confirmation.eligible, false);
  assert.equal(view.finance.payable, false);
  assert.equal(view.acknowledgment, null);
  assert.equal(view.sendEvidence.currentSend, false);
  assert.equal((await getPaidHandoff(f.q.id)).service, null);
  assert.equal(await db.query.quoteOfferPaymentWindows.findFirst({ where: eq(quoteOfferPaymentWindows.quoteId, f.q.id) }), undefined);
  await assert.rejects(f.command({ action: "confirm_booking", reason: "Not a sent offer" }), /Only a sent offer/);
  await assert.rejects(f.command({ action: "lost", reasonCode: "other", notes: "Should not be lost", evidenceReference: "test" }), /uncertain funds/);
  await assert.rejects(advanceQuoteWithoutSending(f.q.id, f.admin.id, { key: randomUUID(), action: "reopen", acknowledgeNoSend: true }), /fondos/);
});

test("historical move reminders require exact contact-only previews and a WhatsApp handoff is not delivery", async () => {
  const f = await fixture({ unsent: true });
  await advanceQuoteWithoutSending(f.q.id, f.admin.id, { key: randomUUID(), action: "advance", acknowledgeNoSend: true });
  const base = { offerRevisionId: f.offer.id, channel: "manual_whatsapp" } as const;
  const preview = await sentFollowupCommand(f.q.id, { action: "preview", ...base, purpose: "move" }, f.operator.id);
  assert.ok(preview.previewToken);
  assert.doesNotMatch(preview.body, /https:|10000|pago|oferta/i);
  const payment = await sentFollowupCommand(f.q.id, { action: "preview", ...base, purpose: "payment" }, f.operator.id);
  assert.ok(payment.blocked);
  await assert.rejects(queueSentReminder(f.q.id, { action: "reminder", key: randomUUID(), ...base, purpose: "move",
    previewToken: "different-preview" }, f.operator.id), /reminder_preview_changed/);
  const intent = await queueSentReminder(f.q.id, { action: "reminder", key: randomUUID(), ...base, purpose: "move",
    previewToken: preview.previewToken }, f.operator.id);
  const handoff = await dispatchSentReminder(f.q.id, intent.id, f.operator.id);
  assert.equal(handoff.status, "manual_share_only");
  assert.match(handoff.manualUrl!, /^https:\/\/wa.me\//);
  await dispatchSentReminder(f.q.id, intent.id, f.operator.id);
  const activity = await db.query.quoteActivityLog.findMany({ where: (row, { and, eq }) => and(eq(row.quoteId, f.q.id), eq(row.actionType, "reminder.manual_share_only")) });
  assert.equal(activity.length, 1);
  assert.equal(activity[0].actorId, f.operator.id);
  assert.equal((await getSentQuoteFollowup(f.q.id, f.admin.id)).sendEvidence.currentSend, false);
});

test("explicit sent payment reminder binds an eligible link and refuses dispatch after the recipient changes", async () => {
  const link = "https://payments.example.test/synthetic-quote";
  const f = await fixture({ hostedUrl: link });
  const base = { offerRevisionId: f.offer.id, channel: "email", purpose: "payment" } as const;
  const previous = process.env.MIGRATION_MODE;
  process.env.MIGRATION_MODE = "false"; // Preview/queue are local; dispatch below injects a no-network transport.
  try {
    const preview = await sentFollowupCommand(f.q.id, { action: "preview", ...base }, f.operator.id);
    assert.ok(preview.previewToken);
    assert.ok(preview.body.includes(link));
    const queued = await queueSentReminder(f.q.id, { action: "reminder", ...base, key: randomUUID(), previewToken: preview.previewToken }, f.operator.id);
    await db.update(quotes).set({ contactEmail: "different-recipient@example.test" }).where(eq(quotes.id, f.q.id));
    let calls = 0;
    const result = await dispatchSentReminder(f.q.id, queued.id, f.operator.id, async () => { calls++; throw new Error("Unexpected transport"); });
    assert.equal(calls, 0);
    assert.equal(result.status, "suppressed");
    assert.equal(result.safeError, "contact_changed_or_unavailable");
  } finally {
    if (previous === undefined) delete process.env.MIGRATION_MODE;
    else process.env.MIGRATION_MODE = previous;
  }
});
const enqueue = (f: any, channel = "email", key = `reminder-${f.q.id}`) => queueSentReminder(f.q.id,
  { action: "reminder", key, offerRevisionId: f.offer.id, channel }, f.operator.id);

async function paidOutcomeFixture() {
  const f = await fixture();
  await db.update(quotes).set({ followUpOwnerId: f.operator.id }).where(eq(quotes.id, f.q.id));
  await f.verify(await f.receive());
  const s = (await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, f.q.id) }))!;
  return { ...f, service: s };
}
async function startService(f: Awaited<ReturnType<typeof paidOutcomeFixture>>) {
  const [mover] = await db.insert(users).values({ email: `performance-mover-${f.q.id}@example.test`, userType: "mover" }).returning();
  const [partner] = await db.insert(moverProfiles).values({ userId: mover.id, companyName: "Synthetic performance mover",
    partnerStatus: "active", onboardingComplete: true }).returning();
  await db.insert(companies).values({ id: partner.id, moverProfileId: partner.id, name: partner.companyName,
    classification: "partner", ownerUserId: mover.id });
  await db.insert(partnerParticipation).values({ moverProfileId: partner.id, enabled: true, directAllocation: true, reviewedBy: f.admin.id });
  const end = new Date(+f.start + 4 * 3600_000);
  const [{ vehicle, driver: crew }] = await directCapacityFixture(f.q.id, [partner.id], f.admin.id, f.start, end);
  const assignment = await proposeAssignment({ quoteId: f.q.id, moverProfileId: partner.id,
    vehicleIds: [vehicle.id], startsAt: f.start, endsAt: end, actorId: f.admin.id });
  await confirmSyntheticDriver(assignment, crew.id, vehicle.id, f.admin.id);
  await respondToAssignment({ assignmentId: assignment.id, moverProfileId: partner.id, response: "accepted", actorId: mover.id });
  let key = 0;
  const command = async (command: string, extra: any = {}) => {
    const state = await db.query.servicePreparations.findFirst({ where: eq(servicePreparations.serviceId, f.service.id) });
    return serviceCommand(f.service.id, { command, key: `prepare-${++key}`, expectedVersion: state?.version || 0,
      evidenceReference: "synthetic-service-evidence", ...extra }, f.admin.id, "super_admin");
  };
  await assert.rejects(command("depart"), /Both current/);
  await command("begin_preparation");
  await assert.rejects(command("approve_operations"), /subsecciones/,
    "new services cannot bypass subsection reviews with the retired approval API");
  for (const section of ["contact", "route", "inventory", "appointment", "allocation"])
    await command("review_section", { section, reviewed: true });
  await assert.rejects(command("depart"), /Finaliza la revisión/);
  await command("review_section", { section: "price", reviewed: true });
  await command("complete_preparation");
  assert.deepEqual((await db.query.servicePreparations.findFirst({
    where: eq(servicePreparations.serviceId, f.service.id),
  }))!.approvals, {}, "current preparation must not manufacture legacy team approvals");
  await command("depart");
  await command("start");
  const state = (await db.query.servicePreparations.findFirst({ where: eq(servicePreparations.serviceId, f.service.id) }))!;
  return (extra: any = {}, actorId = f.admin.id) => serviceCommand(f.service.id, {
    command: "perform", key: `perform-${f.service.id}`, expectedVersion: state.version,
    evidenceReference: "synthetic-signed-performance", outstandingItems: [], incidents: [], ...extra,
  }, actorId, "super_admin");
}
test("successful paid service closes once with immutable identity, actor, audit and feedback; not twice as a sale", async () => {
  const f = await paidOutcomeFixture();
  const scoped = () => getQuoteFunnel({ source: f.q.utmSource! });
  assert.equal((await scoped()).salesResults?.bookings, 1);
  assert.equal((await scoped()).salesResults?.creditedSales, 0);
  const perform = await startService(f);
  await assert.rejects(perform({}, f.customer.id), /Active service role/);
  await assert.rejects(perform({ evidenceReference: undefined }), /evidence/);
  const results = await Promise.all(Array.from({ length: 3 }, () => perform()));
  assert.ok(results.every(s => s.serviceId === f.service.id && s.stage === "service_performed"));
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.commercialStage, "completed");
  assert.ok(q.commercialConfirmedAt);
  const completions = await db.select().from(quoteServiceCompletions).where(eq(quoteServiceCompletions.quoteId, q.id));
  assert.equal(completions.length, 1);
  assert.equal(completions[0].actorId, f.admin.id);
  assert.equal(completions[0].serviceId, f.service.id);
  assert.equal((await listOperationalServices({ view: "service_performed", search: f.service.serviceNumber! })).some(s => s.id === f.service.id), true,
    "Successful performance must not hide the move after the quote becomes completed");
  const unrelated = await fixture();
  await assert.rejects(db.update(operationalServices).set({ quoteId: unrelated.q.id })
    .where(eq(operationalServices.id, f.service.id)));
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, f.service.id) }))?.quoteId, f.q.id);
  assert.equal((await db.select().from(serviceFeedbackRequests).where(eq(serviceFeedbackRequests.serviceId, f.service.id))).length, 1);
  assert.equal((await db.select().from(quoteStatusHistory).where(and(eq(quoteStatusHistory.quoteId, q.id), eq(quoteStatusHistory.toStatus, "completed")))).length, 1);
  await db.update(quotes).set({ followUpOwnerId: f.admin.id }).where(eq(quotes.id, q.id));
  const report = (await scoped()).salesResults!;
  assert.equal(report.bookings, 0); assert.equal(report.completed, 1); assert.equal(report.creditedSales, 1);
  assert.equal((await scoped()).stages.find(s => s.stage === "completed")!.reached, 1,
    "the submission-cohort completion funnel reconciles with outcome-based sales");
  assert.equal(report.owners[0].id, f.operator.id, "reassignment never transfers credit");
  await assert.rejects(f.command({ action: "cancel", reasonCode: "customer_requested", reason: "Too late", initiator: "customer", evidenceReference: "request" }), /previously confirmed/);
  for (const action of [
    () => db.update(quotes).set({ commercialStage: "cancelled" }).where(eq(quotes.id, q.id)),
    () => db.update(quotes).set({ workflowStatus: "closed_lost" }).where(eq(quotes.id, q.id)),
    () => db.update(operationalServices).set({ stage: "cancelled" }).where(eq(operationalServices.id, f.service.id)),
    () => db.delete(quoteServiceCompletions).where(eq(quoteServiceCompletions.quoteId, q.id)),
    () => db.update(quoteServiceCompletions).set({ evidenceReference: "rewritten" }).where(eq(quoteServiceCompletions.quoteId, q.id)),
  ]) await assert.rejects(action);
  await db.update(users).set({ isActive: false }).where(eq(users.id, f.admin.id));
  await assert.rejects(perform(), /Active service role/);
});
test("direct stages, legacy adapters and bare timestamps cannot manufacture completed service or unpaid cancellation", async () => {
  const f = await fixture();
  for (const patch of [{ commercialStage: "completed" }, { workflowStatus: "completed" }, { commercialStage: "cancelled" }, { workflowStatus: "cancelled" }])
    await assert.rejects(db.update(quotes).set(patch).where(eq(quotes.id, f.q.id)));
  await assert.rejects(f.command({ action: "cancel", reasonCode: "customer_requested", reason: "No longer needed", initiator: "customer", evidenceReference: "request" }), /unpaid withdrawals/);
  await f.command({ action: "lost", reasonCode: "customer_no_longer_needs", notes: "Withdrawal", evidenceReference: "withdrawal" });
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "lost");
  const paid = await paidOutcomeFixture();
  await assert.rejects(db.update(operationalServices).set({ stage: "finished", finishedAt: new Date(), completedAt: new Date() }).where(eq(operationalServices.id, paid.service.id)));
  await db.update(operationalServices).set({ finishedAt: new Date(), completedAt: new Date() }).where(eq(operationalServices.id, paid.service.id));
  assert.equal((await getQuoteFunnel({ source: paid.q.utmSource! })).salesResults?.creditedSales, 0);
});
for (const initiator of ["customer", "admin", "provider"]) test(`${initiator} cancellation retains confirmation and separate initiator/requester/approver without inventing sales`, async () => {
  const f = await paidOutcomeFixture();
  await db.execute(sql`INSERT INTO quote_client_intakes(quote_id) VALUES(${f.q.id})`);
  await db.execute(sql`INSERT INTO quote_prospects(quote_id,user_id,state) VALUES(${f.q.id},${f.admin.id},'associated')`);
  const intakeBefore = (await db.execute(sql`SELECT * FROM quote_client_intakes WHERE quote_id=${f.q.id}`)).rows;
  const linksBefore = (await db.execute(sql`SELECT * FROM quote_prospects WHERE quote_id=${f.q.id}`)).rows;
  const before = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const c: any = await f.command({ action: "cancel", initiator, reasonCode: initiator === "provider" ? "provider_unable_to_fulfil" : "customer_requested",
    reason: "Synthetic cancellation", evidenceReference: "initiator-evidence" });
  if (initiator !== "customer") assert.equal(c.calculation.eligible, null);
  await Promise.all([f.command({ action: "approve_cancel", cancellationId: c.id, reason: "Approved outcome; obligations preserved" }),
    f.command({ action: "approve_cancel", cancellationId: c.id, reason: "Approved outcome; obligations preserved" })]);
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.commercialStage, "cancelled");
  assert.equal((await listOperationalServices({ view: "cancelled", search: f.service.serviceNumber! })).some(s => s.id === f.service.id), true,
    "Cancelled moves remain discoverable independently of the quote label");
  assert.deepEqual((await db.execute(sql`SELECT * FROM quote_client_intakes WHERE quote_id=${f.q.id}`)).rows, intakeBefore);
  assert.deepEqual((await db.execute(sql`SELECT * FROM quote_prospects WHERE quote_id=${f.q.id}`)).rows, linksBefore);
  assert.equal((await db.execute(sql`SELECT count(*) n FROM admin_deletion_operations WHERE target_id=${f.q.id}`)).rows[0].n, "0");
  assert.deepEqual(q.commercialConfirmedAt, before.commercialConfirmedAt);
  assert.equal(q.ownerAtConfirmationId, before.ownerAtConfirmationId);
  const cancellation = (await db.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.id, c.id) }))!;
  assert.equal(cancellation.initiator, initiator); assert.equal(cancellation.requestedBy, f.admin.id); assert.equal(cancellation.approvedBy, f.admin.id);
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, f.service.id) }))?.stage, "cancelled");
  await assert.rejects(transitionService(f.service.id, "finished", f.admin.id, "", "", "performance"), /cannot be resumed/);
  const report = (await getQuoteFunnel({ source: f.q.utmSource! })).salesResults!;
  assert.equal(report.creditedSales, 0); assert.equal(report.cancellationPending, 1);
});
test("finish racing cancellation cannot produce two outcomes or unsupported credit", async () => {
  const f = await paidOutcomeFixture();
  const perform = await startService(f);
  const actions = await Promise.allSettled([
    perform(),
    f.command({ action: "cancel", initiator: "customer", reasonCode: "customer_requested", reason: "Race request", evidenceReference: "request" }),
  ]);
  assert.equal(actions.filter(a => a.status === "fulfilled").length, 1);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "completed");
  const c = await db.select().from(quoteServiceCompletions).where(eq(quoteServiceCompletions.quoteId, f.q.id));
  assert.equal(c.length, 1);
});
test("additive outcome guards are retryable and financial reversals preserve actual performance", async () => {
  for (const file of ["0063_commercial_outcomes.sql", "0077_current_platform_role_guards.sql",
    "0091_service_working_details.sql", "0092_service_subsection_completion.sql"])
    await db.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
  const f = await paidOutcomeFixture();
  const perform = await startService(f);
  await perform();
  await db.insert(quoteFinanceEvents).values({ quoteId: f.q.id, type: "toku.chargeback", actorId: f.admin.id,
    reason: "Synthetic financial reversal; no live provider", data: { synthetic: true } });
  const result = (await getQuoteFunnel({ source: f.q.utmSource! })).salesResults!;
  assert.equal(result.completed, 1);
  assert.equal(result.currencies[0].financialReviewCount, 1);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "completed");
});
test("durable reminders replay exact identity, serialize dispatch and never extend the offer", async () => {
  const f = await fixture();
  const r = await enqueue(f);
  assert.equal(r.id, (await enqueue(f)).id);
  await assert.rejects(enqueue(f, "manual_whatsapp"), /key reused/);
  let calls = 0;
  const transport: any = async () => { calls++; return { state: "accepted", id: "synthetic-provider-message" }; };
  const results = await Promise.all([dispatchSentReminder(f.q.id, r.id, f.operator.id, transport),
    dispatchSentReminder(f.q.id, r.id, f.operator.id, transport)]);
  assert.ok(results.some(r => r.status === "provider_accepted"));
  assert.equal(calls, 1);
  assert.equal((await dispatchSentReminder(f.q.id, r.id, f.operator.id, transport)).status, "provider_accepted");
  const finance = await getQuoteFinance(f.q.id, f.admin.id);
  assert.equal(new Date(finance.deadline!).toISOString(), f.deadline.toISOString());
  assert.equal(finance.followups.length, 0, "provider acceptance is not a call outcome");
});
test("funds arriving after enqueue suppress dispatch, even before verification or acknowledgment", async () => {
  const f = await fixture({ ack: false });
  const r = await enqueue(f);
  await f.receive();
  let calls = 0;
  const result = await dispatchSentReminder(f.q.id, r.id, f.operator.id,
    (async () => { calls++; throw new Error("must not send"); }) as any);
  assert.equal(result.status, "suppressed");
  assert.match(result.safeError, /funds/);
  assert.equal(calls, 0);
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).verified, "0.00");
});
test("a queued CTA that expires before dispatch is suppressed at the final check", async () => {
  const f = await fixture();
  const r = await enqueue(f);
  const originalNow = Date.now;
  let calls = 0;
  try {
    Date.now = () => f.deadline.getTime() + 1;
    const result = await dispatchSentReminder(f.q.id, r.id, f.operator.id,
      (async () => { calls++; throw new Error("must not send"); }) as any);
    assert.equal(result.status, "suppressed");
    assert.match(result.safeError, /expired/);
  } finally { Date.now = originalNow; }
  assert.equal(calls, 0);
});
test("payment received during provider dispatch serializes without duplicate reminder or confirmation", async () => {
  const f = await fixture();
  const r = await enqueue(f);
  let receipt: Promise<any> | undefined;
  const transport: any = async () => {
    receipt = f.receive();
    return { state: "accepted", id: "synthetic-racing-message" };
  };
  assert.equal((await dispatchSentReminder(f.q.id, r.id, f.operator.id, transport)).status, "provider_accepted");
  const incoming = await receipt;
  await f.verify(incoming);
  await assert.rejects(enqueue(f, "email", "another-deliberate-intent"), /closed|funds/);
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).verified, "10000.00");
});
test("expired manual WhatsApp is contact-only and never supplies evidenced closure attempts", async () => {
  const f = await fixture({ expired: true });
  await assert.rejects(enqueue(f), /expired/);
  const r = await enqueue(f, "manual_whatsapp");
  const result = await dispatchSentReminder(f.q.id, r.id, f.operator.id);
  assert.equal(result.status, "manual_share_only");
  assert.match(decodeURIComponent(result.manualUrl), /No realices pagos/);
  assert.doesNotMatch(result.manualUrl, /https%3A%2F%2F.*pay/);
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).followups.length, 0);
  await expireQuotePayments();
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
});
test("queued reminders suppress stale revisions and cancellation; ambiguous sends cannot be retried", async () => {
  const f = await fixture();
  const r = await enqueue(f);
  const transport: any = async () => { throw new Error("synthetic timeout"); };
  assert.equal((await dispatchSentReminder(f.q.id, r.id, f.operator.id, transport)).status, "ambiguous");
  assert.equal((await dispatchSentReminder(f.q.id, r.id, f.operator.id, transport)).status, "ambiguous");
  await assert.rejects(enqueue(f, "email", "different-new-intent"), /Existing reminder/);
  const g = await fixture();
  const queued = await enqueue(g);
  await g.command({ action: "lost", reasonCode: "customer_no_longer_needs", notes: "Synthetic withdrawal", evidenceReference: "synthetic-withdrawal" });
  assert.equal((await dispatchSentReminder(g.q.id, queued.id, g.operator.id, transport)).status, "suppressed");
  const h = await fixture();
  const stale = await enqueue(h);
  await h.command({ action: "followup", key: "contact-before-new-review", offerRevisionId: h.offer.id,
    channel: "phone", outcome: "contacted", evidenceReference: "synthetic-prior-revision-call" });
  const { quoteCommand } = await import("./quoteLifecycle");
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, h.q.id) }))!;
  await quoteCommand({ quoteId: q.id, actorId: h.admin.id, command: "reopen", expectedVersion: q.commercialVersion,
    key: "synthetic-reopen-followup", reason: "Customer changes require new review" });
  assert.equal((await dispatchSentReminder(h.q.id, stale.id, h.operator.id, transport)).status, "suppressed");
  const history = await getSentQuoteFollowup(h.q.id, h.operator.id);
  assert.equal(history.finance.followups[0].offerRevisionId, h.offer.id, "prior contacts retain their original revision in the work queue");
});
test("definite rejection stays failed and permissions are checked before replay or recovery", async () => {
  const f = await fixture();
  const r = await enqueue(f);
  assert.equal((await dispatchSentReminder(f.q.id, r.id, f.operator.id,
    (async () => { throw new DefinitiveRejection(); }) as any)).status, "failed");
  await assert.rejects(dispatchSentReminder(f.q.id, r.id, f.customer.id), /authority/);
  await assert.rejects(sentFollowupCommand(f.q.id, { action: "recover", eventId: "manual-toku-reference", reason: "test" }, f.operator.id), /authority/);
  await assert.rejects(sentFollowupCommand(f.q.id, { action: "recover", eventId: "manual-toku-reference", reason: "test" }, f.admin.id), /safeguards/);
  const view = await getSentQuoteFollowup(f.q.id, f.operator.id);
  assert.equal(view.sendEvidence.currentSend, true);
  assert.equal(view.acknowledgment?.offerRevisionId, f.offer.id);
  assert.equal(view.reminders[0].status, "failed");
  assert.equal(view.toku.blocked, true);
});
test("Toku declarations preserve pending evidence but never allow human finance settlement", async () => {
  const f = await fixture();
  const r: any = await f.receive({ source: "toku_declaration", reference: "customer-entered-provider-reference" });
  assert.equal(r.status, "reconciliation");
  assert.equal(r.exception, "provider_evidence_required");
  await assert.rejects(f.verify(r, "reconcile"), /human override is disabled/);
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).verified, "0.00");
  await assert.rejects(db.update(quotePaymentReceipts).set({ source: "bank_transfer" }).where(eq(quotePaymentReceipts.id, r.id)),
    (e: any) => /immutable/.test(e.cause?.message || e.message));
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql`select set_config('app.quote_actor', ${f.admin.id}, true)`);
    await tx.update(quotePaymentReceipts).set({ status: "verified", verifiedBy: f.admin.id, verifiedAt: new Date() })
      .where(eq(quotePaymentReceipts.id, r.id));
  }), (e: any) => /Toku declaration cannot be verified/.test(e.cause?.message || e.message));
});
test("receipt upload and staff quote permission never verify money; full evidence confirms once without assignment", async () => {
  const f = await fixture();
  await db.update(quotes).set({ followUpOwnerId: f.operator.id }).where(eq(quotes.id, f.q.id));
  const r: any = await f.receive();
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).balance, "10000.00");
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id))).length, 0);
  await assert.rejects(f.command({ action: "verify", receiptId: r.id, reason: "test", evidenceReference: "test" }, f.operator.id), /authority/);
  await assert.rejects(f.command({ action: "verify", receiptId: r.id, reason: "test" }), /evidenceReference/);
  await Promise.all([f.verify(r), f.verify(r), f.verify(r)]);
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.commercialStage, "confirmed");
  assert.ok(q.commercialConfirmedAt);
  const confirmedEvent = (await db.select().from(quoteFinanceEvents).where(and(
    eq(quoteFinanceEvents.quoteId, q.id), eq(quoteFinanceEvents.type, "payment.confirmed"))))[0];
  assert.equal(confirmedEvent.actorId, f.admin.id, "payment verifier remains the command actor");
  assert.equal((confirmedEvent.data as any).bookingSalespersonId, f.operator.id, "booking credit snapshots the owner, not the verifier");
  assert.equal((confirmedEvent.data as any).offerRevisionId, f.offer.id);
  assert.equal(q.ownerAtConfirmationId, f.operator.id);
  const services = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id));
  assert.equal(services.length, 1);
  assert.equal(services[0].assignmentId, null);
  const intent = await db.query.serviceConfirmations.findFirst({ where: eq(serviceConfirmations.quoteId, q.id) });
  assert.equal(intent?.status, "suppressed");
  assert.deepEqual((intent?.reservation as any).issues, ["missing_assignment"]);
  assert.equal((intent?.payload as any).offerRevisionId, f.offer.id);
  await Promise.all([handoffAcceptedQuote(q.id, f.admin.id), f.verify(r)]);
  assert.equal((await db.select().from(serviceConfirmations).where(eq(serviceConfirmations.quoteId, q.id))).length, 1);
  const history = await db.select().from(quoteStatusHistory).where(and(eq(quoteStatusHistory.quoteId, q.id), eq(quoteStatusHistory.toStatus, "confirmed")));
  assert.equal(history.length, 1);
  assert.equal((await commercialEvidence(db, q)).fullyPaid, true);
  const funnel = await getQuoteFunnel();
  assert.equal(funnel.opportunities.find(o => o.id === q.id)?.stage, "confirmed");
  assert.ok(funnel.stages.find(s => s.stage === "confirmed")!.reached >= 1);
  assert.ok(funnel.times.find(t => t.metric === "first_review")!.known >= 1);
  await assert.rejects(updateCollection(services[0].id, { status: "waived", actorId: f.admin.id }), /quote-scoped/);
  await assert.rejects(f.command({ action: "lost", reasonCode: "price_declined", notes: "test", evidenceReference: "test" }), /cannot be Lost/);
});
test("partial receipts require explicit reconciliation; top-up plus acknowledgment is gated", async () => {
  const f = await fixture();
  const a: any = await f.receive({ amount: "4000.00", transactionFee: "100.00" });
  assert.equal(a.exception, "partial_payment");
  await f.verify(a);
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).verified, "0.00");
  await f.verify(a, "reconcile");
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).verified, "4000.00");
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
  const partial = await getQuoteFunnel({ owner: "unassigned" });
  assert.equal(partial.opportunities.find(o => o.id === f.q.id)?.stage, "sent");
  const b: any = await f.receive({ amount: "6000.00", transactionFee: "200.00" });
  await f.verify(b);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "confirmed");
});
test("verified funds without customer acknowledgment stay Sent; actual acceptance atomically hands off", async () => {
  const f = await fixture({ ack: false });
  const r = await f.receive();
  await f.verify(r);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
  await assert.rejects(recordCustomerDecision({ quoteId: f.q.id, decision: "accepted", actorId: f.admin.id }), /verified customer/);
  await recordCustomerDecision({ quoteId: f.q.id, decision: "accepted", actorId: f.customer.id, offerRevisionId: f.offer.id });
  // Manually verified funds do not advance on acknowledgment; the explicit command does.
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
  await f.command({ action: "confirm_booking", reason: "Acknowledged and paid" });
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "confirmed");
});
for (const mismatch of ["wrong_currency", "overpayment", "late_payment", "duplicate_reference"]) {
  test(`${mismatch} preserves funds and blocks confirmation, expiry loss and implicit refunds`, async () => {
    const f = await fixture({ expired: mismatch === "late_payment" });
    if (mismatch === "duplicate_reference") await f.receive({ reference: "same-bank-ref" });
    const r: any = await f.receive({ ...(mismatch === "wrong_currency" ? { currency: "USD" } : {}),
      ...(mismatch === "overpayment" ? { amount: "10001.00" } : {}),
      ...(mismatch === "duplicate_reference" ? { reference: "same-bank-ref" } : {}) });
    assert.equal(r.exception, mismatch);
    await f.verify(r, "reconcile");
    await expireQuotePayments();
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
    assert.equal((await db.select().from(quoteRefunds).where(eq(quoteRefunds.quoteId, f.q.id))).length, 0);
    await assert.rejects(f.command({ action: "lost", reasonCode: "customer_no_longer_needs", notes: "test", evidenceReference: "test" }), /cannot be Lost/);
  });
}
test("same receipt key counts once and changed payload cannot reuse key", async () => {
  const f = await fixture();
  const body = { action: "receipt", key: "same-unique-payment-key", offerRevisionId: f.offer.id, amount: "10000.00", currency: "MXN", reference: "event-one",
    evidenceReference: "statement", effectiveAt: new Date().toISOString(), transactionFee: "0.00", feeEvidence: "zero-fee-settlement" };
  const [a, b]: any[] = await Promise.all([f.command(body), f.command(body)]);
  assert.equal(a.id, b.id);
  await assert.rejects(f.command({ ...body, amount: "9999.00" }), /different payload/);
});
test("expiry is restart safe, equality disables payment, closure requires 24h AND distinct attempts", async () => {
  const f = await fixture({ expired: true });
  await expireQuotePayments();
  await expireQuotePayments();
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).payable, false);
  const events = await db.select().from(quoteFinanceEvents).where(and(eq(quoteFinanceEvents.quoteId, f.q.id), eq(quoteFinanceEvents.type, "offer.expired")));
  assert.equal(events.length, 1);
  const attempt = { action: "followup", key: "followup-attempt-one", offerRevisionId: f.offer.id, channel: "phone", outcome: "no_response", evidenceReference: "call-one" };
  await f.command(attempt);
  await expireQuotePayments();
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
  await assert.rejects(f.command({ ...attempt, key: "followup-attempt-two" }), /distinct/);
  await f.command({ ...attempt, key: "followup-attempt-two", evidenceReference: "call-two" });
  await expireQuotePayments();
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "lost");
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialClosedReason, "expired_offer_closed");
  assert.equal((await getQuoteFunnel()).opportunities.find(o => o.id === f.q.id)?.stage, "lost");
});
test("cancellation snapshots calculation, needs approval, releases resources and preserves partial refunds and failures", async () => {
  const f = await fixture(); await f.verify(await f.receive());
  const service = (await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, f.q.id) }))!;
  const [partner] = await db.insert(moverProfiles).values({ userId: f.admin.id, companyName: "Synthetic provider" }).returning();
  const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: partner.id, name: "Synthetic vehicle" }).returning();
  const [assignment] = await db.insert(dispatchAssignments).values({ quoteId: f.q.id, moverProfileId: partner.id, status: "accepted", startsAt: new Date(), endsAt: new Date(Date.now() + 3600_000), proposedBy: f.admin.id }).returning();
  await db.update(operationalServices).set({ assignmentId: assignment.id }).where(eq(operationalServices.id, service.id));
  await db.insert(assignmentReservations).values({ assignmentId: assignment.id, vehicleId: vehicle.id, status: "confirmed", startsAt: assignment.startsAt, endsAt: assignment.endsAt });
  await assert.rejects(transitionService(service.id, "cancelled", f.admin.id, "test"), /quote cancellation/);
  const c: any = await f.command({ action: "cancel", reasonCode: "customer_requested", reason: "Synthetic cancellation request", initiator: "customer", evidenceReference: "customer-message" });
  assert.equal(c.calculation.eligible, "9700.00");
  assert.equal(c.status, "pending_approval");
  await assert.rejects(f.command({ action: "approve_cancel", cancellationId: c.id, reason: "approved" }, f.operator.id), /super-admin/);
  await f.command({ action: "approve_cancel", cancellationId: c.id, reason: "Approved within snapshotted policy" });
  const beforeRefund = (await getQuoteFunnel()).revenue.find(r => r.currency === "MXN")!;
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, service.id) }))?.stage, "cancelled");
  assert.equal((await db.query.assignmentReservations.findFirst({ where: eq(assignmentReservations.assignmentId, assignment.id) }))?.status, "released");
  await assert.rejects(transitionService(service.id, "confirmed", f.admin.id), /cannot be resumed/);
  const r: any = await f.command({ action: "refund", cancellationId: c.id, key: "partial-refund-one", amount: "2000.00" });
  assert.equal(r.status, "approved_pending_execution");
  await assert.rejects(f.command({ action: "refund", cancellationId: c.id, key: "excess-refund-two", amount: "8000.00" }), /exceeds/);
  const outcome = { action: "refund_status", refundId: r.id, reference: "external-refund-001", evidenceReference: "external-statement", reason: "External operation evidence" };
  await assert.rejects(f.command({ ...outcome, status: "succeeded" }), /transition/);
  await f.command({ ...outcome, status: "processing" });
  await f.command({ ...outcome, status: "succeeded" });
  await f.command({ ...outcome, status: "succeeded" });
  const second: any = await f.command({ action: "refund", cancellationId: c.id, key: "partial-refund-two", amount: "7700.00" });
  await f.command({ ...outcome, refundId: second.id, status: "failed" });
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).cancellation?.refundStatus, "failed");
  const afterRefund = await getQuoteFunnel();
  const amounts = afterRefund.revenue.find(r => r.currency === "MXN")!;
  assert.equal(Number(amounts.refunded) - Number(beforeRefund.refunded), 2000);
  assert.equal(Number(beforeRefund.refundPending) - Number(amounts.refundPending), 2000);
  assert.equal(amounts.collected, beforeRefund.collected, "cancelled money remains collected; mirrored service collection never doubles it");
  assert.equal(afterRefund.opportunities.find(o => o.id === f.q.id)?.stage, "cancelled");
  const reconciled = await getQuoteFunnel({ source: f.q.utmSource! });
  assert.equal(reconciled.submitted, 1);
  assert.equal(reconciled.stages.find(s => s.stage === "confirmed")!.reached, 1);
  assert.deepEqual(reconciled.revenue, [{ currency: "MXN", offered: "10000.00", collected: "10000.00",
    refunded: "2000.00", netRetained: "8000.00", refundPending: "7700.00" }]);
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.commercialStage, "cancelled");
  assert.ok(q.commercialConfirmedAt);
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, f.q.id)))[0].status, "verified");
  await assert.rejects(db.update(quotePaymentReceipts).set({ amount: "1.00" }).where(eq(quotePaymentReceipts.quoteId, q.id)));
  await assert.rejects(db.delete(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, q.id)));
});
test("payment and cancellation serialize: funds always preserved and never reset to unpaid", async () => {
  const f = await fixture();
  const r = await f.receive();
  const outcomes = await Promise.allSettled([f.verify(r), f.command({ action: "cancel", reasonCode: "customer_requested", reason: "Synthetic simultaneous cancellation", initiator: "customer", evidenceReference: "customer-request" })]);
  assert.ok(outcomes.some(r => r.status === "fulfilled"));
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.ok(["sent", "confirmed"].includes(q.commercialStage!));
  const receipt = await db.query.quotePaymentReceipts.findFirst({ where: eq(quotePaymentReceipts.quoteId, q.id) });
  assert.ok(receipt);
  assert.ok(["verified", "reconciliation", "awaiting_validation"].includes(receipt.status));
});
test("direct bypasses cannot rewrite expiry, confirm unpaid, delete funds or fabricate refunds", async () => {
  const f = await fixture();
  await assert.rejects(db.update(quotes).set({ commercialStage: "confirmed", workflowStatus: "closed_won" }).where(eq(quotes.id, f.q.id)));
  await assert.rejects(db.update(quoteOfferPaymentWindows).set({ expiresAt: new Date(Date.now() + 99 * 86400_000) }).where(eq(quoteOfferPaymentWindows.quoteId, f.q.id)));
  await assert.rejects(quoteCommand({ quoteId: f.q.id, actorId: f.admin.id, expectedVersion: f.q.commercialVersion, key: "bypass-stage-command", command: "transition", toStage: "lost", reason: "arbitrary-free-text" }), /structured/);
  const r: any = await f.receive();
  await assert.rejects(db.update(quotePaymentReceipts).set({ status: "verified", verifiedAt: new Date(), verifiedBy: f.operator.id }).where(eq(quotePaymentReceipts.id, r.id)));
});
test("late verification racing expiry always preserves receipt for reconciliation without service creation", async () => {
  const f = await fixture({ expired: true });
  const r: any = await f.receive({ effectiveAt: new Date(f.deadline.getTime() - 1000).toISOString() });
  await Promise.all([f.verify(r, "reconcile"), expireQuotePayments()]);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
  assert.equal((await db.query.quotePaymentReceipts.findFirst({ where: eq(quotePaymentReceipts.id, r.id) }))?.exception, "late_payment");
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id))).length, 0);
});
test("superseded revision funds and future-effective receipts remain visible and unallocated", async () => {
  const f = await fixture();
  const [old] = await db.insert(quoteOfferRevisions).values({ quoteId: f.q.id, version: 0, amount: "10000.00", currency: "MXN", sentBy: f.admin.id }).returning();
  const r: any = await f.receive({ offerRevisionId: old.id });
  assert.equal(r.exception, "superseded_revision");
  const future: any = await f.receive({ effectiveAt: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(future.exception, "future_effective_time");
  await f.verify(r, "reconcile");
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).exceptions.length, 2);
});
test("within 48h no-refund cancellation still needs approval and never creates fake refund records", async () => {
  const f = await fixture({ serviceInHours: 47 });
  await f.verify(await f.receive());
  const c: any = await f.command({ action: "cancel", reasonCode: "customer_requested", reason: "Within 48 hours request", initiator: "customer", evidenceReference: "synthetic-customer-request" });
  assert.equal(c.calculation.eligible, "0.00");
  assert.equal(c.calculation.band, "within_48h");
  await f.command({ action: "approve_cancel", cancellationId: c.id, reason: "Approved zero-refund cancellation" });
  await assert.rejects(f.command({ action: "refund", cancellationId: c.id, key: "forbidden-zero-band", amount: "1.00" }), /exceeds/);
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).cancellation?.refundStatus, "no_refund_due");
});
test("unconfirmed partial funds stay in explicit financial review, not forced into Lost or Cancelled", async () => {
  const f = await fixture();
  const r: any = await f.receive({ amount: "4000.00" });
  await assert.rejects(f.command({ action: "cancel", reasonCode: "customer_requested", reason: "Customer withdrew partial payment", initiator: "customer", evidenceReference: "synthetic-partial-cancel-request" }), /previously confirmed/);
  await assert.rejects(f.command({ action: "lost", reasonCode: "customer_no_longer_needs", notes: "Withdrawal", evidenceReference: "request" }), /uncertain funds/);
  const view = await getQuoteFinance(f.q.id, f.admin.id);
  assert.equal(view.cancellation, null);
  assert.equal(view.canCancel, false);
  assert.equal(view.canCloseLost, false);
  assert.equal(view.receipts.find((x: any) => x.id === r.id)?.amount, "4000.00");
  assert.equal(view.refunds.length, 0);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
});
test("partner acceptance after quote-ledger confirmation cannot rewrite financial milestones", async () => {
  const f = await fixture({ ack: false });
  await f.verify(await f.receive());
  await recordCustomerDecision({ quoteId: f.q.id, decision: "accepted", actorId: f.customer.id, expectedProposalVersion: 1 });
  await f.command({ action: "confirm_booking", reason: "Acknowledged and paid" });
  const before = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const [profile] = await db.insert(moverProfiles).values({ userId: f.operator.id, companyName: "Synthetic callback partner", partnerStatus: "active", onboardingComplete: true }).returning();
  await db.insert(companies).values({ id: profile.id, moverProfileId: profile.id, name: profile.companyName,
    classification: "partner", ownerUserId: profile.userId });
  await db.insert(partnerParticipation).values({ moverProfileId: profile.id, enabled: true, directAllocation: true, bidding: false, reviewedBy: f.admin.id });
  const [assignment] = await db.insert(dispatchAssignments).values({ quoteId: f.q.id, moverProfileId: profile.id,
    status: "proposed", startsAt: f.start, endsAt: new Date(f.start.getTime() + 3600_000) }).returning();
  await respondToAssignment({ assignmentId: assignment.id, moverProfileId: profile.id, response: "accepted", actorId: f.operator.id });
  const after = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(after.commercialStage, "confirmed");
  assert.equal(after.commercialConfirmedAt?.toISOString(), before.commercialConfirmedAt?.toISOString());
  assert.equal(after.finalPrice, before.finalPrice);
});
test("zero-fee receipts need no invented fee evidence; positive fees still require it", async () => {
  const f = await fixture();
  const r: any = await f.receive({ transactionFee: "0.00", feeEvidence: "" });
  assert.equal(r.transactionFee, "0.00");
  assert.equal(r.feeEvidence, "");
  await f.verify(r);
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).verified, "10000.00");
  const other = await fixture();
  await assert.rejects(other.receive({ transactionFee: "1.00", feeEvidence: "" }), /Positive transaction fees require evidence/);
  assert.equal((await getQuoteFinance(other.q.id, other.admin.id)).receipts.length, 0);
});
test("a shortened successful-send window is the client deadline and blocks acceptance before disclosed expiry", async () => {
  // Delivery timing can leave the frozen/disclosed deadline later than the
  // effective eligibility window. Do not wait for the expiry worker.
  const f = await fixture({ expired: true, ack: false, disclosedExtraHours: 48 });
  assert.ok(f.offer.deadline! > new Date());
  assert.ok(f.deadline < new Date());
  await assert.rejects(recordCustomerDecision({ quoteId: f.q.id, decision: "accepted", actorId: f.customer.id,
    expectedProposalVersion: 1 }), /window.*expired/);
  const express = (await import("express")).default;
  const { registerFinalOfferRouter } = await import("../finalOfferRouter");
  const app = express();
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", registerFinalOfferRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/client/quotes/${f.q.id}/final-offer`,
      { headers: { "x-fixture-user": f.customer.id } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.offer.deadline, f.deadline.toISOString());
    assert.equal(body.offer.expired, true);
    assert.equal(body.offer.payable, false);
    const decisions = await db.select().from(quoteCustomerDecisions).where(and(eq(quoteCustomerDecisions.quoteId, f.q.id), eq(quoteCustomerDecisions.decision, "accepted")));
    assert.equal(decisions.length, 0, "expired acknowledgment is not persisted");
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("concurrent refunds reserve the same policy balance and cannot replay external execution across records", async () => {
  const f = await fixture(); await f.verify(await f.receive());
  const c: any = await f.command({ action: "cancel", reasonCode: "customer_requested", reason: "Synthetic cancellation",
    initiator: "customer", evidenceReference: "Synthetic customer request" });
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).remainingRefundable, null, "a requested cancellation is not approved refund authority");
  await f.command({ action: "approve_cancel", cancellationId: c.id, reason: "Synthetic approval" });
  const results = await Promise.allSettled(["concurrent-refund-one", "concurrent-refund-two"].map(key =>
    f.command({ action: "refund", key, cancellationId: c.id, amount: "6000.00" })));
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).remainingRefundable, "3700.00");
  const r = (results.find(result => result.status === "fulfilled") as PromiseFulfilledResult<any>).value;
  const second: any = await f.command({ action: "refund", key: "concurrent-refund-rest", cancellationId: c.id, amount: "3700.00" });
  const outcome = { action: "refund_status", status: "processing", reference: "distinct-bank-refund-operation",
    evidenceReference: "Synthetic bank evidence", reason: "External operation observed" };
  await f.command({ ...outcome, refundId: r.id });
  await assert.rejects(f.command({ ...outcome, refundId: second.id }), /already belongs/);
  const foreign = await fixture();
  await assert.rejects(foreign.command({ ...outcome, refundId: r.id }), /not found/);
});

test("paid handoff freezes the actual agreed offer, scope, quantities and ready customer files", async () => {
  const inventory = [{ itemName: "Frozen cabinet", quantity: 2, notes: "Fragile" }];
  const details = { originAccess: "Floor 3", destinationAccess: "Lift", agreedHours: "09:00", specialRequirements: "Crane" };
  const ancillaryBreakdown = { lines: [{ id: "packing", nameEs: "Empaque", itemLines: [{ nameEs: "Caja", quantity: 7 }] }] };
  const f = await fixture({ snapshot: { inventory, details, ancillaryBreakdown,
    quote: { fromAddress: "Frozen origin", toAddress: "Frozen destination", storageSizeLabel: "12 m²", storageBranchName: "Frozen branch" } } });
  const [file] = await db.insert(quoteIntakeAttachments).values({ quoteId: f.q.id, fileName: "access.pdf", mimeType: "application/pdf", fileSize: 100, fileData: "private" }).returning();
  await db.insert(quoteIntakeAttachments).values({ quoteId: f.q.id, fileName: "blocked.pdf", mimeType: "application/pdf", fileSize: 100, status: "blocked" });
  await f.verify(await f.receive());
  const handoff = await getPaidHandoff(f.q.id);
  const service = (await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, f.q.id) }))!;
  const snapshot = service.snapshot as any;
  assert.deepEqual(snapshot.inventory, inventory);
  assert.deepEqual(snapshot.details, details);
  assert.deepEqual(snapshot.ancillaryBreakdown, ancillaryBreakdown);
  assert.equal(snapshot.addresses.from, "Frozen origin");
  assert.equal(snapshot.storage.storageSizeLabel, "12 m²");
  assert.equal(snapshot.commercialTerms.offerRevisionId, f.offer.id);
  assert.equal(snapshot.commercialTerms.offerVersion, 1);
  assert.deepEqual(snapshot.attachments, [], "A file uploaded after the offer was frozen is not part of accepted scope");
  assert.equal(snapshot.source.attachments, "unknown_in_accepted_offer");
  assert.ok(file.id);
  assert.equal(handoff.service?.id, service.id);
  const text = confirmationMessage(handoff.confirmation!.payload, handoff.confirmation!.reservation as any).html;
  assert.match(text, /Frozen origin/); assert.match(text, /America\/Mexico_City/); assert.match(text, /Caja: 7/);
  await assert.rejects(db.update(operationalServices).set({ snapshot: { ...snapshot, commercialTerms: {} } })
    .where(eq(operationalServices.id, service.id)), (e: any) => /immutable/.test(e.cause?.message || e.message));
  await assert.rejects(db.update(serviceConfirmations).set({ status: "pending" })
    .where(eq(serviceConfirmations.quoteId, f.q.id)), (e: any) => /not replay/.test(e.cause?.message || e.message));
});

test("handoff rollback commits neither confirmation intent nor service or commercial milestone", async () => {
  const f = await fixture();
  const r: any = await f.receive();
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + f.q.id}, 0))`);
    await setAuditActor(tx, f.admin.id, "synthetic verified bank settlement");
    await tx.update(quotePaymentReceipts).set({ status: "verified", verifiedBy: f.admin.id, verifiedAt: new Date() }).where(eq(quotePaymentReceipts.id, r.id));
    const q = (await tx.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    await confirmQuoteFromLedger(tx, q, f.admin.id);
    assert.ok(await tx.query.serviceConfirmations.findFirst({ where: eq(serviceConfirmations.quoteId, q.id) }));
    throw new Error("synthetic commit failure");
  }), /synthetic commit failure/);
  assert.equal((await getPaidHandoff(f.q.id)).service, null);
  assert.equal((await getPaidHandoff(f.q.id)).confirmation, null);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
  await f.verify(r);
  assert.ok((await getPaidHandoff(f.q.id)).service);
});

async function heldFleet(f: Awaited<ReturnType<typeof fixture>>, mode: string) {
  const [partner] = await db.insert(moverProfiles).values({ userId: f.admin.id, companyName: "Handoff fixture partner" }).returning();
  const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: partner.id, name: "Handoff vehicle" }).returning();
  const [crew] = await db.insert(partnerCrews).values({ moverProfileId: partner.id, name: "Handoff person", identityKind: "individual" }).returning();
  const startsAt = mode === "expired" ? new Date(Date.now() - 3 * 3600_000) : new Date(f.start.getTime() - 30 * 60_000);
  const endsAt = mode === "expired" ? new Date(Date.now() - 3600_000) : new Date(f.start.getTime() + 3 * 3600_000);
  const [assignment] = await db.insert(dispatchAssignments).values({ quoteId: f.q.id, moverProfileId: partner.id,
    proposedBy: f.admin.id, startsAt, endsAt, status: mode === "proposed" ? "proposed" : "accepted", crewCountRequired: 1 }).returning();
  await db.insert(assignmentVehicles).values({ assignmentId: assignment.id, vehicleId: vehicle.id });
  await db.insert(assignmentCrews).values({ assignmentId: assignment.id, crewId: crew.id });
  if (mode !== "missing_hold") await db.insert(assignmentReservations).values({ assignmentId: assignment.id, vehicleId: vehicle.id, startsAt, endsAt,
    status: mode === "released" ? "released" : "tentative", releasedAt: mode === "released" ? new Date() : null });
  if (mode !== "missing_crew") await db.insert(crewAssignmentReservations).values({ assignmentId: assignment.id, crewId: crew.id, startsAt, endsAt, status: "tentative" });
  await db.insert(vehicleAvailabilityWindows).values({ vehicleId: vehicle.id, startsAt, endsAt, isAvailable: true });
  await db.insert(crewAvailabilityWindows).values({ crewId: crew.id, startsAt, endsAt, isAvailable: true });
  if (mode === "conflict") {
    const [other] = await db.insert(dispatchAssignments).values({ quoteId: f.q.id, moverProfileId: partner.id, proposedBy: f.admin.id, startsAt, endsAt, status: "cancelled" }).returning();
    // Conflicting hold is deliberately inconsistent historical evidence. It
    // must be surfaced, not repaired/fabricated by a payment callback.
    await db.insert(assignmentReservations).values({ assignmentId: other.id, vehicleId: vehicle.id, startsAt, endsAt, status: "confirmed" });
  }
  return { assignment, vehicle, crew };
}
for (const mode of ["valid", "released", "conflict", "capacity", "proposed", "expired", "missing_hold", "missing_crew"]) {
  test(`paid handoff retains ${mode} legacy fleet without inventing function approval or losing payment`, async () => {
    const f = await fixture({ weight: mode === "capacity" ? 1000 : undefined });
    const fleet = await heldFleet(f, mode);
    await f.verify(await f.receive());
    const handoff = await getPaidHandoff(f.q.id);
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "confirmed");
    assert.equal((handoff.confirmation?.reservation as any).status, "pending_operations");
    const holds = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, fleet.assignment.id));
    const crews = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, fleet.assignment.id));
    assert.equal(holds.length, mode === "missing_hold" ? 0 : 1);
    if (holds[0]) assert.equal(holds[0].status, mode === "released" ? "released" : "tentative");
    if (crews[0]) assert.equal(crews[0].status, "tentative", "legacy identities are never approved or promoted implicitly");
    assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).verified, "10000.00");
  });
}

const syntheticRelease = { ready: true, generation: 7, cutoff: "2020-01-01T00:00:00.000Z", environment: "synthetic" };
async function pendingConfirmationFixture(legacy = false) {
  const f = await fixture();
  const receipt: any = await f.receive();
  // Fixture construction uses the same ledger and handoff services, with an
  // injected approved release instead of workspace credentials/network calls.
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + f.q.id}, 0))`);
    await setAuditActor(tx, f.admin.id, "synthetic verified settlement");
    await tx.update(quotePaymentReceipts).set({ status: "verified", verifiedBy: f.admin.id, verifiedAt: new Date() }).where(eq(quotePaymentReceipts.id, receipt.id));
    const q = (await tx.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    const confirmed = await applyCommercialStage(tx, q, "confirmed", f.admin.id, "synthetic paid fixture");
    const service = await ensureAcceptedServiceTx(tx, confirmed, f.admin.id);
    if (legacy) {
      await tx.insert(serviceConfirmations).values({ quoteId: q.id, serviceId: service.id,
        status: "pending", payload: { language: "en", subject: "Historical English", text: "Frozen body", release: syntheticRelease },
        reservation: { status: "pending_operations", issues: ["missing_assignment"] } });
    } else {
      await queueServiceConfirmation(tx, q, service, f.offer, { status: "pending_operations", issues: ["missing_assignment"] }, syntheticRelease);
    }
  });
  return f;
}
test("historical paid confirmations enter review without rewriting or dispatching their frozen payload", async () => {
  const f = await pendingConfirmationFixture(true);
  const before = (await getPaidHandoff(f.q.id)).confirmation;
  execFileSync(process.execPath, ["--import", "tsx", "--import", "./scripts/test-preload.mjs", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    const { pool } = await import("./server/db.ts");
    process.env.MIGRATION_MODE = "false";
    const { dispatchServiceConfirmation } = await import("./server/services/paidServiceConfirmation.ts");
    try {
      let calls = 0;
      const result = await dispatchServiceConfirmation(${JSON.stringify(f.q.id)},
        async () => { calls++; throw new Error("Must not send historical English"); },
        async () => (${JSON.stringify(syntheticRelease)}));
      assert.equal(calls, 0);
    } finally { await pool.end(); }
  `], { env: process.env, stdio: "pipe" });
  const after = (await getPaidHandoff(f.q.id)).confirmation;
  assert.equal(after?.status, "review");
  assert.deepEqual(after?.payload, before?.payload);
  assert.equal(after?.attempts, 0);
});
test("existing-platform worker sends new pending confirmations only after release; migration and pause remain inert", async () => {
  const f = await pendingConfirmationFixture();
  // Parent suite is deliberately in migration mode. Even a synthetic ready
  // release cannot make its worker send or mutate a pending intent.
  await processServiceConfirmations(async () => { throw new Error("migration must never send"); }, async () => syntheticRelease);
  assert.equal((await getPaidHandoff(f.q.id)).confirmation?.status, "pending");
  // A separate runtime is required because migrationMode is fixed at import.
  // It inherits only this suite's disposable database; provider is synthetic.
  execFileSync(process.execPath, ["--import", "tsx", "--import", "./scripts/test-preload.mjs", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    // First verify the disposable DB manifest/marker under the runner's
    // required migration-safe boot. Only then model the worker's runtime mode.
    const { pool } = await import("./server/db.ts");
    process.env.MIGRATION_MODE = "false";
    const { processServiceConfirmations, getPaidHandoff } = await import("./server/services/paidServiceConfirmation.ts");
    let calls = 0;
    const quoteId = ${JSON.stringify(f.q.id)};
    const release = ${JSON.stringify(syntheticRelease)};
    const send = async (_to, _subject, _html, _intent, id) => {
      assert.equal(id, quoteId); calls++;
      return { id: "synthetic-existing-platform-message", state: "accepted" };
    };
    try {
      assert.equal(process.env.MIGRATION_MODE, "false");
      assert.equal(process.env.FRESH_LAUNCH_MODE, "false");
      await processServiceConfirmations(send, async () => ({ ready: false }));
      assert.equal(calls, 0);
      assert.equal((await getPaidHandoff(quoteId)).confirmation.status, "pending");
      await processServiceConfirmations(send, async () => release);
      assert.equal(calls, 1);
      assert.equal((await getPaidHandoff(quoteId)).confirmation.status, "provider_accepted");
      await processServiceConfirmations(send, async () => release);
      assert.equal(calls, 1);
    } finally { await pool.end(); }
  `], { env: { ...process.env, FRESH_LAUNCH_MODE: "false" }, timeout: 30_000, stdio: "pipe" });
  assert.equal((await getPaidHandoff(f.q.id)).confirmation?.status, "provider_accepted");
});

test("committed customer confirmation claims serialize, reuse service and send one stable intent", async () => {
  const f = await pendingConfirmationFixture();
  let calls = 0;
  const send = async (_to: string, _subject: string, html: string, intent: string) => {
    calls++; assert.match(intent, /^service-confirmation:/); assert.match(html, /no garantiza vehículo/);
    return { id: "synthetic-message", state: "accepted" };
  };
  await Promise.all([dispatchServiceConfirmation(f.q.id, send, async () => syntheticRelease),
    dispatchServiceConfirmation(f.q.id, send, async () => syntheticRelease)]);
  assert.equal(calls, 1);
  assert.equal((await getPaidHandoff(f.q.id)).confirmation?.status, "provider_accepted");
  await dispatchServiceConfirmation(f.q.id, send, async () => syntheticRelease);
  assert.equal(calls, 1);
});
test("explicit rejection can retry exact identity; ambiguous outcomes and suppressed history cannot replay", async () => {
  const f = await pendingConfirmationFixture();
  let calls = 0;
  await dispatchServiceConfirmation(f.q.id, async () => { calls++; throw new DefinitiveRejection(); }, async () => syntheticRelease);
  assert.equal((await getPaidHandoff(f.q.id)).confirmation?.status, "failed");
  // Persisted retry reuses payload/identity, then an unknown acceptance parks review.
  await retryServiceConfirmation(f.q.id, async () => { calls++; throw new Error("network timeout"); }, async () => syntheticRelease);
  const result = await getPaidHandoff(f.q.id);
  assert.equal(result.confirmation?.status, "review");
  await assert.rejects(retryServiceConfirmation(f.q.id), /Only an explicitly failed/);
  await dispatchServiceConfirmation(f.q.id, async () => { calls++; return { id: "bad", state: "accepted" }; }, async () => syntheticRelease);
  assert.equal(calls, 2);
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id))).length, 1);
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).verified, "10000.00");
  const held = await fixture(); await held.verify(await held.receive());
  await dispatchServiceConfirmation(held.q.id, async () => { throw new Error("must never send historical suppressed"); }, async () => syntheticRelease);
  assert.equal((await getPaidHandoff(held.q.id)).confirmation?.status, "suppressed");
});
test("a new mailbox generation or paused release cannot authorize queued historical confirmation", async () => {
  for (const release of [{ ...syntheticRelease, generation: 8 }, { ...syntheticRelease, ready: false }]) {
    const f = await pendingConfirmationFixture();
    let calls = 0;
    await dispatchServiceConfirmation(f.q.id, async () => { calls++; return { id: "bad", state: "accepted" }; }, async () => release);
    assert.equal(calls, 0);
    assert.equal((await getPaidHandoff(f.q.id)).confirmation?.status, "suppressed");
    await assert.rejects(retryServiceConfirmation(f.q.id), /Only an explicitly failed/);
  }
});

test("accepted message with failed local persistence parks review and retains payment and service", async () => {
  const f = await pendingConfirmationFixture();
  await db.execute(sql`CREATE OR REPLACE FUNCTION synthetic_confirmation_write_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.status = 'provider_accepted' THEN RAISE EXCEPTION 'synthetic post-provider write failure'; END IF; RETURN NEW; END $$`);
  await db.execute(sql`CREATE TRIGGER synthetic_confirmation_write_failure BEFORE UPDATE ON service_confirmations
    FOR EACH ROW EXECUTE FUNCTION synthetic_confirmation_write_failure()`);
  let calls = 0;
  try {
    await dispatchServiceConfirmation(f.q.id, async () => { calls++; return { id: "provider-accepted-message", state: "accepted" }; }, async () => syntheticRelease);
    assert.equal((await getPaidHandoff(f.q.id)).confirmation?.status, "review");
    await assert.rejects(retryServiceConfirmation(f.q.id), /Only an explicitly failed/);
    assert.equal(calls, 1);
    assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).verified, "10000.00");
    assert.ok((await getPaidHandoff(f.q.id)).service);
  } finally {
    await db.execute(sql`DROP TRIGGER synthetic_confirmation_write_failure ON service_confirmations`);
    await db.execute(sql`DROP FUNCTION synthetic_confirmation_write_failure()`);
  }
});
test("interrupted claims need review and cancellation before dispatch suppresses rather than sends", async () => {
  const f = await pendingConfirmationFixture();
  await db.update(serviceConfirmations).set({ status: "sending", updatedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(serviceConfirmations.quoteId, f.q.id));
  await recoverInterruptedServiceConfirmationClaims();
  assert.equal((await getPaidHandoff(f.q.id)).confirmation?.status, "review");
  await assert.rejects(retryServiceConfirmation(f.q.id), /Only an explicitly failed/);
  const cancelled = await pendingConfirmationFixture();
  await cancelled.command({ action: "cancel", reasonCode: "customer_requested", reason: "Synthetic cancellation", initiator: "customer", evidenceReference: "customer-request" });
  let calls = 0;
  await dispatchServiceConfirmation(cancelled.q.id, async () => { calls++; return { id: "must-not-send", state: "accepted" }; }, async () => syntheticRelease);
  assert.equal(calls, 0);
  assert.equal((await getPaidHandoff(cancelled.q.id)).confirmation?.status, "suppressed");
});
test("go-live retirement marks pre-switch queued outbound work retired; it never sends, duplicates stay protected and reruns change nothing", async () => {
  const { retirePreSwitchOutbound, RETIREMENT_REASON } = await import("./outboundRetirement");
  const { retryCrmOutboxEntry } = await import("./salesforceService");
  const { storage } = await import("../storage");
  const { initializePreQuoteNotifications } = await import("./preQuoteNotificationSchema");
  const { processPreQuoteNotifications } = await import("./preQuoteNotifications");
  await initializePreQuoteNotifications();
  const pending = await pendingConfirmationFixture();
  const failed = await pendingConfirmationFixture();
  await dispatchServiceConfirmation(failed.q.id, async () => { throw new DefinitiveRejection(); }, async () => syntheticRelease);
  const accepted = await pendingConfirmationFixture();
  await dispatchServiceConfirmation(accepted.q.id, async () => ({ id: "accepted-before-switch", state: "accepted" }), async () => syntheticRelease);
  const crm = async (status: string) => (await pool.query(`INSERT INTO crm_outbox(partner,quote_id,payload,status)
    VALUES('u-storage',$1,'{}'::jsonb,$2) RETURNING id`, [pending.q.id, status])).rows[0].id as string;
  const crmPending = await crm("pending"), crmDryRun = await crm("dry_run"), crmSent = await crm("sent");
  // A quote whose only CRM entry is unsent: retirement must make it terminal.
  await pool.query(`INSERT INTO crm_outbox(partner,quote_id,payload,status) VALUES('u-storage',$1,'{}'::jsonb,'pending')`, [failed.q.id]);
  const notice = async (quoteId: string, state: string) => pool.query(`INSERT INTO pre_quote_notifications(id,quote_id,channel,state,payload,expires_at)
    VALUES($1,$2,'email',$3,'{}'::jsonb,now()+interval '1 day')`, [`retire-${state}-${quoteId}`, quoteId, state]);
  await notice(pending.q.id, "pending"); await notice(failed.q.id, "review");

  // Everything above was created before this synthetic switch moment.
  const switchAt = new Date(Date.now() + 60_000);
  const first = await retirePreSwitchOutbound({ switchAt });
  assert.ok(first.service_confirmations >= 2 && first.crm_outbox >= 2 && first.pre_quote_notifications >= 1);
  const confirmation = async (quoteId: string) => (await pool.query("SELECT status,safe_error FROM service_confirmations WHERE quote_id=$1", [quoteId])).rows[0];
  assert.equal((await confirmation(pending.q.id)).status, "retired");
  assert.equal((await confirmation(failed.q.id)).safe_error, `${RETIREMENT_REASON} (was failed)`);
  assert.equal((await confirmation(accepted.q.id)).status, "provider_accepted");
  const crmRow = async (id: string) => (await pool.query("SELECT status,last_error FROM crm_outbox WHERE id=$1", [id])).rows[0];
  assert.deepEqual(await crmRow(crmPending), { status: "retired", last_error: `${RETIREMENT_REASON} (was pending)` });
  assert.equal((await crmRow(crmDryRun)).status, "retired");
  assert.equal((await crmRow(crmSent)).status, "sent");
  const noticeState = async (quoteId: string) => (await pool.query("SELECT state FROM pre_quote_notifications WHERE quote_id=$1", [quoteId])).rows[0].state;
  assert.equal(await noticeState(pending.q.id), "retired");
  assert.equal(await noticeState(failed.q.id), "review", "uncertain sends stay in review");
  const noticeAudit = (await pool.query(`SELECT action, actor_role, details FROM activity_logs
    WHERE entity_type='pre_quote_notification' AND entity_id=$1`, [`retire-pending-${pending.q.id}`])).rows;
  assert.equal(noticeAudit.length, 1, "the retirement reason is recorded once");
  assert.equal(noticeAudit[0].action, "outbound.retired");
  assert.equal(noticeAudit[0].details.reason, RETIREMENT_REASON);
  assert.equal(noticeAudit[0].details.previousState, "pending");
  assert.deepEqual((await pool.query("SELECT payload FROM pre_quote_notifications WHERE quote_id=$1", [pending.q.id])).rows[0].payload, {},
    "the frozen message snapshot is unchanged");

  const prior = process.env.MIGRATION_MODE;
  process.env.MIGRATION_MODE = "false";
  try {
    const neverSend = async () => { throw new Error("retired work must never send"); };
    await processServiceConfirmations(neverSend, async () => syntheticRelease);
    await dispatchServiceConfirmation(pending.q.id, neverSend, async () => syntheticRelease);
    await assert.rejects(retryServiceConfirmation(failed.q.id), /Only an explicitly failed/);
    assert.equal((await confirmation(pending.q.id)).status, "retired");
    assert.deepEqual(await retryCrmOutboxEntry(crmPending), { retired: true });
    assert.deepEqual(await retryCrmOutboxEntry(crmSent), { alreadySent: true });
    assert.ok(!(await storage.getDeliverableCrmOutboxEntries(100, true)).some(row => [crmPending, crmDryRun].includes(row.id)));
    const output = await processPreQuoteNotifications(neverSend, async () => ({ state: "ready" as const, reason: "synthetic" }));
    assert.equal(output.processed, 0);
    // Duplicate protection survives the switch: an accepted confirmation is not resent.
    await dispatchServiceConfirmation(accepted.q.id, neverSend, async () => syntheticRelease);
    // Later edits or storage acceptance of a retired historical lead never re-create deliverable CRM work.
    const { enqueueCrmLead } = await import("./salesforceService");
    for (const quoteId of [failed.q.id, pending.q.id]) {
      const crmRowsBefore = (await pool.query("SELECT id,status FROM crm_outbox WHERE quote_id=$1 ORDER BY id", [quoteId])).rows;
      assert.ok(crmRowsBefore.some(row => row.status === "retired"));
      const historicalLead = { ...(await storage.getQuote(quoteId))!, partner: "u-storage" };
      await enqueueCrmLead(historicalLead as any, "lead.updated");
      await enqueueCrmLead(historicalLead as any, "storage.accepted");
      assert.deepEqual((await pool.query("SELECT id,status FROM crm_outbox WHERE quote_id=$1 ORDER BY id", [quoteId])).rows, crmRowsBefore,
        "no new deliverable CRM entry for a retired historical lead");
    }
  } finally { process.env.MIGRATION_MODE = prior; }

  assert.deepEqual(await retirePreSwitchOutbound({ switchAt }), { crm_outbox: 0, pre_quote_notifications: 0, service_confirmations: 0 });
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM activity_logs WHERE entity_type='pre_quote_notification'
    AND entity_id=$1`, [`retire-pending-${pending.q.id}`])).rows[0].n, 1, "reruns add no duplicate audit entries");
  const after = await pendingConfirmationFixture();
  await retirePreSwitchOutbound({ switchAt: new Date(Date.now() - 24 * 60 * 60_000) });
  assert.equal((await confirmation(after.q.id)).status, "pending", "work created after the switch is untouched");
});


test("manual verification records funds only; explicit confirmation is guarded and idempotent", async () => {
  const f = await fixture();
  const r = await f.receive();
  await f.verifyOnly(r);
  let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.commercialStage, "sent", "verification must not advance the stage");
  assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).confirmation.eligible, true);
  await assert.rejects(f.command({ action: "confirm_booking", reason: "x" }, f.operator.id), /authority/);
  const results = await Promise.all([1, 2, 3].map(() => f.command({ action: "confirm_booking", reason: "Explicit confirmation" })));
  assert.ok(results.some((x: any) => x.confirmed));
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.commercialStage, "confirmed");
  const services = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id));
  assert.equal(services.length, 1, "exactly one operational handoff");
  assert.equal((await f.command({ action: "confirm_booking", reason: "Again" }) as any).alreadyConfirmed, true);
});
test("confirmation is refused for partial payment", async () => {
  const f = await fixture();
  await f.verifyOnly(await f.receive({ amount: "4000.00" }));
  await assert.rejects(f.command({ action: "confirm_booking", reason: "Too early" }), /Verified payment|100%/);
});

async function paidFixture() {
  const f = await fixture();
  await f.verify(await f.receive());
  const adj = async (body: any, actor = f.admin.id) => {
    if (body.action === "prepare" && body.expectedAdjustmentVersion === undefined) {
      const row = await db.query.quotePriceAdjustments.findFirst({ where: eq(quotePriceAdjustments.id, body.adjustmentId) });
      body = { ...body, expectedAdjustmentVersion: row!.version };
    }
    return adjustmentCommand(f.q.id, body, actor);
  };
  const rv = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!.quoteReviewVersion;
  const draft = async (revisedTotal: string, key = `adj-${Math.random()}-key`) =>
    adj({ action: "draft", key, reason: "Customer asked for a change", changes: "Scope changed", revisedTotal,
      terms: { scope: "Updated packing", inventory: "2 chairs", allocation: "Original; Operations review pending",
        requestedDate: null, hours: "Pending independent confirmation", storage: "None",
        subtotal: revisedTotal, taxes: "0.00", fees: "0.00", calculationEvidence: "Reviewed manual recalculation sheet", operationsEvidence: "Original retained; proposed changes not operationally promised" },
      expectedReviewVersion: await rv() }) as any;
  return { ...f, adj, rv, draft };
}
test("paid amendment previews: increase, decrease, none, with exact math and no original rewrite", async () => {
  const f = await paidFixture();
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!.commercialStage, "confirmed");
  const up = await f.draft("12000.00");
  assert.equal(up.kind, "increase"); assert.equal(up.preview.amountToCollect, "2000.00"); assert.equal(up.preview.difference, "2000.00");
  await assert.rejects(f.draft("9000.00"), /already pending/);
  await f.adj({ action: "decline", adjustmentId: up.id, reason: "Customer changed mind" });
  const down = await f.draft("8000.00");
  assert.equal(down.kind, "decrease"); assert.equal(down.preview.amountToReturn, "2000.00"); assert.equal(down.preview.difference, "-2000.00");
  await f.adj({ action: "decline", adjustmentId: down.id, reason: "No change" });
  const none = await f.draft("10000.00");
  assert.equal(none.kind, "none");
  const offer = (await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, f.offer.id) }))!;
  assert.equal(offer.amount, "10000.00", "original frozen price untouched");
  await assert.rejects(f.adj({ action: "draft", key: "adj-stale-version", reason: "x", changes: "y", revisedTotal: "11000.00", expectedReviewVersion: 99 }), /already pending|review changed/);
});
test("increase settles through the additional-charge ledger once, then a second adjustment accounts for it", async () => {
  const f = await paidFixture();
  const a = await f.draft("12000.00");
  await assert.rejects(f.adj({ action: "record_sent", adjustmentId: a.id, channel: "email", evidenceReference: "e" }), /Prepare/);
  await f.adj({ action: "prepare", adjustmentId: a.id, expectedReviewVersion: await f.rv() });
  await f.adj({ action: "record_sent", adjustmentId: a.id, channel: "email", evidenceReference: "outbox-1" });
  await assert.rejects(f.adj({ action: "settle", adjustmentId: a.id }), /not fully verified|does not reconcile/);
  const key = "charge-key-12345";
  const body = { action: "request_charge", adjustmentId: a.id, key, paymentInstructions: "Transfer to account", expiresAt: new Date(Date.now() + 86400_000).toISOString() };
  const charge: any = await f.adj(body);
  const again: any = await f.adj(body);
  assert.equal(charge.id, again.id);
  assert.equal(charge.amount, "2000.00");
  const receipt: any = await additionalChargeCommand(f.q.id, { action: "receipt", key: "extra-receipt-1", chargeId: charge.id, amount: "2000.00", currency: "MXN",
    reference: `extra-${Math.random()}`, evidenceReference: "bank", effectiveAt: new Date().toISOString() }, f.admin.id);
  await additionalChargeCommand(f.q.id, { action: "verify", chargeId: charge.id, receiptId: receipt.id, reason: "Bank checked", evidenceReference: "bank" }, f.admin.id);
  await f.adj({ action: "settle", adjustmentId: a.id });
  assert.equal(((await getQuoteAdjustments(f.q.id)).items[0] as any).status, "settled");
  // Second adjustment: 12,000 now agreed and paid; 11,000 returns 1,000 and does not re-collect the first 2,000.
  const second = await f.draft("11000.00");
  assert.equal(second.preview.originalDifference, "1000.00");
  assert.equal(second.preview.difference, "-1000.00"); assert.equal(second.preview.amountToReturn, "1000.00");
  assert.equal(second.preview.netPaid, "12000.00");
});
test("decrease refund requires super-admin approval, evidence and honors failure/retry", async () => {
  const f = await paidFixture();
  const a = await f.draft("8000.00");
  await f.adj({ action: "prepare", adjustmentId: a.id, expectedReviewVersion: await f.rv() });
  await f.adj({ action: "record_sent", adjustmentId: a.id, channel: "phone", evidenceReference: "call-1" });
  const r1: any = await f.adj({ action: "propose_refund", adjustmentId: a.id, key: "refund-prop-0001" });
  assert.equal(r1.status, "pending_approval"); assert.equal(r1.amount, "2000.00");
  await assert.rejects(f.adj({ action: "propose_refund", adjustmentId: a.id, key: "refund-prop-0002" }), /exceeds/);
  await assert.rejects(f.adj({ action: "approve_refund", refundId: r1.id, reason: "ok" }, f.operator.id), /authority|approval/i);
  await assert.rejects(f.adj({ action: "refund_status", refundId: r1.id, status: "processing", reference: "r", evidenceReference: "e", reason: "x" }), /cannot move/);
  assert.equal(((await f.adj({ action: "approve_refund", refundId: r1.id, reason: "Verified difference" })) as any).status, "approved_pending_execution");
  await f.adj({ action: "refund_status", refundId: r1.id, status: "processing", reference: "bank-ref-1", evidenceReference: "bank-1", reason: "Sent" });
  await f.adj({ action: "refund_status", refundId: r1.id, status: "failed", reference: "bank-ref-1", evidenceReference: "bank-1", reason: "Bank rejected" });
  await assert.rejects(f.adj({ action: "settle", adjustmentId: a.id }), /not succeeded|does not reconcile/);
  const r2: any = await f.adj({ action: "propose_refund", adjustmentId: a.id, key: "refund-prop-0003" });
  await f.adj({ action: "approve_refund", refundId: r2.id, reason: "Retry" });
  await f.adj({ action: "refund_status", refundId: r2.id, status: "processing", reference: "bank-ref-2", evidenceReference: "bank-2", reason: "Sent" });
  await f.adj({ action: "refund_status", refundId: r2.id, status: "succeeded", reference: "bank-ref-2", evidenceReference: "bank-2", reason: "Settled" });
  await f.adj({ action: "settle", adjustmentId: a.id });
  const view = await getQuoteFinance(f.q.id, f.admin.id);
  assert.equal(view.adjustments.pending, null);
  const next = await f.draft("7000.00");
  assert.equal(next.preview.netPaid, "8000.00"); assert.equal(next.preview.executedRefunds, "2000.00"); assert.equal(next.preview.amountToReturn, "1000.00");
});
test("amendment is blocked for unpaid quotes and denied refunds leave the agreement intact", async () => {
  const f = await fixture();
  await assert.rejects(adjustmentCommand(f.q.id, { action: "draft", key: "adj-unpaid-key1", reason: "r", changes: "c", revisedTotal: "9000.00", expectedReviewVersion: 0 }, f.admin.id), /confirmed paid booking/);
  const p = await paidFixture();
  const a = await p.draft("9000.00");
  await p.adj({ action: "prepare", adjustmentId: a.id, expectedReviewVersion: await p.rv() });
  await p.adj({ action: "record_sent", adjustmentId: a.id, channel: "email", evidenceReference: "mail" });
  const r: any = await p.adj({ action: "propose_refund", adjustmentId: a.id, key: "refund-deny-0001" });
  await p.adj({ action: "deny_refund", refundId: r.id, reason: "Not approved" });
  await p.adj({ action: "decline", adjustmentId: a.id, reason: "Declined" });
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, p.q.id) }))!;
  assert.equal(q.commercialStage, "confirmed");
});

test("paid draft edits are revision-bound and preparation freezes exact terms with a reconciled breakdown", async () => {
  const f = await paidFixture(), a = await f.draft("12000.00");
  const terms = { ...a.terms, scope: "Revised packing and warehouse", subtotal: "13000.00" };
  await assert.rejects(f.adj({ action: "revise", adjustmentId: a.id, reason: "New instructions", changes: "Warehouse changed",
    revisedTotal: "13000.00", terms, expectedReviewVersion: await f.rv(), expectedAdjustmentVersion: 9 }), /amendment changed/);
  const v2: any = await f.adj({ action: "revise", adjustmentId: a.id, reason: "New instructions", changes: "Warehouse changed",
    revisedTotal: "13000.00", terms, expectedReviewVersion: await f.rv(), expectedAdjustmentVersion: 1 });
  assert.equal(v2.version, 2);
  await assert.rejects(f.adj({ action: "prepare", adjustmentId: a.id, expectedReviewVersion: await f.rv(), expectedAdjustmentVersion: 1 }), /amendment changed/);
  const prepared: any = await f.adj({ action: "prepare", adjustmentId: a.id, expectedReviewVersion: await f.rv(), expectedAdjustmentVersion: 2 });
  const preview: any = await f.adj({ action: "preview", adjustmentId: a.id });
  assert.equal(preview.html, prepared.preparedDocument.html);
  assert.match(preview.html, /Warehouse changed/); assert.match(preview.html, /13000.00/);
  assert.equal((await customerQuoteAdjustments(f.q.id)).items.length, 0, "draft/prepared prices are not customer-visible");
  await assert.rejects(f.adj({ action: "revise", adjustmentId: a.id, reason: "rewrite", changes: "rewrite",
    revisedTotal: "14000", terms, expectedReviewVersion: await f.rv(), expectedAdjustmentVersion: 2 }), /Only a draft/);
  await assert.rejects(db.update(quotePriceAdjustments).set({ revisedTotal: "999" }).where(eq(quotePriceAdjustments.id, a.id)), /Failed query/);
  const original = (await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, f.offer.id) }))!;
  assert.equal(original.amount, "10000.00");
  const bad = await paidFixture(), b = await bad.draft("12000");
  await bad.adj({ action: "revise", adjustmentId: b.id, reason: "bad sum", changes: "invalid breakdown",
    revisedTotal: "12000", terms: { ...b.terms, taxes: "1.00" }, expectedReviewVersion: await bad.rv(), expectedAdjustmentVersion: 1 });
  await assert.rejects(bad.adj({ action: "prepare", adjustmentId: b.id, expectedReviewVersion: await bad.rv() }), /Recalculate/);
});

test("exact connected-email amendment sends once, preserves booking, and zero difference settles without new money", async () => {
  const f = await paidFixture(), a = await f.draft("10000.00");
  const originalService = await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, f.q.id) });
  const prepared: any = await f.adj({ action: "prepare", adjustmentId: a.id, expectedReviewVersion: await f.rv() });
  let calls = 0;
  const transport: any = async (to: string, subject: string, html: string, attachment: any, key: string) => {
    calls++;
    assert.equal(to, f.customer.email); assert.equal(html, prepared.preparedDocument.html);
    assert.equal(attachment.data, prepared.preparedDocument.pdf); assert.match(key, /:v1$/);
    assert.ok(subject.includes(prepared.preparedDocument.reference));
    return { state: "accepted", id: "synthetic-adjustment-provider-message" };
  };
  await Promise.allSettled([1, 2].map(() => sendAdjustment(f.q.id, a.id, 1, f.admin.id, transport)));
  await sendAdjustment(f.q.id, a.id, 1, f.admin.id, transport);
  assert.equal(calls, 1);
  const saved = (await getQuoteAdjustments(f.q.id)).items[0];
  assert.equal(saved.status, "settled"); assert.equal(saved.deliveryState, "accepted");
  assert.equal((await customerQuoteAdjustments(f.q.id)).items[0].documentPath, `/api/client/quotes/${f.q.id}/price-adjustments/${a.id}/pdf`);
  const services = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id));
  assert.equal(services.length, 1); assert.equal(services[0].id, originalService!.id);
  assert.equal(services[0].serviceNumber, originalService!.serviceNumber);
  assert.deepEqual(services[0].snapshot, originalService!.snapshot, "Settled amendments preserve original accepted terms");
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, f.q.id))).length, 1);
});

test("uncertain amendment email cannot be resent, manually asserted sent, or declined; definite rejection can retry exact payload", async () => {
  const f = await paidFixture(), a = await f.draft("12000");
  await f.adj({ action: "prepare", adjustmentId: a.id, expectedReviewVersion: await f.rv() });
  let calls = 0;
  const ambiguous: any = async () => { calls++; throw new Error("Synthetic connection lost after provider acceptance"); };
  await assert.rejects(sendAdjustment(f.q.id, a.id, 1, f.admin.id, ambiguous));
  assert.equal((await getQuoteAdjustments(f.q.id)).items[0].deliveryState, "review");
  await assert.rejects(sendAdjustment(f.q.id, a.id, 1, f.admin.id, ambiguous), /Unresolved/);
  await assert.rejects(f.adj({ action: "record_sent", adjustmentId: a.id, channel: "other", evidenceReference: "manual assertion" }), /Reconcile/);
  await assert.rejects(f.adj({ action: "decline", adjustmentId: a.id, reason: "uncertain" }), /Unresolved|Reconcile/);
  assert.equal(calls, 1); assert.equal((await customerQuoteAdjustments(f.q.id)).items.length, 0);
  const g = await paidFixture(), b = await g.draft("9000");
  await g.adj({ action: "prepare", adjustmentId: b.id, expectedReviewVersion: await g.rv() });
  await assert.rejects(sendAdjustment(g.q.id, b.id, 1, g.admin.id, (async () => { throw new DefinitiveRejection(); }) as any));
  assert.equal((await getQuoteAdjustments(g.q.id)).items[0].deliveryState, "failed");
  await sendAdjustment(g.q.id, b.id, 1, g.admin.id, (async () => ({ state: "accepted", id: "synthetic-definite-retry" })) as any);
  assert.equal((await getQuoteAdjustments(g.q.id)).items[0].status, "awaiting_settlement");
});

test("different concurrent charge keys create one request; declining retires manual instructions without rewriting charge terms", async () => {
  const f = await paidFixture(), a = await f.draft("12000");
  await f.adj({ action: "prepare", adjustmentId: a.id, expectedReviewVersion: await f.rv() });
  await f.adj({ action: "record_sent", adjustmentId: a.id, channel: "whatsapp_manual", evidenceReference: "Customer message logged externally" });
  const request = { action: "request_charge", adjustmentId: a.id, paymentInstructions: "Synthetic transfer instructions",
    expiresAt: new Date(Date.now() + 86400_000).toISOString() };
  const results: any[] = await Promise.all(["concurrent-charge-1", "concurrent-charge-2"].map(key => f.adj({ ...request, key })));
  assert.equal(results[0].id, results[1].id);
  assert.equal((await db.select().from(quoteAdditionalCharges).where(eq(quoteAdditionalCharges.quoteId, f.q.id))).length, 1);
  const c = (await db.query.quoteAdditionalCharges.findFirst({ where: eq(quoteAdditionalCharges.id, results[0].id) }))!;
  const { manualPaymentRequest } = await import("./quoteAdditionalCharges");
  assert.equal((await manualPaymentRequest(c.token)).available, true);
  await f.adj({ action: "decline", adjustmentId: a.id, reason: "Customer declined the change" });
  assert.equal((await manualPaymentRequest(c.token)).available, false);
  const r: any = await additionalChargeCommand(f.q.id, { action: "receipt", key: "late-amendment-receipt", chargeId: c.id,
    amount: "2000", currency: "MXN", reference: `late-${a.id}`, evidenceReference: "Late external evidence", effectiveAt: new Date().toISOString() }, f.admin.id);
  await assert.rejects(additionalChargeCommand(f.q.id, { action: "verify", chargeId: c.id, receiptId: r.id,
    reason: "Cannot move funds", evidenceReference: "bank" }, f.admin.id), /no longer payable/);
  await assert.rejects(f.draft("13000"), /Unverified supplemental|Ledger/);
});

test("provider reversals after refund approval block execution and surface reconciliation without unconfirming original service", async () => {
  const f = await paidFixture(), a = await f.draft("8000");
  await f.adj({ action: "prepare", adjustmentId: a.id, expectedReviewVersion: await f.rv() });
  await f.adj({ action: "record_sent", adjustmentId: a.id, channel: "email", evidenceReference: "External exact proposal sent" });
  const r: any = await f.adj({ action: "propose_refund", adjustmentId: a.id, key: "reversal-refund-test" });
  await f.adj({ action: "approve_refund", refundId: r.id, reason: "Finance verified actual funds and determined price correction independently of fees" });
  await db.insert(quoteFinanceEvents).values({ quoteId: f.q.id, type: "toku.chargeback", actorId: f.admin.id, reason: "Synthetic reversal" });
  await assert.rejects(f.adj({ action: "refund_status", refundId: r.id, status: "processing", reference: `refund-${a.id}`,
    evidenceReference: "bank order", reason: "Attempt" }), /reversals/);
  const view = await getQuoteFinance(f.q.id, f.admin.id);
  assert.equal(view.adjustments.reconciliationRequired, true);
  assert.equal(view.adjustments.items[0].settlementStatus, "reconciliation_required");
  assert.equal(view.commercialStage, "confirmed");
  const refund = (await db.query.quoteAdjustmentRefunds.findFirst({ where: eq(quoteAdjustmentRefunds.id, r.id) }))!;
  assert.equal(refund.status, "approved_pending_execution");
});

test("reopening racing incoming payment retains offer attribution and forces reconciliation, not reassignment", async () => {
  const f = await fixture();
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const results = await Promise.allSettled([
    quoteCommand({ quoteId: q.id, actorId: f.admin.id, command: "reopen", expectedVersion: q.commercialVersion,
      key: "concurrent-requote-test", reason: "Customer changed inventory" }), f.receive(),
  ]);
  assert.equal(results[1].status, "fulfilled", "incoming evidence must not be discarded");
  const receipt = (results[1] as PromiseFulfilledResult<any>).value;
  assert.equal(receipt.offerRevisionId, f.offer.id);
  const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  if (results[0].status === "fulfilled") {
    assert.equal(saved.commercialStage, "under_review");
    await assert.rejects(f.verifyOnly(receipt), /current|revision|reconcil|Sent/i);
  } else assert.equal(saved.commercialStage, "sent");
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id))).length, 0);
});
