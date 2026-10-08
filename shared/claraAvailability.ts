export type ClaraAvailability = "ready" | "not_configured" | "disabled";

export interface PublicClaraConfig {
  name: string;
  greeting: string;
  greetingEs: string;
  active: boolean;
  availability: ClaraAvailability;
}

export function getClaraAvailability(active: boolean, credentialsPresent: boolean): ClaraAvailability {
  return !active ? "disabled" : credentialsPresent ? "ready" : "not_configured";
}

function spanish(language: unknown): boolean {
  return typeof language !== "string" || language.toLowerCase().startsWith("es");
}

export function claraUnavailableResponse(availability: Exclude<ClaraAvailability, "ready">, language: unknown) {
  const es = spanish(language);
  return {
    code: availability === "not_configured" ? "AI_NOT_CONFIGURED" : "AI_DISABLED",
    message: availability === "not_configured"
      ? es
        ? "Clara aún no está conectada en esta app. Puedes usar el selector de muebles, un inventario sugerido o importar CSV/Excel."
        : "Clara is not connected in this app yet. You can use the furniture selector, a suggested inventory, or import CSV/Excel."
      : es
        ? "Clara está desactivada. Puedes continuar con el selector de muebles o un inventario sugerido."
        : "Clara is disabled. You can continue with the furniture selector or a suggested inventory.",
  };
}

export function claraFailureResponse(error: unknown, language: unknown) {
  const es = spanish(language);
  const name = error instanceof Error ? error.name : "";
  if (name === "SafetyRefusalError") {
    return { status: 422, body: { code: "AI_REQUEST_REFUSED", message: es
      ? "Clara no pudo procesar esa solicitud. Reformúlala; tu inventario no se modificó."
      : "Clara could not process that request. Please rephrase it; your inventory was not changed." } };
  }
  return {
    status: name === "AiProviderError" ? 502 : 500,
    body: { code: name === "AiProviderError" ? "AI_REQUEST_FAILED" : "CHAT_REQUEST_FAILED",
      message: es
        ? "No se pudo completar la solicitud a Clara. Tu inventario no se modificó. Puedes volver a intentarlo o editarlo manualmente."
        : "The request to Clara could not complete. Your inventory was not changed. You can retry or edit it manually." },
  };
}
