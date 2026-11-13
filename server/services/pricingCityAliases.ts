/**
 * Owner-approved tariff aliases only. This is not geographic service coverage,
 * calendar-city inference, or permission to use a destination city's rates.
 */
export function pricingCityAlias(origin?: string, countryCode?: string): string | undefined {
  if (!origin || (countryCode && countryCode.trim().toUpperCase() !== "MX")) return;
  const components = origin.normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().split(",").map(component => component.replace(/\./g, "").trim().replace(/\s+/g, " "));
  if (components.some(component => /^(?:\d{5}\s+)?(?:cdmx|mexico city|ciudad de mexico)$/.test(component))) {
    return "Ciudad de México";
  }
  // Interim owner policy: Estado de México shares the CDMX tariff until
  // reviewed service-area definitions provide a finer pricing boundary.
  const stateOfMexico = components.some(component =>
    /^(?:estado de (?:mexico|mex)|edo(?: de)? (?:mexico|mex)|edomex|state of mexico|mexico state|mex|mx-mex)$/.test(component));
  // Google can render state and country as "México, México". A lone final
  // "México" is country evidence only and must not map every Mexican address.
  const googleStateOfMexico = components.length >= 2 &&
    components.at(-2) === "mexico" && ["mexico", "mx"].includes(components.at(-1)!);
  if (stateOfMexico || googleStateOfMexico ||
      components.some(component => /^(?:ciudad (?:de )?)?nezahualcoyotl$/.test(component))) {
    return "Ciudad de México";
  }
}
