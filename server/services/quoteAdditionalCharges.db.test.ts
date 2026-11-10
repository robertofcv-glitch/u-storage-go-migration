import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { quotes, users, userRoles, adminPermissions, quoteOfferRevisions, quoteFinalOfferStates,
  quoteCustomerDecisions, quoteOfferPaymentWindows, quoteAdditionalCharges, quoteAdditionalChargeReceipts,
  quotePaymentReceipts, quoteActivityLog } from "@shared/schema";
import { COMMERCIAL_POLICY } from "@shared/quoteFinance";
import { additionalChargeCommand, additionalChargeRows, manualPaymentRequest } from "./quoteAdditionalCharges";
import { financeCommand, getQuoteFinance } from "./quoteFinance";
import { commercialEvidence } from "./quoteLifecycle";
import { finalReviewContext } from "./finalOffers";

test.before(async () => {
  for (const f of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql", "0023_quote_additional_charges.sql",
    "0059_paid_service_handoff.sql", "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql",
    "0072_review_entry_ownership.sql", "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql"])
    await db.execute(sql.raw(await readFile(`migrations/${f}`, "utf8")));
});
test.after(async () => { await pool.end(); });

async function fixture(prepared = false) {
  const [admin, customer, operator] = await db.insert(users).values([
    { email: randomUUID()+"@example.test", userType: "admin" },
    { email: randomUUID()+"@example.test", userType: "client" },
    { email: randomUUID()+"@example.test", userType: "admin" },
  ]).returning();
  await db.execute(sql`insert into platform_role_modules(role_id,module_key)
    select id,'action:quotes:manage' from platform_roles where slug='ventas' on conflict do nothing`);
  await db.insert(userRoles).values([{ userId: admin.id, role: "admin" }, { userId: admin.id, role: "super_admin" },
    { userId: customer.id, role: "client" }, { userId: operator.id, role: "ventas" }]);
  await db.insert(adminPermissions).values([{ userId: admin.id, isSuperAdmin: false, canManageQuotes: false }, { userId: operator.id, isSuperAdmin: false, canManageQuotes: false }]);
  let [q] = await db.insert(quotes).values({ userId: customer.id, fromAddress: "Synthetic", toAddress: "Synthetic",
    homeSize: "studio", workflowMode: "dispatch", isPartial: false, serviceMode: "general_point_to_point" }).returning();
  [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review",
    priceProposalVersion: 1, priceProposalAmount: "10000.00", priceProposalCurrency: "MXN" }).where(eq(quotes.id, q.id)).returning();
  const sentAt = new Date(Date.now()-3600_000), expires = new Date(Date.now()+86400_000), service = new Date(Date.now()+10*86400_000);
  const context = await finalReviewContext(db, q);
  const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: q.id, version: 1, amount: "10000.00", currency: "MXN",
    deadline: expires, sentBy: admin.id, snapshot: { quote: { contactEmail: customer.email }, fingerprints: context.fingerprints, paymentPolicy: COMMERCIAL_POLICY,
      agreedServiceStart: service.toISOString(), serviceTimezone: "America/Mexico_City", taxes: "0.00" },
    paymentRequest: { instructions: "Synthetic instructions", amount: "10000.00", currency: "MXN" } }).returning();
  await db.insert(quoteFinalOfferStates).values({ quoteId: q.id, offerRevisionId: offer.id, acceptedAt: prepared ? null : sentAt, deliveryState: prepared ? "failed" : "accepted",
    sendKey: randomUUID(), pdfEs: "synthetic", pdfEn: "synthetic", providerEvidence: { offerRevisionId: offer.id, recipient: customer.email } });
  if (!prepared) {
    await db.insert(quoteCustomerDecisions).values({ quoteId: q.id, offerRevisionId: offer.id, decision: "offer_sent", actorId: admin.id });
    await db.insert(quoteOfferPaymentWindows).values({ quoteId: q.id, offerRevisionId: offer.id, sentAt, expiresAt: expires,
      timezone: "America/Mexico_City", serviceStart: service, policy: COMMERCIAL_POLICY });
    [q] = await db.update(quotes).set({ commercialStage: "sent", workflowStatus: "sent" }).where(eq(quotes.id, q.id)).returning();
  }
  const command = (b: unknown, actor = admin.id) => additionalChargeCommand(q.id, b, actor);
  const create = (overrides = {}) => command({ action: "create", key: randomUUID(), offerRevisionId: offer.id,
    amount: "100.00", currency: "MXN", concept: "Synthetic extra packing", paymentInstructions: "Synthetic authorized transfer instructions",
    expiresAt: expires.toISOString(), ...overrides });
  const link = (chargeId: string) => command({ action: "link", key: randomUUID(), chargeId,
    authorization: "Authorized transfer details", evidenceReference: "synthetic-authorization" });
  const receive = (chargeId: string, overrides = {}) => command({ action: "receipt", key: randomUUID(), chargeId, amount: "100.00", currency: "MXN",
    reference: randomUUID(), evidenceReference: "Synthetic settlement", effectiveAt: new Date().toISOString(), ...overrides });
  const verify = (chargeId: string, receiptId: string) => command({ action: "verify", chargeId, receiptId,
    reason: "Reviewed bank settlement", evidenceReference: "Synthetic bank statement" });
  return { q, admin, customer, operator, offer, command, create, link, receive, verify };
}

test("additional request has independent durable identity and never changes original offer, payment, or confirmation", async () => {
  const f = await fixture();
  const charge: any = await f.create();
  assert.equal(charge.token, undefined);
  assert.equal((await additionalChargeRows(db, f.q.id))[0].status, "prepared");
  await f.link(charge.id);
  const rows = await additionalChargeRows(db, f.q.id);
  assert.match(rows[0].hostedUrl, /^\/api\/additional-payment-requests\/[a-f0-9]{64}$/);
  const token = rows[0].hostedUrl.split("/").at(-1)!;
  assert.equal((await manualPaymentRequest(token)).available, true);
  const receipt: any = await f.receive(charge.id);
  assert.equal((await additionalChargeRows(db, f.q.id))[0].verified, "0.00");
  await f.verify(charge.id, receipt.id);
  const paid = (await additionalChargeRows(db, f.q.id))[0];
  assert.equal(paid.status, "paid");
  assert.equal(paid.balance, "0.00");
  assert.ok(paid.verifiedAt);
  assert.equal((await manualPaymentRequest(token)).available, false);
  const finance = await getQuoteFinance(f.q.id, f.admin.id);
  assert.equal(finance.balance, "10000.00");
  assert.equal(finance.verified, "0.00");
  assert.equal(finance.sentAt?.getTime(), (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, f.offer.id) }))!.acceptedAt!.getTime());
  assert.equal((await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, f.offer.id) }))!.amount, "10000.00");
  const quote = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(quote.commercialStage, "sent");
  assert.equal(quote.commercialConfirmedAt, null);
  assert.equal((await commercialEvidence(db, quote)).fullyPaid, false);
  assert.equal((await commercialEvidence(db, quote)).hasFundsOrUncertainty, true);
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, f.q.id))).length, 0);
  await assert.rejects(financeCommand(f.q.id, { action: "cancel", reasonCode: "customer_requested", initiator: "customer",
    reason: "Synthetic", evidenceReference: "Synthetic" }, f.admin.id), /Additional-charge obligations/);
});

test("concurrent repeated create/link/receipt/verify is idempotent and overpayment cannot be verified", async () => {
  const f = await fixture();
  const body = { action: "create", key: randomUUID(), offerRevisionId: f.offer.id, amount: "100", currency: "MXN",
    concept: "Extra scope", paymentInstructions: "Synthetic instructions", expiresAt: new Date(Date.now()+86400_000).toISOString() };
  const [a, b]: any[] = await Promise.all([f.command(body), f.command(body)]);
  assert.equal(a.id, b.id);
  await assert.rejects(f.command({ ...body, amount: "200" }), /different payload/);
  const link = { action: "link", chargeId: a.id, key: randomUUID(), authorization: "Synthetic", evidenceReference: "Synthetic" };
  await Promise.all([f.command(link), f.command(link)]);
  const receipt = { action: "receipt", chargeId: a.id, key: randomUUID(), amount: "60.00", currency: "MXN", reference: randomUUID(),
    evidenceReference: "Synthetic", effectiveAt: new Date().toISOString() };
  const [r1, r2]: any[] = await Promise.all([f.command(receipt), f.command(receipt)]);
  assert.equal(r1.id, r2.id);
  await Promise.all([f.verify(a.id, r1.id), f.verify(a.id, r1.id)]);
  assert.equal((await additionalChargeRows(db, f.q.id))[0].status, "partially_paid");
  const excess: any = await f.receive(a.id, { amount: "60" });
  await assert.rejects(f.verify(a.id, excess.id), /exceeds remaining/);
  const rest: any = await f.receive(a.id, { amount: "40" });
  await f.verify(a.id, rest.id);
  const events = await db.select().from(quoteActivityLog).where(and(eq(quoteActivityLog.quoteId, f.q.id), eq(quoteActivityLog.actionType, "additional_charge.verified")));
  assert.equal(events.length, 2);
});

test("rejects cross-quote offer/charge/receipt access, wrong currency, unapproved managed links and unauthorized staff", async () => {
  const [f, other] = await Promise.all([fixture(), fixture()]);
  await assert.rejects(f.create({ offerRevisionId: other.offer.id }), /sent original offer/);
  await assert.rejects(f.create({ currency: "USD" }), /currency/);
  for (const invalid of ["0", "-1", "1.001", "1e2", "999999999.99"]) await assert.rejects(f.create({ amount: invalid }));
  const charge: any = await f.create();
  await assert.rejects(other.link(charge.id), /not found/);
  await assert.rejects(f.command({ action: "link", key: randomUUID(), chargeId: charge.id,
    hostedUrl: "https://checkout.stripe.com/synthetic", authorization: "Synthetic", evidenceReference: "Synthetic" }), /managed-provider/);
  await f.link(charge.id);
  const r: any = await f.receive(charge.id);
  const charge2: any = await other.create(); await other.link(charge2.id);
  await assert.rejects(other.verify(charge2.id, r.id), /not found/);
  await assert.rejects(f.receive(charge.id, { currency: "USD" }), /currency/);
  await assert.rejects(f.command({ action: "verify", chargeId: charge.id, receiptId: r.id, reason: "Synthetic",
    evidenceReference: "Synthetic" }, f.operator.id), /authority/);
  await assert.rejects(additionalChargeCommand(f.q.id, { action: "create", key: randomUUID(), offerRevisionId: f.offer.id,
    amount: "1", currency: "MXN", concept: "Synthetic", paymentInstructions: "Synthetic", expiresAt: new Date(Date.now()+86400_000) }, f.customer.id), /authority/);
  await assert.rejects(db.update(quoteAdditionalCharges).set({ amount: "1" }).where(eq(quoteAdditionalCharges.id, charge.id)),
    (e: any) => /immutable/.test(e.cause?.message));
  await assert.rejects(db.update(quoteAdditionalChargeReceipts).set({ status: "verified", verifiedBy: f.operator.id, verifiedAt: new Date() })
    .where(eq(quoteAdditionalChargeReceipts.id, r.id)), (e: any) => /authority/.test(e.cause?.message));
});

test("future/late payments and expired links stay unverified; prepared and failed sends have no invented timestamps", async () => {
  const f = await fixture();
  const charge: any = await f.create(); await f.link(charge.id);
  const future: any = await f.receive(charge.id, { effectiveAt: new Date(Date.now()+86400_000).toISOString() });
  await assert.rejects(f.verify(charge.id, future.id), /chronology/);
  const late: any = await f.receive(charge.id, { effectiveAt: new Date(Date.now()-86400_000).toISOString() });
  await assert.rejects(f.verify(charge.id, late.id), /chronology/);
  assert.equal((await additionalChargeRows(db, f.q.id))[0].verified, "0.00");
  await assert.rejects(f.create({ expiresAt: new Date(Date.now()-1).toISOString() }), /future/);
  // First send timestamp is never inferred from immutable offer creation.
  const prepared = await fixture(true);
  const view = await getQuoteFinance(prepared.q.id, prepared.admin.id);
  assert.equal(view.state?.deliveryState, "failed");
  assert.equal(view.sentAt, null);
  assert.equal(view.canCreateCharge, false);
});

test("independent expiry and concurrent partial allocations never overcollect or reuse original receipts", async () => {
  const f = await fixture();
  const charge: any = await f.create(); await f.link(charge.id);
  const [a, b]: any[] = await Promise.all([f.receive(charge.id, { amount: "60" }), f.receive(charge.id, { amount: "60" })]);
  const results = await Promise.allSettled([f.verify(charge.id, a.id), f.verify(charge.id, b.id)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal((await additionalChargeRows(db, f.q.id))[0].verified, "60.00");
  await assert.rejects(financeCommand(f.q.id, { action: "receipt", key: randomUUID(), offerRevisionId: f.offer.id,
    amount: "60", currency: "MXN", reference: a.reference, evidenceReference: "Synthetic", effectiveAt: new Date(),
    transactionFee: "0", feeEvidence: "" }, f.admin.id), /additional-charge/);
  const expiring: any = await f.create({ expiresAt: new Date(Date.now()+1500).toISOString() });
  await f.link(expiring.id);
  const sent = { action: "sent", key: randomUUID(), chargeId: expiring.id, reference: "Synthetic delivered manual message",
    evidenceReference: "Synthetic outbound evidence" };
  await Promise.all([f.command(sent), f.command(sent)]);
  await new Promise(resolve => setTimeout(resolve, 1550));
  const row = (await additionalChargeRows(db, f.q.id)).find((c: any) => c.id === expiring.id);
  assert.equal(row.status, "expired");
  assert.equal((await manualPaymentRequest(row.hostedUrl.split("/").at(-1)!)).available, false);
  const late: any = await f.receive(expiring.id);
  await assert.rejects(f.verify(expiring.id, late.id), /chronology/);
  await assert.rejects(f.command({ ...sent, key: randomUUID() }), /expired/);
});

test("late additional receipts block cancellation approval, refund authorization and new execution intent at every boundary", async () => {
  for (const arrival of ["requested", "approved", "authorized"]) {
    const f = await fixture();
    await db.insert(quoteCustomerDecisions).values({ quoteId: f.q.id, offerRevisionId: f.offer.id, decision: "accepted", actorId: f.customer.id });
    const original: any = await financeCommand(f.q.id, { action: "receipt", key: randomUUID(), offerRevisionId: f.offer.id,
      amount: "10000.00", currency: "MXN", reference: randomUUID(), evidenceReference: "Synthetic original settlement",
      effectiveAt: new Date().toISOString(), transactionFee: "300.00", feeEvidence: "Synthetic bank fee" }, f.admin.id);
    await financeCommand(f.q.id, { action: "verify", receiptId: original.id, reason: "Synthetic original settlement verified",
      evidenceReference: "Synthetic statement" }, f.admin.id);
    await financeCommand(f.q.id, { action: "confirm_booking", offerRevisionId: f.offer.id, reason: "Synthetic explicit confirmation" }, f.admin.id);
    const charge: any = await f.create(); await f.link(charge.id);
    const c: any = await financeCommand(f.q.id, { action: "cancel", reasonCode: "customer_requested", reason: "Synthetic cancellation",
      initiator: "customer", evidenceReference: "Synthetic request" }, f.admin.id);
    assert.equal(c.status, "pending_approval");
    const approve = () => financeCommand(f.q.id, { action: "approve_cancel", cancellationId: c.id, reason: "Synthetic approval" }, f.admin.id);
    if (arrival !== "requested") await approve();
    const authorize = () => financeCommand(f.q.id, { action: "refund", cancellationId: c.id, key: randomUUID(), amount: "1000.00" }, f.admin.id);
    const authorized: any = arrival === "authorized" ? await authorize() : null;
    const receipt: any = await f.receive(charge.id);
    assert.equal(receipt.status, "awaiting_validation", "incoming evidence must not disappear after closure");
    await assert.rejects(f.verify(charge.id, receipt.id), /individual finance review/);
    await assert.rejects(approve(), /individual finance review/);
    if (arrival !== "requested") await assert.rejects(authorize(), /individual finance review/);
    if (authorized) {
      await assert.rejects(financeCommand(f.q.id, { action: "refund_status", refundId: authorized.id, status: "processing",
        reference: randomUUID(), evidenceReference: "Synthetic execution", reason: "Attempting new intent" }, f.admin.id), /individual finance review/);
      assert.equal((await getQuoteFinance(f.q.id, f.admin.id)).refunds.find(r => r.id === authorized.id)?.status, "approved_pending_execution");
    }
    const view = await getQuoteFinance(f.q.id, f.admin.id);
    assert.equal(view.additionalFundsReviewRequired, true);
    assert.equal(view.remainingRefundable, null);
    assert.equal(view.verified, "10000.00", "additional evidence cannot rewrite original receipts");
    assert.equal(view.cancellation?.status, arrival === "requested" ? "pending_approval" : "cancelled");
  }
});
