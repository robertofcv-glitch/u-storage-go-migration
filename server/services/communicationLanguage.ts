/** Delivery policy, not a UI/recipient preference or configurable release flag. */
export const deliveryLanguage = (_requested?: unknown): "es" => "es";
export class SpanishContentError extends Error {}
export function requireSpanish(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new SpanishContentError(`Falta contenido en español: ${field}. Completa la versión española antes de enviar.`);
  return value;
}
export function assertFrozenSpanish(language: unknown) {
  if (language !== "es")
    throw new Error("Contenido inmutable sin versión española habilitada. Requiere una nueva revisión autorizada; no se enviará ni modificará.");
}
