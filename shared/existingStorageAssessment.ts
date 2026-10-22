/** Area is always floor area in m²; height is an operator estimate, not a contract lookup. */
export function positiveStorageMeasurement(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function assessExistingStorage(area: unknown, height: unknown, volume: unknown) {
  const areaM2 = positiveStorageMeasurement(area);
  const heightM = positiveStorageMeasurement(height);
  const inventoryM3 = positiveStorageMeasurement(volume);
  const capacityM3 = areaM2 && heightM ? areaM2 * heightM : null;
  if (!capacityM3 || !Number.isFinite(capacityM3) || !inventoryM3) {
    return { status: "unknown" as const, capacityM3: null, inventoryM3 };
  }
  return { status: inventoryM3 <= capacityM3 ? "estimated_fit" as const : "insufficient" as const, capacityM3, inventoryM3 };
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
