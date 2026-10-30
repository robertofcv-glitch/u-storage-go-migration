import { positiveStorageMeasurement } from "./existingStorageAssessment";

/** Display-only comparison, independent of inventory, rental authority and truck rules. */
export function compareStorageUnits(origin: { area?: unknown; height?: unknown },
  destination: { area?: unknown; height?: unknown }) {
  const originArea = positiveStorageMeasurement(origin.area);
  const destinationArea = positiveStorageMeasurement(destination.area);
  const originHeight = positiveStorageMeasurement(origin.height);
  const destinationHeight = positiveStorageMeasurement(destination.height);
  const volume = (area: number | null, height: number | null) =>
    area !== null && height !== null && Number.isFinite(area * height) ? area * height : null;
  const originVolume = volume(originArea, originHeight);
  const destinationVolume = volume(destinationArea, destinationHeight);
  const compare = (from: number | null, to: number | null) => {
    if (from === null || to === null) return { difference: null, relation: "unknown" as const };
    const delta = to - from;
    const equal = Math.abs(delta) <= Number.EPSILON * 8 * Math.max(from, to);
    return { difference: equal ? 0 : Math.abs(delta),
      relation: equal ? "equal" as const : delta > 0 ? "larger" as const : "smaller" as const };
  };
  return { originArea, destinationArea, originHeight, destinationHeight, originVolume, destinationVolume,
    area: compare(originArea, destinationArea), volume: compare(originVolume, destinationVolume) };
}
