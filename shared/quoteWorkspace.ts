import { COMMERCIAL_LABELS, COMMERCIAL_STAGES, type CommercialState } from "./quoteLifecycle";

type QuoteSummary = {
  commercialStage?: string | null;
  commercialState?: CommercialState;
  isPartial?: boolean | null;
  followUpOwnerId?: string | null;
  followUpOwner?: { id?: string } | null;
  paymentDeadline?: string | null;
  priceClientResponse?: string | null;
};

/** A historical operational label is never evidence of a sale or a send. */
export function quoteWorkspaceStage(quote: QuoteSummary): CommercialState {
  if (quote.commercialState) return quote.commercialState;
  if (quote.commercialStage === "lost") return "lost";
  if (quote.isPartial) return "draft";
  if (COMMERCIAL_STAGES.includes(quote.commercialStage as any)) return quote.commercialStage as CommercialState;
  return "needs_review";
}

export function quoteOwnerId(quote: QuoteSummary): string | null {
  return quote.followUpOwnerId || quote.followUpOwner?.id || null;
}

export function matchesQuoteOwner(quote: QuoteSummary, filter: string, currentUserId?: string): boolean {
  const owner = quoteOwnerId(quote);
  return filter === "all" || (filter === "mine" ? !!currentUserId && owner === currentUserId
    : filter === "unassigned" ? !owner : owner === filter);
}

export function quoteDeadlineOverdue(quote: QuoteSummary, now = Date.now()): boolean {
  return quoteWorkspaceStage(quote) === "sent" && !!quote.paymentDeadline &&
    Number.isFinite(Date.parse(quote.paymentDeadline)) && Date.parse(quote.paymentDeadline) <= now;
}

export function quotePendingAction(quote: QuoteSummary, lang: "es" | "en"): string {
  if (!quoteOwnerId(quote)) return lang === "es" ? "Asignar responsable" : "Assign an owner";
  const stage = quoteWorkspaceStage(quote);
  if (stage === "sent" && quote.priceClientResponse === "change_requested")
    return lang === "es" ? "Revisar cambios solicitados" : "Review customer changes";
  if (quoteDeadlineOverdue(quote)) return lang === "es" ? "Oferta vencida · registrar seguimiento" : "Offer expired · record follow-up";
  const actions: Record<CommercialState, { es: string; en: string }> = {
    draft: { es: "Completar y enviar solicitud", en: "Complete and submit request" },
    needs_review: { es: "Conciliar evidencia histórica", en: "Reconcile historical evidence" },
    submitted_new: { es: "Validar intake e iniciar revisión", en: "Check intake and start review" },
    under_review: { es: "Contactar cliente y preparar oferta final", en: "Contact customer and prepare final offer" },
    sent: { es: "Verificar pago completo y dar seguimiento", en: "Verify full payment and follow up" },
    confirmed: { es: "Revisar evidencia y entrega a operaciones", en: "Review evidence and operational handoff" },
    completed: { es: "Consultar cierre y evidencia del servicio", en: "Review service completion evidence" },
    cancelled: { es: "Revisar reembolso y obligaciones", en: "Review refund and obligations" },
    lost: { es: "Revisar motivo y posible recotización", en: "Review reason and possible requote" },
  };
  return actions[stage][lang];
}

export function customerQuoteStageLabel(quote: QuoteSummary, lang: "es" | "en"): string {
  const stage = quoteWorkspaceStage(quote);
  // Historical reconciliation is an internal obligation, not customer copy.
  return COMMERCIAL_LABELS[stage === "needs_review" ? "under_review" : stage][lang];
}

/** Customer presentation must never stringify arbitrary internal catalog data. */
export function customerOfferItemName(item: unknown, lang: "es" | "en"): string {
  if (typeof item === "string") return item;
  if (!item || typeof item !== "object") return "—";
  const row = item as Record<string, any>;
  const safe = row.service || row.addOn || row;
  const name = lang === "es" ? safe.nameEs || safe.name || safe.nameEn : safe.nameEn || safe.name || safe.nameEs;
  return typeof name === "string" ? name : "—";
}
