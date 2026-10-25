export async function assistedQuoteRequest(url: string, init?: RequestInit) {
  const response = await fetch(url, {
    credentials: "include", ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error("Assisted request failed"), {
    code: body.code, status: response.status, outcome: body.outcome,
    supportReference: body.supportReference, customers: body.customers, quoteId: body.quoteId,
    ...(body.code?.startsWith("COVERAGE_")?{coverage:body}:{}),
  });
  return body;
}

export function assistedStartMessage(error: any, es: boolean) {
  const messages: Record<string, [string, string]> = {
    ASSISTED_BROWSER_STORAGE_REQUIRED: ["Enable browser session storage before starting; nothing was saved.", "Habilita el almacenamiento de sesión del navegador antes de continuar; no se guardó nada."],
    ASSISTED_START_RECOVERY_UNAVAILABLE: ["We couldn't check the previous start. Retry recovery or check Quotes before starting another.", "No pudimos verificar el inicio anterior. Intenta recuperarlo o revisa Cotizaciones antes de iniciar otro."],
    ASSISTED_CONTACT_REQUIRED: ["Enter a name and a valid email or phone number.", "Ingresa un nombre y un email o teléfono válido."],
    ASSISTED_CONTACT_INVALID: ["Check the name, email and phone number.", "Revisa el nombre, email y teléfono."],
    ASSISTED_CUSTOMER_UNAVAILABLE: ["This client is unavailable. Choose another client or enter a new lead.", "Este cliente no está disponible. Elige otro cliente o ingresa un prospecto nuevo."],
    ASSISTED_SAVING_UNAVAILABLE: ["Saving is temporarily unavailable. Your information is still here; try again later.", "No se puede guardar por el momento. Tu información se conserva; intenta más tarde."],
    QUOTE_SAVING_UNAVAILABLE: ["Saving is temporarily unavailable. Your information is still here; try again later.", "No se puede guardar por el momento. Tu información se conserva; intenta más tarde."],
    ASSISTED_START_ALREADY_SAVED: ["This start was already saved. Check Quotes before starting another.", "Este inicio ya fue guardado. Revisa Cotizaciones antes de iniciar otro."],
    ASSISTED_DRAFT_DISCARDED: ["This draft was discarded. Return to Quotes.", "Este borrador fue descartado. Regresa a Cotizaciones."],
  };
  const denied = error?.status === 401 || error?.status === 403;
  const text = denied
    ? (es ? "Tu sesión no tiene acceso a Ventas. Vuelve a entrar o consulta al administrador." : "Your session cannot access Sales. Sign in again or contact an administrator.")
    : messages[error?.code]?.[es ? 1 : 0] ||
      (es ? "No pudimos confirmar si se guardó. Recupera el mismo borrador o revisa Cotizaciones antes de iniciar otro." :
        "We couldn't confirm the save. Recover the same draft or check Quotes before starting another.");
  const reference = typeof error?.supportReference === "string" &&
    /^[0-9a-f-]{36}$/i.test(error.supportReference) ? error.supportReference : null;
  return text + (reference ? ` ${es ? "Referencia" : "Reference"}: ${reference}` : "");
}
