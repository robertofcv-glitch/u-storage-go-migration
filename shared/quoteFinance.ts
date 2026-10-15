import { moneyMinor } from "./quoteLifecycle";

export const COMMERCIAL_POLICY = Object.freeze({
  version: "approved-commercial-v1", validityHours: 48, serviceCutoffHours: 24,
  graceHours: 24, noRefundBeforeServiceHours: 48, laterRefundPercent: 50,
  expiredClosureHours: 24, followupAttempts: 2, refundApprover: "super_admin",
});
export const LOST_REASONS = ["price_declined", "competitor_selected", "date_unavailable", "scope_unserviceable",
  "customer_no_longer_needs", "customer_postponed", "no_response_after_followup", "expired_offer_closed", "other"] as const;
export const CANCELLATION_REASONS = ["customer_requested", "duplicate_request", "invalid_request",
  "provider_unable_to_fulfil", "force_majeure", "other"] as const;
export const decimalMoney = (minor: bigint) => `${minor / 100n}.${String(minor % 100n).padStart(2, "0")}`;
export function paymentPolicyText(language: "es" | "en") {
  return language === "es"
    ? "Confirmación: pago verificado del 100% en la moneda cotizada y aceptación expresa de esta versión. Comprobantes, anticipos y saldos condonados/diferidos no confirman. Vigencia: hasta 48 horas desde el primer envío o 24 horas antes del servicio, lo que ocurra primero; cualquier excepción se indica en esta oferta. Cancelación: a 48 horas o menos del servicio no hay reembolso, incluso durante la gracia. Antes de ese límite, las primeras 24 horas desde la verificación completa: total menos la comisión real no reembolsable; después: 50% del total menos esa comisión. Todo reembolso requiere aprobación de superadministrador y evidencia externa de ejecución. Pagos parciales, tardíos, duplicados o de otra moneda quedan en conciliación sin confirmación ni reembolso automático."
    : "Confirmation: verified payment of 100% in the quoted currency and explicit acceptance of this revision. Receipts, deposits and waived/deferred balances do not confirm. Validity: up to 48 hours after first sending or 24 hours before service, whichever comes first; any exception is stated in this offer. Cancellation: at or within 48 hours of service no refund is due, including during grace. Before that cutoff, the first 24 hours after full verification: total minus actual non-refundable transaction fee; thereafter: 50% of total minus that fee. Every refund requires super-admin approval and external execution evidence. Partial, late, duplicate or wrong-currency payments remain in reconciliation without automatic confirmation or refund.";
}
export function paymentDeadline(sentAt: Date, start: Date): Date {
  const instant = Math.min(sentAt.getTime() + 48 * 3600_000, start.getTime() - 24 * 3600_000);
  if (!Number.isFinite(instant) || instant <= sentAt.getTime()) throw new Error("Urgent service requires an explicitly authorized newly disclosed deadline");
  return new Date(instant);
}
export function refundCalculation(input: {
  paid: string; total: string; fee: string; alreadyReturned: string; taxes: string; currency: string;
  requestedAt: Date; fullyPaidAt: Date; serviceStart: Date;
}) {
  const paid = moneyMinor(input.paid), total = moneyMinor(input.total), fee = moneyMinor(input.fee), returned = moneyMinor(input.alreadyReturned);
  if (![input.requestedAt, input.fullyPaidAt, input.serviceStart].every(x => Number.isFinite(x.getTime())) ||
    input.requestedAt < input.fullyPaidAt || input.serviceStart <= input.fullyPaidAt) throw new Error("Invalid financial chronology");
  if (paid === null || total === null || fee === null || returned === null || fee > paid || returned > paid)
    throw new Error("Verified settlement and actual fee evidence are required");
  const cutoff = input.serviceStart.getTime() - input.requestedAt.getTime() <= 48 * 3600_000;
  const grace = input.requestedAt.getTime() - input.fullyPaidAt.getTime() < 24 * 3600_000;
  const gross = cutoff ? 0n : grace ? total : total * 50n / 100n;
  const entitlement = gross > fee ? gross - fee : 0n;
  const outstanding = entitlement > returned ? entitlement - returned : 0n;
  const available = paid - returned;
  const eligible = outstanding < available ? outstanding : available;
  return { paid: input.paid, fee: input.fee, taxes: input.taxes, alreadyReturned: input.alreadyReturned,
    eligible: decimalMoney(eligible), nonRefundable: decimalMoney(paid - returned - eligible),
    band: cutoff ? "within_48h" : grace ? "first_24h" : "later_50_percent", currency: input.currency };
}
