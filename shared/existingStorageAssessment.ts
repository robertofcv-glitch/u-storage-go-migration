/** Area is always floor area in m²; height is an operator estimate, not a contract lookup. */
export function positiveStorageMeasurement(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  // Accept a decimal comma on either keyboard without interpreting grouping.
  const number = typeof value === "string" && /^\s*\d+,\d+\s*$/.test(value)
    ? Number(value.replace(",", ".")) : Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export type ReportedStorageSize = { usableSizeM2?: unknown; heightM?: unknown; capacityM3?: unknown };

/** Normalize representation noise only; distinct usable heights/capacities remain choices. */
export function normalizeReportedStorageSizes(options: ReportedStorageSize[]) {
  const seen = new Set<string>();
  const canonical = (value: unknown) => {
    const parsed = positiveStorageMeasurement(value);
    return parsed === null ? null : Number(parsed.toPrecision(12));
  };
  return options.flatMap(option => {
    const usableSizeM2 = canonical(option.usableSizeM2);
    if (usableSizeM2 === null) return [];
    const capacityM3 = canonical(option.capacityM3);
    const heightM = canonical(option.heightM) ?? canonical(capacityM3 === null ? null : capacityM3 / usableSizeM2);
    const capacity = capacityM3 ?? canonical(heightM === null ? null : usableSizeM2 * heightM);
    const key = `${usableSizeM2}|${heightM}|${capacity}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ usableSizeM2, heightM, capacityM3: capacity }];
  }).sort((a, b) => a.usableSizeM2 - b.usableSizeM2 || (a.heightM ?? 0) - (b.heightM ?? 0)
    || (a.capacityM3 ?? 0) - (b.capacityM3 ?? 0));
}

// Conservative display prompts only, never commercial or truck-capacity rules.
export const STORAGE_NEAR_CAPACITY_RATIO = 0.85;
export const STORAGE_LOW_MOVEOUT_RATIO = 0.25;

export function assessExistingStorage(area: unknown, height: unknown, volume: unknown,
  direction: "into_storage" | "out_of_storage" = "into_storage") {
  const areaM2 = positiveStorageMeasurement(area);
  const heightM = positiveStorageMeasurement(height);
  const inventoryM3 = positiveStorageMeasurement(volume);
  const product = areaM2 && heightM ? areaM2 * heightM : null;
  const capacityM3 = product && Number.isFinite(product) ? product : null;
  if (!capacityM3 || !inventoryM3) {
    return { status: "unknown" as const, tone: "yellow" as const,
      reason: !areaM2 ? "missing_area" as const : !heightM ? "missing_height" as const
        : !capacityM3 ? "missing_capacity" as const : "missing_inventory" as const,
      capacityM3, inventoryM3, ratio: null };
  }
  const ratio = inventoryM3 / capacityM3;
  // Ignore only machine arithmetic noise, not meaningful excess capacity.
  const epsilon = Number.EPSILON * 8;
  const exceeds = inventoryM3 - capacityM3 > epsilon * Math.max(inventoryM3, capacityM3);
  const reason = exceeds ? "above_capacity" as const
    : direction === "into_storage" && ratio >= STORAGE_NEAR_CAPACITY_RATIO - epsilon ? "near_capacity" as const
    : direction === "out_of_storage" && ratio < STORAGE_LOW_MOVEOUT_RATIO - epsilon ? "low_inventory" as const
    : "within" as const;
  return { status: exceeds ? "insufficient" as const : "estimated_fit" as const,
    tone: reason === "above_capacity" ? "red" as const : reason === "within" ? "green" as const : "yellow" as const,
    reason, capacityM3, inventoryM3, ratio };
}

export function validAssistedStorageDecision(quote: {
  storageMoveType?: string | null;
  storageContractStatus?: string | null;
  storageExistingAreaM2?: unknown;
  storageExistingHeightM?: unknown;
}) {
  if (quote.storageMoveType !== "into_storage") return true;
  if (quote.storageContractStatus === "needs_unit") return true;
  return quote.storageContractStatus === "existing"
    && positiveStorageMeasurement(quote.storageExistingAreaM2) !== null
    && positiveStorageMeasurement(quote.storageExistingHeightM) !== null;
}
