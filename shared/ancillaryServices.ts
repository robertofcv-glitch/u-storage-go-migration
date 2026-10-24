import { z } from "zod";
import { moneyMinor } from "./quoteLifecycle";
import { decimalMoney } from "./quoteFinance";

export const LEGACY_ADD_ONS = [
  { id: "ancillary-insurance", identity: "insurance", legacyFlag: "needsInsurance", name: "Insurance", nameEs: "Seguro" },
  { id: "ancillary-boxes", identity: "boxes", legacyFlag: "needsBox", name: "Boxes", nameEs: "Cajas" },
  { id: "ancillary-packing", identity: "packing", legacyFlag: "needsPacking", name: "Packing", nameEs: "Empaque" },
  { id: "ancillary-unpacking", identity: "unpacking", legacyFlag: "needsUnpacking", name: "Unpacking", nameEs: "Desempaque" },
] as const;
export const ancillaryConfigInput = z.object({
  identity: z.string().regex(/^[a-z][a-z0-9-]{1,79}$/),
  name: z.string().trim().min(1).max(200),
  nameEs: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000),
  descriptionEs: z.string().trim().max(2000),
  active: z.boolean(), customerVisible: z.boolean(),
  sortOrder: z.number().int().min(0).max(100000),
  pricingMode: z.enum(["review", "fixed"]),
  currency: z.enum(["MXN", "USD"]),
  fixedAmount: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).nullable(),
  legacyFlag: z.enum(["needsInsurance", "needsBox", "needsPacking", "needsUnpacking"]).nullable(),
  legacyAliases: z.array(z.string().min(1).max(100)).max(100).optional(),
}).strict().superRefine((v, c) => {
  if (v.pricingMode === "fixed" && (v.fixedAmount === null || moneyMinor(v.fixedAmount) === null || moneyMinor(v.fixedAmount)! <= 0n))
    c.addIssue({ code: "custom", path: ["fixedAmount"], message: "A confirmed positive fixed amount is required" });
  if (v.pricingMode === "review" && v.fixedAmount !== null)
    c.addIssue({ code: "custom", path: ["fixedAmount"], message: "Review-only services have no approved fixed price" });
});
export type AncillaryService = z.infer<typeof ancillaryConfigInput> & { id: string; version: number };
export const fallbackAncillaryServices = (): AncillaryService[] => LEGACY_ADD_ONS.map((s, sortOrder) => ({
  ...s, description: "Price confirmed during review", descriptionEs: "Precio confirmado durante la revisión",
  active: true, customerVisible: true, sortOrder, pricingMode: "review", currency: "MXN", fixedAmount: null, version: 0,
}));
/** Only explicit, reviewed exact-ID aliases establish equivalence. */
export function canonicalAncillaryIds(ids: string[], catalog: AncillaryService[]): string[] {
  return [...new Set(ids.map(id => catalog.find(s => s.legacyAliases?.includes(id))?.id || id))];
}
/** An explicit ID list (including []) wins over stale draft flags/snapshots. */
export function restoreAncillaryIds(quote: any, catalog: AncillaryService[]): string[] {
  if (Array.isArray(quote.addOnIds)) return canonicalAncillaryIds(quote.addOnIds, catalog);
  return selectedAncillaryIds(quote, catalog, (quote.quoteAddOns || []).map((row: any) => row.addOn?.id || row.addOnId).filter(Boolean));
}
export function selectedAncillaryIds(quote: any, catalog: AncillaryService[], linked: string[] = []): string[] {
  return canonicalAncillaryIds([
    ...(quote.finalReview?.ancillarySelections || []).map((s: AncillaryService) => s.id),
    ...linked,
    ...catalog.filter(s => s.legacyFlag && quote[s.legacyFlag]).map(s => s.id),
  ], catalog).sort();
}
/** Display saved scope without adding charges or consulting mutable offer data. */
export function ancillarySummarySelections(quote: any): AncillaryService[] {
  const catalog = new Map(fallbackAncillaryServices().map(item => [item.id, item]));
  for (const row of quote.quoteAddOns || []) {
    const item = row.addOn;
    if (!item?.id || catalog.has(item.id)) continue;
    catalog.set(item.id, { ...fallbackAncillaryServices()[0], id: item.id, identity: item.id,
      legacyFlag: null, name: item.nameEn || item.name || item.id, nameEs: item.nameEs || item.nameEn || item.name || item.id });
  }
  for (const item of quote.finalReview?.ancillarySelections || []) {
    const prior = catalog.get(item.id);
    catalog.set(item.id, { ...fallbackAncillaryServices()[0], legacyFlag: null, ...prior, ...item,
      name: item.name || prior?.name || item.id, nameEs: item.nameEs || item.name || prior?.nameEs || item.id });
  }
  const items = [...catalog.values()];
  return selectedAncillaryIds(quote, items, (quote.quoteAddOns || []).map((row: any) => row.addOn?.id).filter(Boolean))
    .map(id => catalog.get(id)!).filter(Boolean);
}
export function ancillaryBreakdown(selected: AncillaryService[], currency: string, base: string, amounts: Record<string, string>) {
  const baseMinor = moneyMinor(base);
  if (baseMinor === null) throw new Error("A valid base subtotal is required");
  const ids = new Set<string>();
  let total = 0n;
  const lines = selected.map(s => {
    if (ids.has(s.id)) throw new Error("Duplicate add-on");
    ids.add(s.id);
    if (s.pricingMode === "fixed" && s.currency !== currency) throw new Error(`Add-on currency mismatch: ${s.identity}`);
    const amount = s.pricingMode === "fixed" ? s.fixedAmount : amounts[s.id];
    const minor = typeof amount === "string" && /^\d{1,8}(\.\d{1,2})?$/.test(amount) ? moneyMinor(amount) : null;
    if (minor === null) throw new Error(`Explicit price confirmation required: ${s.identity}`);
    total += minor;
    return { ...s, currency, amount: decimalMoney(minor), quantity: 1 as const };
  });
  if (Object.keys(amounts).some(id => !ids.has(id))) throw new Error("Unexpected add-on price confirmation");
  return { baseSubtotal: decimalMoney(baseMinor), addOnTotal: decimalMoney(total), subtotal: decimalMoney(baseMinor + total), currency, lines };
}
