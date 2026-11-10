import { getQuoteAdjustments } from "./quoteAdjustments";

/** Whitelist only customer-facing terms, settlement amounts and safe statuses.
 * No audit actors, bank evidence, internal calculation references or draft price. */
export async function customerQuoteAdjustments(quoteId: string) {
  const { items, pending } = await getQuoteAdjustments(quoteId);
  return { pending: !!pending, items: items.filter((a: any) => a.sentAt).map((a: any) => {
    const t = a.terms || {}, p = a.preview || {};
    const activeCharge = a.status === "awaiting_settlement" && a.charge &&
      ["ready", "sent", "partially_paid"].includes(a.charge.status) ? a.charge : null;
    return { id: a.id, version: a.version, status: a.status, settlementStatus: a.settlementStatus, kind: a.kind,
      reference: a.preparedDocument?.reference || null, originalTotal: a.originalTotal, agreedTotal: a.agreedTotal,
      revisedTotal: a.revisedTotal, difference: a.difference, amountDue: a.amountDue, currency: a.currency, changes: a.changes,
      verifiedPaid: p.verifiedPaid, executedRefunds: p.executedRefunds,
      terms: { scope: t.scope, inventory: t.inventory, allocation: t.allocation, requestedDate: t.requestedDate, hours: t.hours, storage: t.storage },
      documentPath: a.preparedDocument ? `/api/client/quotes/${quoteId}/price-adjustments/${a.id}/pdf` : null,
      manualPaymentInstructions: activeCharge?.paymentInstructions || null,
      remainingPayment: a.charge?.balance || null,
      refunds: a.refunds.map((r: any) => ({ amount: r.amount, currency: r.currency, status: r.status })),
    };
  }) };
}
