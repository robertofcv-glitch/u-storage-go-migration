import { truckTypes } from "@shared/schema";
import type { CategoryDimensionRow, TruckDimensionRow } from "@shared/vehicleFit";
import { buildSizeConstraint, sizeInventoryRows, type SizeTruck } from "@shared/truckSizeConstraint";
import { db } from "../db";

/** Cargo and door dimensions for every truck type (pricing rows carry only ids). */
export async function loadTruckDimensionRows(tx: any = db): Promise<TruckDimensionRow[]> {
  return tx.select({
    id: truckTypes.id, name: truckTypes.name, nameEs: truckTypes.nameEs,
    cargoLengthM: truckTypes.cargoLengthM, cargoWidthM: truckTypes.cargoWidthM, cargoHeightM: truckTypes.cargoHeightM,
    doorWidthM: truckTypes.doorWidthM, doorHeightM: truckTypes.doorHeightM,
  }).from(truckTypes);
}

/**
 * Size constraint for one quote calculation. `staffMeasured` is true only for
 * saved inventory rows, where real measurements are staff-entered; request
 * inventory from customers or chat never supplies measurements.
 */
export async function quoteSizeConstraint<T extends SizeTruck>(
  items: any[], categories: CategoryDimensionRow[], trucks: T[], options: { staffMeasured?: boolean; tx?: any } = {},
) {
  const rows = await loadTruckDimensionRows(options.tx ?? db);
  return buildSizeConstraint(sizeInventoryRows(items, options.staffMeasured === true), categories, trucks, rows);
}
