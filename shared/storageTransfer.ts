import type { StorageBranchSnapshot } from "./storageMoveContext";
import { positiveStorageMeasurement } from "./existingStorageAssessment";

/** Optional extension of the existing nullable branch snapshot; never infer a second endpoint. */
export type StorageTransfer = {
  origin: StorageBranchSnapshot;
  destination: StorageBranchSnapshot;
  originAreaM2: number | null;
  originHeightM: number | null;
};

export function storageTransfer(snapshot: unknown): StorageTransfer | null {
  const value = (snapshot as { transfer?: StorageTransfer } | null)?.transfer;
  return value?.origin?.id && value?.destination?.id ? value : null;
}

export function transferOriginMeasurements(snapshot: unknown) {
  const transfer = storageTransfer(snapshot);
  const evidence = (snapshot as { originEvidence?: { areaM2?: unknown; heightM?: unknown } } | null)?.originEvidence;
  return {
    storageOriginAreaM2: positiveStorageMeasurement(transfer?.originAreaM2 ?? evidence?.areaM2)?.toString() ?? null,
    storageOriginHeightM: positiveStorageMeasurement(transfer?.originHeightM ?? evidence?.heightM)?.toString() ?? null,
  };
}
