/** Category averages are estimates, never physical measurements or vehicle fit. */
export const INVENTORY_LOAD_METHODOLOGY = "configured-category-load-v2" as const;

/** Strip untrusted AI/client measurements at capture boundaries, not staff fit dimensions. */
export function captureInventoryItem(item: any) {
  return { name: item.name ?? item.itemName, room: item.room, category: item.category,
    quantity: item.quantity, ...(item.notes != null ? { notes: item.notes } : {}) };
}

/** Calculators must not price a partial sum or invent missing category values. */
export function completeInventoryLoad(items: any[], categories: LoadCategory[], calculatedAt = new Date().toISOString()) {
  const load = estimateInventoryLoad(items.map(item => ({ ...item, itemName: item.itemName ?? item.name })),
    categories, calculatedAt, "saved");
  if (!load.weightComplete || !load.volumeComplete || load.weightKg === null || load.volumeM3 === null) {
    throw Object.assign(new Error("Faltan peso o volumen configurados para el inventario. Revisa las categorías antes de calcular."),
      { code: "ESTIMATE_LOAD_UNAVAILABLE", status: 409, inventoryLoad: load });
  }
  return { inventoryLoad: load, totalWeight: load.weightKg!, totalVolume: load.volumeM3! };
}

export type LoadInventoryItem = {
  itemName: string; quantity?: number | null; category?: string | null;
  room?: string | null; notes?: string | null;
};
export type LoadCategory = {
  key: string; avgWeightKg?: unknown; avgVolumeM3?: unknown;
};
export type InventoryLoad = {
  version: 1;
  inventoryKey: string;
  source: "configured_category_estimates";
  basis: "current" | "saved";
  calculatedAt: string | null;
  totalUnits: number;
  invalidQuantityRows: number;
  volumeM3: number | null;
  weightKg: number | null;
  volumeComplete: boolean;
  weightComplete: boolean;
  rows: Array<{
    index: number; category: string | null; quantity: number | null;
    unitVolumeM3: number | null; unitWeightKg: number | null;
    volumeM3: number | null; weightKg: number | null;
  }>;
};
export function positiveLoadNumber(value: unknown): number | null {
  if ((typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}
export function inventoryLoadKey(items: LoadInventoryItem[]): string {
  // Deliberately exclude database IDs: capture and persisted rows use different IDs.
  return JSON.stringify(items.map(item => [
    item.itemName, item.quantity ?? null, item.category ?? null,
    item.room ?? null, item.notes ?? null,
  ]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
}
export function estimateInventoryLoad(
  items: LoadInventoryItem[], categories: LoadCategory[], calculatedAt: string | null = null,
  basis: InventoryLoad["basis"] = "current",
): InventoryLoad {
  const byKey = new Map(categories.map(category => [category.key, category]));
  const rows = items.map((item, index) => {
    const quantity = Number.isSafeInteger(item.quantity) && Number(item.quantity) > 0 ? Number(item.quantity) : null;
    // No name matching, "other" substitution or 20 kg / .5 m³ default.
    const category = item.category ? byKey.get(item.category) : undefined;
    const unitVolumeM3 = positiveLoadNumber(category?.avgVolumeM3);
    const unitWeightKg = positiveLoadNumber(category?.avgWeightKg);
    return { index, category: category?.key ?? null, quantity, unitVolumeM3, unitWeightKg,
      volumeM3: quantity && unitVolumeM3 ? positiveLoadNumber(quantity * unitVolumeM3) : null,
      weightKg: quantity && unitWeightKg ? positiveLoadNumber(quantity * unitWeightKg) : null };
  });
  const sum = (key: "volumeM3" | "weightKg") => {
    const values = rows.flatMap(row => row[key] === null ? [] : [row[key]!]);
    return values.length ? positiveLoadNumber(values.reduce((total, value) => total + value, 0)) : null;
  };
  return { version: 1, inventoryKey: inventoryLoadKey(items), source: "configured_category_estimates",
    basis, calculatedAt, totalUnits: rows.reduce((total, row) => total + (row.quantity ?? 0), 0),
    invalidQuantityRows: rows.filter(row => row.quantity === null).length,
    volumeM3: sum("volumeM3"), weightKg: sum("weightKg"),
    volumeComplete: rows.length > 0 && rows.every(row => row.volumeM3 !== null),
    weightComplete: rows.length > 0 && rows.every(row => row.weightKg !== null), rows };
}

/** A snapshot is usable only for the same inventory and with internally consistent totals. */
export function savedInventoryLoad(value: unknown, items: LoadInventoryItem[]): InventoryLoad | null {
  const saved = value as InventoryLoad | undefined;
  if (!saved || saved.version !== 1 || saved.source !== "configured_category_estimates" ||
    saved.inventoryKey !== inventoryLoadKey(items) || !Array.isArray(saved.rows) ||
    saved.rows.length !== items.length || !saved.calculatedAt ||
    !Number.isFinite(Date.parse(saved.calculatedAt))) return null;
  if (new Set(saved.rows.map(row => row?.index)).size !== items.length) return null;
  // Rebuild, rather than trusting arbitrary totals or completeness flags in JSON.
  const categories: LoadCategory[] = [];
  for (const row of saved.rows) {
    if (!row || !Number.isSafeInteger(row.index) || !items[row.index] ||
      (row.category !== null && !items.some(item => item.category === row.category))) return null;
    // The fingerprint is order independent. Category evidence must survive a
    // harmless database row reordering; rebuild row totals in the current order.
    if (row.category) {
      const previous = categories.find(category => category.key === row.category);
      if (previous && (previous.avgVolumeM3 !== row.unitVolumeM3 || previous.avgWeightKg !== row.unitWeightKg)) return null;
      categories.push({ key: row.category, avgVolumeM3: row.unitVolumeM3, avgWeightKg: row.unitWeightKg });
    }
  }
  return estimateInventoryLoad(items, categories, saved.calculatedAt, "saved");
}
