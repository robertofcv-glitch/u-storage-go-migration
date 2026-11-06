import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, userRoles, moverProfiles, sourcingCommitments, quotes, quotePaymentReceipts,
  quoteCancellations, quoteRefunds, quoteFinanceEvents, dispatchAssignments, operationalServices,
  quoteBids, quoteInvitations, quoteAdditionalChargeReceipts } from "@shared/schema";
import { registerOperationsPartnersRouter } from "./operationsPartnersRouter";
import { readMoverFinance } from "./services/moverFinance";
import { quoteAuditContext } from "./quoteAuditContext";
import { displayMoverMoney, moverFinanceCsv } from "@shared/moverFinance";

test.after(() => pool.end());
test("Mover finance preserves evidence boundaries, independent authority, filtered export and unavailable sources", async t => {
  const [staff, operator, owner, client] = await db.insert(users).values([
    { email: "finance-view@example.test", isActive: true },
    { email: "operations-view@example.test", isActive: true },
    { email: "mover-view@example.test", isActive: true },
    { email: "private-customer@example.test", isActive: true },
  ]).returning();
  await db.insert(userRoles).values([
    { userId: staff.id, role: "accounting" }, { userId: staff.id, role: "operations" },
    { userId: operator.id, role: "operations" }, { userId: owner.id, role: "mover" },
  ]);
  const [company, other, internal, empty] = await db.insert(moverProfiles).values([
    { userId: owner.id, companyName: "Finance Mover", partnerStatus: "active" },
    { userId: owner.id, companyName: "Other Finance Mover" },
    { userId: owner.id, companyName: "Internal fleet", isInternal: true },
    { userId: owner.id, companyName: "Empty Mover" },
  ]).returning();
  const [q, foreign, internalQuote] = await db.insert(quotes).values([1, 2, 3].map((n) => ({
    userId: client.id, fromAddress: "private origin", toAddress: "private destination", homeSize: "studio",
    contactEmail: client.email, adminNotes: "private personnel note", quoteNumber: `FIN-${n}`, serviceMode: "general_point_to_point",
  }))).returning();
  const commitment = (quoteId: string, moverProfileId: string, version: number, status: string, current = true) => ({
    quoteId, moverProfileId, version, status, current, reviewVersion: 1, jobHash: "synthetic",
    packet: { private: "DO NOT DISCLOSE" }, terms: "=HYPERLINK(\"bad\",\"formula\")", compensation: "1234.5678", currency: "MXN",
    startsAt: new Date("2026-10-15T08:00:00Z"), endsAt: new Date("2026-10-15T12:00:00Z"),
    timezone: "America/Mexico_City", validUntil: new Date("2026-10-14"),
    validityEvidence: "private document", selectedBy: staff.id, reason: "private staff reasoning",
    createdAt: new Date("2026-10-01T10:00:00Z"),
  });
  const [accepted, proposed] = await db.insert(sourcingCommitments).values([
    commitment(q.id, company.id, 1, "accepted"),
    commitment(q.id, company.id, 2, "pending", false),
    commitment(foreign.id, other.id, 1, "accepted"),
    commitment(internalQuote.id, internal.id, 1, "accepted"),
  ]).returning();
  const [assignment] = await db.insert(dispatchAssignments).values({
    quoteId: q.id, moverProfileId: company.id, sourcingCommitmentId: accepted.id, status: "accepted",
    startsAt: accepted.startsAt, endsAt: accepted.endsAt,
  }).returning();
  await db.insert(operationalServices).values({
    quoteId: q.id, assignmentId: assignment.id, stage: "service_performed", snapshot: { private: "source payload" },
  });
  const [invite] = await db.insert(quoteInvitations).values({
    quoteId: q.id, moverProfileId: company.id, invitedBy: staff.id,
  }).returning();
  await db.insert(quoteBids).values({
    quoteId: q.id, invitationId: invite.id, moverProfileId: company.id, amount: "1200.00", currency: "USD",
    status: "accepted", submittedAt: new Date("2026-09-01"), bidTerms: { amountBasis: "Explicit bid basis", actorId: owner.id },
  });
  await db.insert(quotePaymentReceipts).values({
    quoteId: q.id, offerRevisionId: "synthetic-offer", key: "synthetic-receipt", fingerprint: "hash", amount: "10000",
    currency: "USD", reference: "private-bank", evidenceReference: "private-receipt", source: "bank_transfer",
    effectiveAt: new Date("2026-10-20T23:30:00Z"), transactionFee: "100", feeEvidence: "private-fee",
    status: "verified", actorId: staff.id,
  });
  const [cancel] = await db.insert(quoteCancellations).values({
    quoteId: q.id, status: "cancelled", reasonCode: "other", reason: "private reason", initiator: "customer",
    requestedBy: staff.id, evidenceReference: "private-doc", policy: {}, calculation: { currency: "USD" },
    refundStatus: "processing", refundAmount: "5000",
  }).returning();
  await db.insert(quoteRefunds).values({
    quoteId: q.id, cancellationId: cancel.id, key: "refund-test", amount: "2500",
    status: "succeeded", reference: "private-refund-bank", actorId: staff.id, createdAt: new Date("2026-10-21"),
  });
  await db.insert(quoteAdditionalChargeReceipts).values({
    quoteId: q.id, chargeId: "synthetic-charge", amount: "500", currency: "MXN", reference: "private-extra-reference",
    evidenceReference: "private-extra-proof", effectiveAt: new Date("2026-10-20"), status: "awaiting_validation", actorId: staff.id,
  });
  await db.insert(quoteFinanceEvents).values(["toku.refunded", "toku.chargeback", "toku.chargeback_reversed"].map(type => ({
    quoteId: q.id, type, reason: "private reversal evidence", data: { amount: "999999", private: "provider payload" },
    createdAt: new Date("2026-10-22"),
  })));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).clerkLocalUserId = req.header("x-user") || staff.id;
    (req as any).session = { activePlatformRole: req.header("x-role") || "accounting" };
    quoteAuditContext.run({ actorId: (req as any).clerkLocalUserId }, next);
  });
  app.use("/api", registerOperationsPartnersRouter());
  app.use((error: any, _req: any, res: any, _next: any) => res.status(500).json({ message: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const path = `/admin/operations/partners/${company.id}/finance`;
  try {
    await t.test("accepted, proposed, selected bid, completed service and customer payment never become paid income", async () => {
      const response = await fetch(base + path);
      assert.equal(response.status, 200, await response.clone().text());
      assert.match(response.headers.get("cache-control")!, /no-store/);
      const view = await response.json();
      const row = view.rows.find((r: any) => r.sourceId === accepted.id);
      assert.equal(row.amount, "1234.5678");
      assert.equal(row.stage, "accepted");
      assert.equal(row.serviceStage, "service_performed");
      assert.ok(row.exceptions.includes("currency_mismatch"));
      assert.ok(row.exceptions.includes("cancellation_review"));
      assert.ok(row.exceptions.includes("customer_reversal"));
      assert.equal(view.rows.find((r: any) => r.sourceId === proposed.id).stage, "pending");
      assert.equal(view.rows.find((r: any) => r.source === "bid").stage, "accepted");
      for (const record of view.rows) for (const key of ["earned", "due", "settled", "commission", "net"])
        assert.equal(record[key], null);
      assert.equal(view.totals, null);
      assert.match(view.missingBasis.commission, /Not configured/);
      assert.equal(view.rows.find((r: any) => r.source === "customer_refund").currency, "USD");
      assert.equal(view.rows.filter((r: any) => r.source === "customer_adjustment").length, 3);
      assert.equal(view.rows.find((r: any) => r.source === "customer_additional_receipt").amount, "500.00");
      const text = JSON.stringify(view);
      for (const secret of ["private-customer", "private origin", "private-bank", "private staff", "DO NOT DISCLOSE", "provider payload", foreign.id])
        assert.equal(text.includes(secret), false, secret);
    });
    await t.test("independent selected-role finance permission denies operations, partner accounts and inactive staff", async () => {
      for (const suffix of ["", "/export", `/sources/sourcing_commitment:${accepted.id}`]) {
        assert.equal((await fetch(base + path + suffix, { headers: { "x-role": "operations" } })).status, 403);
        assert.equal((await fetch(base + path + suffix, { headers: { "x-user": owner.id } })).status, 403);
      }
      assert.equal((await fetch(base + `/admin/operations/partners/${company.id}`)).status, 403, "accounting has no company administration grant");
      assert.equal((await fetch(base + "/admin/mover-finance/companies")).status, 200);
      await db.update(users).set({ isActive: false }).where(eq(users.id, staff.id));
      assert.equal((await fetch(base + path)).status, 403);
      await db.update(users).set({ isActive: true }).where(eq(users.id, staff.id));
    });
    await t.test("source inspection is company-scoped; export exactly matches filtered authorized view", async () => {
      const query = "?from=2026-10-20&to=2026-10-20&currency=USD&stage=verified&exception=currency_mismatch";
      assert.equal((await (await fetch(base + path + query)).json()).rows.length, 0);
      const filter = "?from=2026-10-01&to=2026-10-01&currency=MXN&stage=accepted&exception=currency_mismatch";
      const response = await fetch(base + path + filter);
      const view = await response.json();
      assert.equal(view.rows.length, 1);
      const csv = await (await fetch(base + path + "/export" + filter)).text();
      assert.equal(csv.replace(/^\uFEFF/, ""), moverFinanceCsv(view).replace(/^\uFEFF/, ""));
      assert.ok(csv.includes("1234.5678"));
      assert.ok(!csv.includes("private-"));
      const source = await fetch(base + path + `/sources/${encodeURIComponent("sourcing_commitment:" + accepted.id)}`);
      assert.equal(source.status, 200);
      assert.equal((await source.json()).row.sourceId, accepted.id);
      assert.equal((await fetch(base + `/admin/operations/partners/${other.id}/finance/sources/${encodeURIComponent("sourcing_commitment:" + accepted.id)}`)).status, 404);
      for (const invalid of ["?from=2026-02-30", "?from=2026-10-02&to=2026-10-01", "?currency=usd", "?paid=true"])
        assert.equal((await fetch(base + path + invalid)).status, 400);
      assert.equal((await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ settled: "1000" }) })).status, 403,
        "read-only financial inspection cannot authorize an unsafe command");
    });
    await t.test("internal accounting and empty records stay explicit, source ledgers remain unchanged", async () => {
      const view = await readMoverFinance(internal.id, {});
      assert.equal(view.internal, true);
      assert.match(view.rows[0].basis, /Internal fleet accounting/);
      assert.equal(view.rows[0].commission, null);
      const emptyView = await readMoverFinance(empty.id, {});
      assert.equal(emptyView.rows.length, 0);
      assert.equal(emptyView.sources.filter(s => s.state === "unavailable").length, 0);
      assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, q.id)))[0].status, "verified");
      assert.equal((await db.select().from(sourcingCommitments).where(eq(sourcingCommitments.id, accepted.id)))[0].compensation, "1234.5678");
      assert.equal(displayMoverMoney("1.005", "MXN"), "1.01 MXN");
      assert.equal(displayMoverMoney("999999999999999999.999", "USD"), "1,000,000,000,000,000,000.00 USD");
      assert.equal(displayMoverMoney(null, "MXN"), "Unknown");
      assert.equal(displayMoverMoney("-0.001", "MXN"), "0.00 MXN");
      const csv = moverFinanceCsv({ ...view, companyId: "=formula" });
      assert.match(csv, /"'=formula"/);
    });
    await t.test("missing historical columns and empty missing tables are unavailable, not false zero or complete empty", async () => {
      await db.execute(sql`alter table quote_bids rename column bid_terms to unavailable_bid_terms`);
      const partial = await readMoverFinance(company.id, {});
      assert.equal(partial.sources.find(s => s.source === "quote_bids")?.state, "unavailable");
      assert.ok(partial.rows.every(r => r.exceptions.includes("incomplete_sources")));
      await db.execute(sql`alter table quote_bids rename column unavailable_bid_terms to bid_terms`);
      await db.execute(sql`alter table quote_payment_receipts rename to unavailable_receipts`);
      const noRows = await readMoverFinance(empty.id, {});
      assert.equal(noRows.rows.length, 0);
      assert.equal(noRows.sources.find(s => s.source === "quote_payment_receipts")?.state, "unavailable");
      await db.execute(sql`alter table unavailable_receipts rename to quote_payment_receipts`);
    });
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
