import { sql } from "drizzle-orm";
import { db, pool } from "../db";
import { binaryHash, binaryKey, legacyBinary, verifiedBinaryRead, type PrivateBinaryStore, type BinaryReference } from "./dossierBinaryStore";

let approvedStore: PrivateBinaryStore | undefined;
let writesEnabled = false;
/** Composition-root opt-in, deliberately not invoked by application startup.
 * Deployment/provider/target approval must precede this call. */
export function configureApprovedDossierStore(store: PrivateBinaryStore, approval: { target: string; approved: true }) {
  if (approval.approved !== true || approval.target !== store.target) throw new Error("Private target approval mismatch");
  if (approvedStore && approvedStore.target !== store.target) throw new Error("Retire existing storage configuration before changing targets");
  approvedStore = store;
  writesEnabled = true;
}
/** Roll back only new writes; keep the reader for already committed objects. */
export function pauseDossierObjectWrites() { writesEnabled = false; }
export function configuredDossierStore() { return writesEnabled ? approvedStore : undefined; }
export function approvedDossierReader() { return approvedStore; }

export async function stagePrivateDossierBinary(ref: BinaryReference, bytes: Buffer, fingerprint: string, heavy = false) {
  const store = approvedStore;
  if (!store || store.target !== ref.target || binaryKey(ref) !== ref.key ||
    binaryHash(bytes) !== ref.sha256 || bytes.length !== ref.size) throw new Error("Binary staging mismatch");
  // Independent durable intent survives rollback of source + activity transaction.
  // An uncertain write is never redirected to another store or a different key.
  await pool.query(`INSERT INTO dossier_binary_objects
    (quote_id,source,source_id,target,object_key,byte_size,sha256,fingerprint)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (source,source_id) DO NOTHING`,
    [ref.quoteId, ref.source, ref.sourceId, ref.target, ref.key, ref.size, ref.sha256, fingerprint]);
  const row = (await pool.query(`SELECT * FROM dossier_binary_objects WHERE source=$1 AND source_id=$2`,
    [ref.source, ref.sourceId])).rows[0];
  if (!row || row.target !== ref.target || row.object_key !== ref.key || row.sha256 !== ref.sha256 || row.byte_size !== ref.size || row.fingerprint !== fingerprint)
    throw new Error("Existing binary intent conflicts with retry");
  if (heavy) {
    // Short independent lease excludes approved orphan cleanup during provider IO.
    // Never hold a database transaction/quote lock while a heavy PUT is running.
    const leased = await pool.query(`UPDATE dossier_binary_objects SET upload_lease_until=now()+interval '15 minutes'
      WHERE source=$1 AND source_id=$2 AND sha256=$3 RETURNING source_id`, [ref.source, ref.sourceId, ref.sha256]);
    if (leased.rows.length !== 1) throw new Error("Private upload intent retired; retry same identity");
  }
  await store.putIfAbsent(ref.key, bytes);
  await verifiedBinaryRead(store, ref);
}
export async function commitPrivateDossierBinary(tx: any, ref: BinaryReference) {
  const result = await tx.execute(sql`update dossier_binary_objects set state='committed'
    where quote_id=${ref.quoteId} and source=${ref.source} and source_id=${ref.sourceId}
    and target=${ref.target} and object_key=${ref.key} and sha256=${ref.sha256} returning source_id`);
  if (result.rows.length !== 1) throw new Error("Private binary intent missing");
}
/** Call only after the existing source-level authorization and source existence check.
 * No mapping = legacy source. A failed mapped read never falls back to old bytes. */
export async function readDossierBinary(input: {
  quoteId: string; source: string; sourceId: string; legacyData: string | null | undefined;
}) {
  const ready = await db.execute(sql`select to_regclass('public.dossier_binary_objects') is not null as ready`);
  const row: any = ready.rows[0]?.ready ? (await db.execute(sql`select * from dossier_binary_objects
    where quote_id=${input.quoteId} and source=${input.source} and source_id=${input.sourceId}`)).rows[0] : null;
  if (!row) return input.legacyData ? legacyBinary(input.legacyData) : null;
  if (row.state !== "committed" || !approvedStore) throw new Error("Private object is not available in the approved store");
  return verifiedBinaryRead(approvedStore, { quoteId: input.quoteId, source: input.source, sourceId: input.sourceId,
    variant: "original", target: row.target, key: row.object_key, size: row.byte_size, sha256: row.sha256 });
}
