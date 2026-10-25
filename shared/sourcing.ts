export const SOURCING_LABELS: Record<string, { es: string; en: string }> = {
  not_started: { es: "Sin iniciar", en: "Not started" },
  direct_pending: { es: "Propuesta directa pendiente", en: "Direct proposal pending" },
  selected: { es: "Socio seleccionado", en: "Partner selected" },
  secured: { es: "Socio y recursos asegurados", en: "Partner and resources secured" },
  needs_action: { es: "Requiere atención", en: "Needs action" },
  pending: { es: "Aceptación pendiente", en: "Acceptance pending" },
  accepted: { es: "Términos aceptados", en: "Terms accepted" },
  declined: { es: "Rechazada", en: "Declined" },
  cancelled: { es: "Cancelada", en: "Cancelled" },
  expired: { es: "Vigencia vencida; solicita términos nuevos", en: "Expired validity; request new terms" },
  superseded: { es: "Sustituida", en: "Superseded" },
  missing_selection: { es: "Selecciona un socio elegible", en: "Select an eligible partner" },
  job_changed: { es: "El trabajo cambió; revisa la propuesta", en: "Job changed; review the proposal" },
  partner_ineligible: { es: "Operaciones debe revisar la elegibilidad del socio", en: "Operations must review partner eligibility" },
  awaiting_bids: { es: "Esperando propuestas", en: "Awaiting bids" },
  bid_changed: { es: "La propuesta cambió o venció; requiere revisión", en: "Bid changed or expired; review required" },
  submitted: { es: "Presentada", en: "Submitted" },
  withdrawn: { es: "Retirada", en: "Withdrawn" },
  queued: { es: "En cola", en: "Queued" },
  suppressed: { es: "Suprimido (sin envío)", en: "Suppressed (not sent)" },
  sending: { es: "Enviando", en: "Sending" },
  review: { es: "Resultado incierto; revisar", en: "Ambiguous outcome; review" },
  failed: { es: "Fallido", en: "Failed" },
};
export function sourcingLabel(value: string, lang: "es" | "en") {
  return SOURCING_LABELS[value]?.[lang] || value;
}
