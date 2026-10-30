import { sql } from "drizzle-orm";
import type { Quote, ExistingStorageMetadata } from "@shared/schema";
import { db } from "../db";
import { AssistedDraftError } from "./assistedDraftClosure";
import { transferOriginMeasurements } from "@shared/storageTransfer";

const fields = {
  storageExistingAreaM2: "storage_existing_area_m2",
  storageExistingHeightM: "storage_existing_height_m",
} as const;

/** Capability only: never install the separately approved storage migration. */
type MetadataDatabase = Pick<typeof db, "execute">;
export async function existingStorageMeasurementsReady(database: MetadataDatabase = db): Promise<boolean> {
  const result = await database.execute(sql`SELECT count(*)::int AS count
    FROM information_schema.columns WHERE table_schema='public' AND table_name='quotes'
    AND column_name IN ('storage_existing_area_m2', 'storage_existing_height_m')`);
  return result.rows[0]?.count === 2;
}

export async function readExistingStorageMetadata(quote: Quote, database: MetadataDatabase = db): Promise<Quote> {
  quote = { ...quote, ...transferOriginMeasurements(quote.storageBranchSnapshot) };
  if (!await existingStorageMeasurementsReady(database)) {
    return { ...quote, storageExistingMeasurementsAvailable: false };
  }
  const result = await database.execute(sql`SELECT storage_existing_area_m2::text AS area,
    storage_existing_height_m::text AS height FROM quotes WHERE id=${quote.id}`);
  if (!result.rows.length) throw new Error("Quote metadata row unavailable");
  return { ...quote, storageExistingMeasurementsAvailable: true,
    storageExistingAreaM2: result.rows[0].area as string | null,
    storageExistingHeightM: result.rows[0].height as string | null };
}

export function splitExistingStorageMetadata<T extends object>(input: T) {
  const { storageExistingAreaM2, storageExistingHeightM, storageOriginAreaM2: _originArea,
    storageOriginHeightM: _originHeight, storageExistingMeasurementsAvailable: _availability, ...base } =
    input as T & ExistingStorageMetadata;
  return { base, metadata: { storageExistingAreaM2, storageExistingHeightM } };
}

export async function writeExistingStorageMetadata(id: string, metadata: ExistingStorageMetadata, database: MetadataDatabase = db) {
  const entries = Object.entries(fields).filter(([key]) => metadata[key as keyof typeof fields] !== undefined);
  if (!entries.length) return;
  if (!await existingStorageMeasurementsReady(database)) {
    // Internal resets/nulls are harmless on a schema with nothing to clear.
    // Actual entered measurements must never be acknowledged as saved.
    if (entries.some(([key]) => metadata[key as keyof typeof fields] !== null)) {
      throw new AssistedDraftError("STORAGE_MEASUREMENTS_UNAVAILABLE", 503,
        "Existing-bodega measurements cannot be saved until their separately approved schema rollout. Nothing changed.");
    }
    return;
  }
  await database.execute(sql`UPDATE quotes SET ${sql.join(entries.map(([key, column]) =>
    sql`${sql.identifier(column)}=${metadata[key as keyof typeof fields]}`), sql`, `)} WHERE id=${id}`);
}
