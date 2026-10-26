export type QuoteRecoveryKind = "submission" | "draft" | "capacity" | "safety" | "busy" | "input" | "unavailable";

export function quoteRecoveryKind(code: string): QuoteRecoveryKind {
  return code === "QUOTE_BUDGET_SUBMISSION_LIMIT" ? "submission"
    : code === "QUOTE_BUDGET_DRAFT_LIMIT" ? "draft"
    : code === "QUOTE_BUDGET_LIMIT" ? "capacity"
    : code === "QUOTE_BUDGET_SAFETY" ? "safety"
    : code === "QUOTE_BUDGET_BUSY" ? "busy"
    : ["QUOTE_BUDGET_INPUT", "QUOTE_BUDGET_UPLOAD_BYTES", "FILE_TOO_LARGE"].includes(code) ? "input"
    : "unavailable";
}

export function quoteRecoveryMessage(kind: QuoteRecoveryKind, es: boolean, internal = false): string {
  const messages: Record<QuoteRecoveryKind, [string, string]> = {
    submission: ["You've reached your quote limit. We'd be happy to help you continue: call us at 800 966 0000. Your details are preserved.",
      "Has llegado a tu límite de cotizaciones. Con mucho gusto te ayudamos a continuar: llámanos al 800 966 0000. Tus datos se conservan."],
    draft: ["You've reached the limit for starting new quotes. We'd be happy to help: call 800 966 0000. Your details are preserved.",
      "Has llegado al límite para iniciar nuevas cotizaciones. Con mucho gusto te ayudamos: llámanos al 800 966 0000. Tus datos se conservan."],
    capacity: ["You've reached the limit for automatic estimates or inventory assistance. We'd be happy to help you continue: call 800 966 0000. Your details are preserved.",
      "Has llegado al límite de estimaciones automáticas o asistencia de inventario. Con mucho gusto te ayudamos a continuar: llámanos al 800 966 0000. Tus datos se conservan."],
    safety: ["Automatic processing capacity is temporarily unavailable. Please try again later. Your details are preserved.",
      "La capacidad de procesamiento automático no está disponible temporalmente. Intenta más tarde. Tus datos se conservan."],
    busy: ["This estimate is already being processed. Please wait before trying again. Your details are preserved.",
      "Esta estimación ya se está procesando. Espera antes de intentar de nuevo. Tus datos se conservan."],
    input: ["This request exceeds the automatic processing size limit. Reduce its size before trying again. Your details are preserved.",
      "Esta solicitud supera el tamaño permitido para el procesamiento automático. Reduce su tamaño antes de intentar de nuevo. Tus datos se conservan."],
    unavailable: ["We couldn't start automatic processing right now. Please try again later. Your details are preserved.",
      "No pudimos iniciar el procesamiento automático en este momento. Intenta más tarde. Tus datos se conservan."],
  };
  if (internal && ["capacity", "draft", "submission"].includes(kind)) kind = "safety";
  return messages[kind][es ? 1 : 0];
}
