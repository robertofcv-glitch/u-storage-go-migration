import { binaryHash, binaryKey, verifiedBinaryRead, type BinaryIdentity, type BinaryReference, type PrivateBinaryStore } from "./dossierBinaryStore";

export type CopyRecord = BinaryReference & { verifiedAt: string };
/** Checkpoints must be durably committed by the caller (transaction or atomic file replace).
 * No read routing changes, deletes, provenance edits or outbound document regeneration. */
export async function copyDossierBinary(input: {
  identity: BinaryIdentity;
  readOriginal: () => Promise<Buffer>;
  store: PrivateBinaryStore;
  mode: "dry-run" | "copy-verify";
  checkpoint?: CopyRecord;
  expectedIntegrity?: { size: number; sha256: string };
  saveCheckpoint: (record: CopyRecord) => Promise<void>;
}) {
  const bytes = await input.readOriginal();
  const ref: BinaryReference = { ...input.identity, target: input.store.target, key: binaryKey(input.identity),
    size: bytes.length, sha256: binaryHash(bytes) };
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error("Original outside migration byte limit");
  if (input.expectedIntegrity && (input.expectedIntegrity.size !== ref.size || input.expectedIntegrity.sha256 !== ref.sha256))
    throw new Error("Original differs from recorded integrity evidence");
  if (input.checkpoint && ["target", "key", "size", "sha256"].some(key =>
    input.checkpoint![key as keyof CopyRecord] !== ref[key as keyof BinaryReference]))
    throw new Error("Migration source/target drift; stop and review");
  if (input.mode === "dry-run") return { ...ref, copied: false };
  // Even a completed checkpoint is reverified; never trust metadata alone.
  if (!input.checkpoint) await input.store.putIfAbsent(ref.key, bytes);
  await verifiedBinaryRead(input.store, ref);
  await input.saveCheckpoint({ ...ref, verifiedAt: new Date().toISOString() });
  return { ...ref, copied: true };
}

/** Cleanup is deliberately inventory-only until retention/target approval.
 * Even abandoned candidates are never deleted by this task. An uncertain write
 * remains recoverable using its stable source key and a subsequent hash check. */
export function orphanCandidates(records: Array<{
  key: string; createdAt: number; leaseUntil: number; committed: boolean; referenced: boolean; uncertain: boolean;
}>, now: number) {
  return records.filter(row => !row.committed && !row.referenced && !row.uncertain &&
    row.leaseUntil < now && row.createdAt < now - 7 * 86400_000).map(row => row.key);
}
