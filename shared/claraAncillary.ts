import { z } from "zod";
import { addOnQuantitiesInput, hasAncillaryPrice, type AncillaryService, type AncillaryQuantities } from "./ancillaryServices";

export const claraAncillaryStateInput = z.object({
  ids: z.array(z.string().min(1).max(100)).max(100),
  quantities: addOnQuantitiesInput,
  revision: z.number().int().nonnegative().optional(),
}).strict();
export type ClaraAncillaryState = z.infer<typeof claraAncillaryStateInput>;
export const claraAncillaryChangesInput = z.array(z.object({
  serviceId: z.string().min(1).max(100),
  action: z.enum(["select", "remove"]),
  // Exact quotation from THIS customer's message, not older chat history.
  consent: z.string().min(1).max(2000),
  itemQuantities: z.record(z.string().min(1).max(100), z.number().int().min(1).max(9999))
    .refine(v => Object.keys(v).length <= 100).optional(),
}).strict()).max(100);
export type ClaraAncillaryChange = z.infer<typeof claraAncillaryChangesInput>[number];

/** One eligibility rule for current customer options; compatibility defaults are not offers. */
export function customerAncillaryChoices(catalog: { ready: boolean; addOns: AncillaryService[] }, currency?: string) {
  return catalog.ready ? catalog.addOns.filter(s => s.active && s.customerVisible && !s.retired &&
    hasAncillaryPrice(s) && (!currency || s.currency === currency))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id)) : [];
}

/** Compare each affected service against the request snapshot; late replies cannot undo manual edits. */
export function applyClaraAncillaryChanges(current: ClaraAncillaryState, before: ClaraAncillaryState, changes: ClaraAncillaryChange[]): ClaraAncillaryState {
  if (current.revision !== before.revision) return current;
  let ids = [...new Set(current.ids)];
  const quantities: AncillaryQuantities = { ...current.quantities };
  for (const change of changes) {
    const id = change.serviceId;
    if (current.ids.includes(id) !== before.ids.includes(id) ||
      JSON.stringify(current.quantities[id] || {}) !== JSON.stringify(before.quantities[id] || {})) continue;
    if (change.action === "remove") {
      ids = ids.filter(value => value !== id);
      delete quantities[id];
    } else {
      if (!ids.includes(id)) ids.push(id);
      // Omitted details are incomplete, not invented. Preserve existing details on a redundant acceptance.
      if (change.itemQuantities !== undefined) {
        if (Object.keys(change.itemQuantities).length) quantities[id] = change.itemQuantities;
        else delete quantities[id];
      }
    }
  }
  return { ids, quantities };
}
