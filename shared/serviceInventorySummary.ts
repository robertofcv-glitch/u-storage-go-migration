import { estimateInventoryLoad, positiveLoadNumber, type LoadInventoryItem, type LoadCategory } from "./inventoryLoad";
import { buildSizeConstraint, fleetLabel, selectSingleTypeFleet, sizeInventoryRows } from "./truckSizeConstraint";
import type { CategoryDimensionRow, TruckDimensionRow } from "./vehicleFit";
import { dimensionValue } from "./catalogDimensions";
import type { InventoryDimensionRow } from "./vehicleFit";

/** Draft-only estimates. Never reads or modifies the accepted quote or a saved offer. */
export function serviceInventorySummary(
  items: Array<LoadInventoryItem & InventoryDimensionRow>, categories: Array<LoadCategory & CategoryDimensionRow>,
  truckTypes: Array<TruckDimensionRow & {
    capacityKg?: unknown; capacityM3?: unknown; usableVolumeFactor?: unknown; isActive?: boolean; nameEs?: string | null;
  }>,
) {
  const load = estimateInventoryLoad(items, categories);
  // Match operational capacity checks: staff measurements may increase volume,
  // never shrink category volume. Full measurements can fill unknown volume.
  let volume = 0;
  let complete = items.length > 0;
  for (const [index, item] of items.entries()) {
    const sides = [item.measuredLengthM, item.measuredWidthM, item.measuredHeightM].map(dimensionValue);
    const quantity = load.rows[index]?.quantity;
    const measured = quantity !== null && quantity !== undefined && sides.every(side => side !== null)
      ? sides[0]! * sides[1]! * sides[2]! * quantity : null;
    const estimated = load.rows[index]?.volumeM3 ?? null;
    if (estimated === null && measured === null) complete = false;
    volume += Math.max(estimated ?? 0, measured ?? 0);
  }
  load.volumeComplete = complete;
  load.volumeM3 = volume > 0 ? volume : null;
  const trucks = truckTypes.filter(row => row.isActive !== false).flatMap(row => {
    const capacityKg = positiveLoadNumber(row.capacityKg);
    const volume = positiveLoadNumber(row.capacityM3);
    const factor = positiveLoadNumber(row.usableVolumeFactor);
    if (!capacityKg || !volume || !factor) return [];
    return [{ truckTypeId: row.id, name: row.name || row.id, nameEs: row.nameEs,
      capacityKg, weightCapacity: capacityKg, usableVolume: volume * factor }];
  });
  const size = buildSizeConstraint(sizeInventoryRows(items, true), categories, trucks, truckTypes);
  const selection = load.weightComplete && load.volumeComplete
    ? selectSingleTypeFleet(trucks, { weight: load.weightKg!, volume: load.volumeM3! }, size)
    : null;
  // Even with incomplete category totals, show known oversized geometry. This
  // compares dimensions only; it does not invent missing capacity or a quote.
  const anchors = size.anchors()[0] || (size.largest ? [size.largest] : null);
  const sizeConstraint = selection ? size.explain(selection.fleet, selection.unconstrained)
    : anchors ? size.explain(anchors, null) : null;
  return {
    load, sizeConstraint,
    truckLabel: selection ? fleetLabel(selection.fleet) : null,
    truckCount: selection?.fleet.length ?? null,
  };
}
