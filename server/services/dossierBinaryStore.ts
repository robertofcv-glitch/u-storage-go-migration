import { createHash } from "node:crypto";

export const binaryHash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export type BinaryIdentity = { quoteId: string; source: string; sourceId: string; variant: "original" | "thumbnail-v1" };
export type BinaryReference = BinaryIdentity & { target: string; key: string; size: number; sha256: string };
export interface PrivateBinaryStore {
  readonly target: string;
  read(key: string): Promise<Buffer | null>;
  /** Must never overwrite existing bytes, including after an uncertain response. */
  putIfAbsent(key: string, bytes: Buffer): Promise<void>;
  /** Optional: provider must enforce an immutable object-version precondition. */
  deleteVerified?(key: string, sha256: string): Promise<void>;
}
const MAX_BINARY = 50 * 1024 * 1024;
export function binaryKey(identity: BinaryIdentity) {
  // Source-level namespaces, not content-addressed cross-customer deduplication.
  return ["dossier-v1", identity.quoteId, identity.source, identity.sourceId, identity.variant]
    .map(part => {
      if (!/^[\w-]{1,150}$/.test(part)) throw new Error("Invalid private binary identity");
      return part;
    }).join("/");
}
export function legacyBinary(data: string): Buffer {
  const bytes = Buffer.from(data, "base64");
  return bytes;
}
export function legacyBinaryData(bytes: Buffer): string {
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error("Binary size exceeds limit");
  return bytes.toString("base64");
}
export async function verifiedBinaryRead(store: PrivateBinaryStore, ref: BinaryReference) {
  if (store.target !== ref.target || binaryKey(ref) !== ref.key) throw new Error("Binary target mismatch");
  const bytes = await store.read(ref.key);
  if (!bytes || bytes.length !== ref.size || binaryHash(bytes) !== ref.sha256)
    throw new Error("Private binary integrity check failed");
  return bytes;
}

/**
 * Explicitly constructed only after target approval. No environment auto-detection,
 * public URLs, credential discovery, store fallback or production registration.
 * A provider signer supplies a short-lived server-only GET/conditional PUT request
 * (R2 S3 If-None-Match:* or GCS ifGenerationMatch=0).
 */
export function privateHttpStore(config: {
  approvedTarget: string;
  sign: (key: string, method: "GET" | "PUT" | "DELETE") => Promise<{ url: string; headers?: Record<string, string> }>;
  fetcher?: typeof fetch;
}): PrivateBinaryStore {
  if (!config.approvedTarget.trim()) throw new Error("Approved private target required");
  const fetcher = config.fetcher || fetch;
  async function request(key: string, method: "GET" | "PUT" | "DELETE", bytes?: Buffer) {
    if (!/^dossier-v1\/[\w/-]+$/.test(key)) throw new Error("Invalid object key");
    const signed = await config.sign(key, method);
    if (new URL(signed.url).protocol !== "https:") throw new Error("Private storage requires HTTPS");
    if (method === "DELETE" && !Object.keys(signed.headers || {}).some(header => header.toLowerCase() === "if-match"))
      throw new Error("Conditional object version required for deletion");
    return fetcher(signed.url, { method, redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { ...signed.headers, ...(method === "PUT" ? { "If-None-Match": "*", "Content-Type": "application/octet-stream" } : {}) },
      ...(bytes ? { body: new Uint8Array(bytes) } : {}) });
  }
  const store: PrivateBinaryStore = {
    target: config.approvedTarget,
    async read(key) {
      const response = await request(key, "GET");
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("Private storage read failed");
      if (Number(response.headers.get("content-length")) > MAX_BINARY) throw new Error("Object exceeds binary limit");
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Missing private object body");
      const chunks: Buffer[] = []; let size = 0;
      try {
        while (true) {
          const next = await reader.read(); if (next.done) break;
          size += next.value.byteLength;
          if (size > MAX_BINARY) throw new Error("Object exceeds binary limit");
          chunks.push(Buffer.from(next.value));
        }
      } finally { await reader.cancel().catch(() => undefined); }
      return Buffer.concat(chunks);
    },
    async putIfAbsent(key, bytes) {
      if (!bytes.length || bytes.length > MAX_BINARY) throw new Error("Object exceeds binary limit");
      // Reconcile uncertain prior attempts before writing, never fall back to DB.
      const existing = await store.read(key);
      if (existing) {
        if (binaryHash(existing) !== binaryHash(bytes)) throw new Error("Object identity conflict");
        return;
      }
      const response = await request(key, "PUT", bytes);
      if (!response.ok && response.status !== 412) throw new Error("Private write uncertain; retry same identity");
      const persisted = await store.read(key);
      if (!persisted || persisted.length !== bytes.length || binaryHash(persisted) !== binaryHash(bytes))
        throw new Error("Private write verification failed");
    },
    async deleteVerified(key, sha256) {
      // Signer must bind If-Match to the exact version just verified, never '*'.
      const signed = await config.sign(key, "DELETE");
      const match = Object.entries(signed.headers || {}).find(([header]) => header.toLowerCase() === "if-match")?.[1];
      if (!match || match === "*") throw new Error("Conditional object version required for deletion");
      if (new URL(signed.url).protocol !== "https:") throw new Error("Private storage requires HTTPS");
      // Recheck the signer-bound version with the same condition before deletion.
      const read = await config.sign(key, "GET");
      if (new URL(read.url).protocol !== "https:") throw new Error("Private storage requires HTTPS");
      const current = await fetcher(read.url, { redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { ...read.headers, "If-Match": match } });
      if (current.status === 404) return;
      if (!current.ok || current.headers.get("etag") !== match) throw new Error("Object version changed");
      const reader = current.body?.getReader();
      if (!reader) throw new Error("Missing orphan body");
      const chunks: Buffer[] = []; let size = 0;
      try {
        while (true) {
          const next = await reader.read(); if (next.done) break;
          size += next.value.byteLength;
          if (size > MAX_BINARY) throw new Error("Orphan exceeds size limit");
          chunks.push(Buffer.from(next.value));
        }
      } finally { await reader.cancel().catch(() => undefined); }
      if (binaryHash(Buffer.concat(chunks)) !== sha256) throw new Error("Orphan integrity mismatch");
      const response = await fetcher(signed.url, { method: "DELETE", redirect: "error",
        signal: AbortSignal.timeout(30_000), headers: signed.headers });
      if (!response.ok && response.status !== 404) throw new Error("Conditional orphan removal failed");
    },
  };
  return store;
}
