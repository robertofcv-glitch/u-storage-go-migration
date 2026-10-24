import { z } from "zod";
import { moneyMinor } from "./quoteLifecycle";
import { decimalMoney } from "./quoteFinance";

export const LEGACY_ADD_ONS = [
  { id: "ancillary-insurance", identity: "insurance", legacyFlag: "needsInsurance", name: "Insurance", nameEs: "Seguro" },
  { id: "ancillary-boxes", identity: "boxes", legacyFlag: "needsBox", name: "Boxes", nameEs: "Cajas" },
  { id: "ancillary-packing", identity: "packing", legacyFlag: "needsPacking", name: "Packing", nameEs: "Empaque" },
  { id: "ancillary-unpacking", identity: "unpacking", legacyFlag: "needsUnpacking", name: "Unpacking", nameEs: "Desempaque" },
] as const;
// Expanded services are deliberately NOT aliases of legacy packing/unpacking.
export const BASELINE_ADD_ONS = [
  { ...LEGACY_ADD_ONS[0], name: "Additional insurance", nameEs: "Seguro adicional" },
  LEGACY_ADD_ONS[1],
  { id: "ancillary-disassembly-packing", identity: "disassembly-packing", legacyFlag: null, name: "Disassembly and packing service", nameEs: "Servicio de desarmado y empaque" },
  { id: "ancillary-arranging", identity: "arranging", legacyFlag: null, name: "Arranging service", nameEs: "Servicio de Acomodo" },
] as const;
const amountInput = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/);
export const ancillaryItemInput = z.object({
  id: z.string().min(1).max(100), name: z.string().trim().min(1).max(200),
  nameEs: z.string().trim().min(1).max(200),
  unitPrice: amountInput.nullable(), active: z.boolean(),
}).strict().refine(v => v.unitPrice === null || moneyMinor(v.unitPrice)! > 0n, "Unit price must be positive");
export const addOnQuantitiesInput = z.record(z.string().min(1).max(100),
  z.record(z.string().min(1).max(100), z.number().int().min(1).max(9999))
    .refine(v => Object.keys(v).length <= 100, "Too many items"))
  .refine(v => Object.keys(v).length <= 100, "Too many services");
export type AncillaryQuantities = z.infer<typeof addOnQuantitiesInput>;
export const ancillaryConfigInput = z.object({
  identity: z.string().regex(/^[a-z][a-z0-9-]{1,79}$/),
  name: z.string().trim().min(1).max(200),
  nameEs: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000),
  descriptionEs: z.string().trim().max(2000),
  active: z.boolean(), customerVisible: z.boolean(),
  sortOrder: z.number().int().min(0).max(100000),
  pricingMode: z.enum(["review", "fixed", "percentage", "catalog"]),
  currency: z.enum(["MXN", "USD"]),
  fixedAmount: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).nullable(),
  legacyFlag: z.enum(["needsInsurance", "needsBox", "needsPacking", "needsUnpacking"]).nullable(),
  legacyAliases: z.array(z.string().min(1).max(100)).max(100).optional(),
  percentageRate: z.string().regex(/^\d{1,3}(\.\d{1,4})?$/).nullable().optional(),
  items: z.array(ancillaryItemInput).max(100).optional(),
  retired: z.boolean().optional(),
}).strict().superRefine((v, c) => {
  if (v.pricingMode === "fixed" && (v.fixedAmount === null || moneyMinor(v.fixedAmount) === null || moneyMinor(v.fixedAmount)! <= 0n))
    c.addIssue({ code: "custom", path: ["fixedAmount"], message: "A confirmed positive fixed amount is required" });
  if (v.pricingMode !== "fixed" && v.fixedAmount !== null)
    c.addIssue({ code: "custom", path: ["fixedAmount"], message: "Review-only services have no approved fixed price" });
  if (v.pricingMode === "percentage" && (!v.percentageRate || Number(v.percentageRate) <= 0 || Number(v.percentageRate) > 100))
    c.addIssue({ code: "custom", path: ["percentageRate"], message: "A rate greater than zero and at most 100% is required" });
  if (v.pricingMode !== "percentage" && v.percentageRate != null)
    c.addIssue({ code: "custom", path: ["percentageRate"], message: "Rate applies only to percentage pricing" });
  if (new Set((v.items || []).map(i => i.id)).size !== (v.items || []).length)
    c.addIssue({ code: "custom", path: ["items"], message: "Duplicate item identities" });
  if (v.pricingMode === "catalog" && !(v.items || []).some(i => i.active))
    c.addIssue({ code: "custom", path: ["items"], message: "At least one active item is required" });
});
export type AncillaryService = z.infer<typeof ancillaryConfigInput> & { id: string; version: number; itemQuantities?: Record<string, number> };
/** A service can be newly activated only with usable, explicitly configured pricing. */
export function hasAncillaryPrice(service: Pick<AncillaryService, "pricingMode" | "fixedAmount" | "percentageRate" | "items">): boolean {
  const positiveMoney = (value: string | null | undefined) =>
    typeof value === "string" && /^\d{1,8}(\.\d{1,2})?$/.test(value) && (moneyMinor(value) ?? 0n) > 0n;
  if (service.pricingMode === "fixed") return positiveMoney(service.fixedAmount);
  if (service.pricingMode === "percentage") return typeof service.percentageRate === "string" &&
    /^\d{1,3}(\.\d{1,4})?$/.test(service.percentageRate) &&
    Number(service.percentageRate) > 0 && Number(service.percentageRate) <= 100;
  if (service.pricingMode === "catalog") {
    const activeItems = (service.items || []).filter(item => item.active);
    return activeItems.length > 0 && activeItems.every(item => positiveMoney(item.unitPrice));
  }
  return false;
}

/** New or edited availability cannot bypass the price requirement. */
export function needsAncillaryActivationPrice(service: AncillaryService | Omit<AncillaryService, "id" | "version">, previous?: AncillaryService): boolean {
  return service.active && service.customerVisible && !hasAncillaryPrice(service);
}
export const fallbackAncillaryServices = (): AncillaryService[] => BASELINE_ADD_ONS.map((s, sortOrder) => ({
  ...s, description: "", descriptionEs: "",
  active: true, customerVisible: true, sortOrder, pricingMode: "review", currency: "MXN", fixedAmount: null, version: 0,
  ...(s.id === "ancillary-boxes" ? { items: [
    { id: "small", name: "Small", nameEs: "Chica", unitPrice: null, active: true },
    { id: "medium", name: "Medium", nameEs: "Mediana", unitPrice: null, active: true },
    { id: "large", name: "Large", nameEs: "Grande", unitPrice: null, active: true },
  ] } : {}),
}));
export const legacyAncillaryServices = (): AncillaryService[] => LEGACY_ADD_ONS.map((s, sortOrder) => ({
  ...s, description: "", descriptionEs: "", active: false, customerVisible: false, retired: true,
  sortOrder: 10000 + sortOrder, pricingMode: "review", currency: "MXN", fixedAmount: null, version: 0,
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
  if (Array.isArray(quote.addOnIds)) return canonicalAncillaryIds(quote.addOnIds, catalog).sort();
  if (Array.isArray(quote.finalReview?.ancillarySelections))
    return canonicalAncillaryIds(quote.finalReview.ancillarySelections.map((s: AncillaryService) => s.id), catalog).sort();
  return canonicalAncillaryIds([
    ...(quote.finalReview?.ancillarySelections || []).map((s: AncillaryService) => s.id),
    ...linked,
    ...catalog.filter(s => s.legacyFlag && quote[s.legacyFlag]).map(s => s.id),
  ], catalog).sort();
}
/** Display saved scope without adding charges or consulting mutable offer data. */
export function ancillarySummarySelections(quote: any): AncillaryService[] {
  const catalog = new Map([...legacyAncillaryServices(), ...fallbackAncillaryServices()].map(item => [item.id, item]));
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
export function ancillaryBreakdown(selected: AncillaryService[], currency: string, base: string, amounts: Record<string, string> = {}, quantities?: AncillaryQuantities) {
  const baseMinor = moneyMinor(base);
  if (baseMinor === null) throw new Error("A valid base subtotal is required");
  const ids = new Set<string>();
  let total = 0n;
  const lines = selected.map(s => {
    if (ids.has(s.id)) throw new Error("Duplicate add-on");
    ids.add(s.id);
    if (s.currency !== currency) throw new Error(`Add-on currency mismatch: ${s.identity}`);
    if (s.pricingMode !== "catalog" && Object.keys(s.itemQuantities || {}).length)
      throw new Error("Service pricing changed; review saved item quantities");
    let itemLines: Array<{ id: string; name: string; nameEs: string; quantity: number; unitPrice: string; amount: string }> = [];
    let calculated: string | null = null;
    if (s.pricingMode === "percentage") {
      if (!s.percentageRate || !/^\d{1,3}(\.\d{1,4})?$/.test(s.percentageRate) || Number(s.percentageRate) <= 0 || Number(s.percentageRate) > 100)
        throw new Error("Approved percentage configuration required");
      const [whole, fraction = ""] = s.percentageRate.split(".");
      const rate = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, "0"));
      calculated = decimalMoney((baseMinor * rate + 500000n) / 1000000n);
    }
    if (s.pricingMode === "catalog") {
      const chosen = quantities?.[s.id] || s.itemQuantities || {};
      addOnQuantitiesInput.parse({ [s.id]: chosen });
      if (!Object.keys(chosen).length) throw new Error("Select at least one catalog item");
      itemLines = Object.entries(chosen).map(([id, quantity]) => {
        const item = s.items?.find(i => i.id === id && i.active);
        if (!item) throw new Error("Selected catalog item is unavailable");
        const unit = item.unitPrice === null ? null : moneyMinor(item.unitPrice);
        if (unit === null || unit <= 0n) throw new Error("Approved item price required");
        return { id, name: item.name, nameEs: item.nameEs, quantity, unitPrice: decimalMoney(unit), amount: decimalMoney(unit * BigInt(quantity)) };
      });
      calculated = decimalMoney(itemLines.reduce((n, i) => n + moneyMinor(i.amount)!, 0n));
    }
    const amount = s.pricingMode === "fixed" ? s.fixedAmount : calculated;
    const minor = typeof amount === "string" && /^\d{1,8}(\.\d{1,2})?$/.test(amount) ? moneyMinor(amount) : null;
    if (minor === null) throw new Error(`Explicit price configuration required: ${s.identity} · Precio pendiente de configurar`);
    total += minor;
    return { ...s, currency, amount: decimalMoney(minor), quantity: 1 as const,
      ...(s.pricingMode === "percentage" ? { percentageBase: decimalMoney(baseMinor) } : {}),
      ...(s.pricingMode === "catalog" ? { itemLines } : {}) };
  });
  if (Object.keys(amounts).length) throw new Error("Unexpected add-on price confirmation; configure pricing in Finance");
  if (quantities && Object.keys(quantities).some(id => !ids.has(id))) throw new Error("Unexpected item quantities");
  return { baseSubtotal: decimalMoney(baseMinor), addOnTotal: decimalMoney(total), subtotal: decimalMoney(baseMinor + total), currency, lines };
}
