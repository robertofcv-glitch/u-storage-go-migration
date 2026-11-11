import { inventoryLoadKey, type InventoryLoad, type LoadInventoryItem } from "./inventoryLoad";
import { assessExistingStorage, normalizeReportedStorageSizes, positiveStorageMeasurement } from "./existingStorageAssessment";
import { getStorageMoveContext, type StorageMoveQuoteLike } from "./storageMoveContext";
import { storageTransfer } from "./storageTransfer";

export type ReviewInventorySource = StorageMoveQuoteLike & {
  inventoryItems?: LoadInventoryItem[];
  inventoryLoad?: InventoryLoad | null;
  storageContractStatus?: string | null;
  storageExistingAreaM2?: unknown;
  storageExistingHeightM?: unknown;
  storageSelectedUnitSnapshot?: Record<string, unknown> | null;
};

/** Display saved evidence only; never use customer estimates or truck requirements. */
export function reviewInventorySummary(quote?: ReviewInventorySource) {
  const items = quote?.inventoryItems;
  const quantities = items?.map(item =>
    Number.isSafeInteger(item.quantity) && Number(item.quantity) > 0 ? Number(item.quantity) : null);
  const load = items && quote?.inventoryLoad?.inventoryKey === inventoryLoadKey(items)
    ? quote.inventoryLoad : null;
  const measurement = (value: number | null | undefined, complete?: boolean) => ({
    value: typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null,
    complete: complete === true,
  });
  const weight = measurement(load?.weightKg, load?.weightComplete);
  const volume = measurement(load?.volumeM3, load?.volumeComplete);
  const context = getStorageMoveContext(quote || {});
  const transfer = storageTransfer(quote?.storageBranchSnapshot);
  const destinationRelevant = context.direction === "into_storage" || !!transfer;
  let destination = null;
  if (destinationRelevant) {
    const branch = context.destinationBranch || (context.direction === "into_storage" ? context.branch : null);
    const existing = quote?.storageContractStatus === "existing";
    const unit = quote?.storageSelectedUnitSnapshot;
    // A saved selection for a different branch must not make a positive claim.
    const selectedMatches = !!unit && !!branch?.googlePlaceId
      && unit.branchGooglePlaceId === branch.googlePlaceId;
    const size = selectedMatches ? normalizeReportedStorageSizes([unit!])[0] : undefined;
    const area = existing ? positiveStorageMeasurement(quote?.storageExistingAreaM2) : size?.usableSizeM2 ?? null;
    const height = existing ? positiveStorageMeasurement(quote?.storageExistingHeightM)
      : size?.capacityM3 && area ? size.capacityM3 / area : size?.heightM ?? null;
    const result = assessExistingStorage(area, height,
      volume.complete && !quantities?.includes(null) ? volume.value : null, "into_storage");
    destination = {
      existing, branchName: branch?.name ?? null, areaM2: area, heightM: height,
      code: !existing && selectedMatches && typeof unit?.code === "string" ? unit.code : null,
      ...result,
    };
  }
  return {
    articles: quantities ? quantities.reduce<number>((total, quantity) => total + (quantity ?? 0), 0) : null,
    articlesPartial: quantities?.includes(null) ?? false,
    weight, volume, destination,
  };
}

export type ReviewInventorySummaryData = ReturnType<typeof reviewInventorySummary>;
