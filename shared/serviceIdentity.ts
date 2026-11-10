/** UUIDs remain routes, never a customer-facing move folio. */
export function serviceReference(number: string | null | undefined, language: "es" | "en" = "es") {
  return number || (language === "es" ? "Histórico · sin número de servicio" : "Historical · no service number");
}
