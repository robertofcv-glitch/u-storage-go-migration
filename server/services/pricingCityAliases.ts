/**
 * Owner-approved tariff aliases only. This is not geographic service coverage,
 * calendar-city inference, or permission to use a destination city's rates.
 */
export function pricingCityAlias(origin?: string, countryCode?: string): string | undefined {
  if (!origin || (countryCode && countryCode.trim().toUpperCase() !== "MX")) return;
  const components = origin.normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().split(",").map(component => component.trim().replace(/\s+/g, " "));
  if (components.some(component => /^(?:ciudad (?:de )?)?nezahualcoyotl$/.test(component))) {
    return "Ciudad de México";
  }
}
