import { requireSpanish } from "./communicationLanguage";
import { ancillarySummarySelections } from "@shared/ancillaryServices";

/** Validate original sources before display helpers can fall back to English.
 * Customer inventory names, addresses and notes are deliberately not translated.
 */
export function spanishLegacyPdfScope(quote: any, services: any[], linkedAddOns: any[]) {
  const addOns = ancillarySummarySelections({
    ...quote, quoteAddOns: linkedAddOns.map(addOn => ({ addOn })),
  }).map(addOn => {
    const source = quote.finalReview?.ancillarySelections?.find((s: any) => s.id === addOn.id) ||
      linkedAddOns.find(item => item.id === addOn.id) || addOn;
    const nameEs = requireSpanish(source.nameEs, "nombre del adicional en PDF");
    for (const [id, quantity] of Object.entries(addOn.itemQuantities || {})) {
      if (quantity > 0) {
        const original = source.items?.find((part: any) => part.id === id) ||
          addOn.items?.find(item => item.id === id);
        requireSpanish(original?.nameEs, "nombre del artículo en PDF");
      }
    }
    const items = (addOn.items || []).map(item => {
      if (!((addOn.itemQuantities?.[item.id] ?? 0) > 0)) return item;
      const original = source.items?.find((part: any) => part.id === item.id) || item;
      return { ...item, nameEs: requireSpanish(original.nameEs, "nombre del artículo en PDF") };
    });
    return { ...addOn, nameEs, items };
  });
  return {
    services: services.map(service => ({
      name: service.name, nameEs: requireSpanish(service.nameEs, "nombre del servicio en PDF"),
      basePrice: service.basePrice,
    })),
    addOns,
  };
}
