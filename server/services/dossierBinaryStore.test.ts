import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { binaryHash, binaryKey, legacyBinary, legacyBinaryData, privateHttpStore, verifiedBinaryRead, type PrivateBinaryStore } from "./dossierBinaryStore";
import { copyDossierBinary, orphanCandidates, type CopyRecord } from "./dossierMigration";
import { dossierThumbnail } from "./dossierThumbnails";
import { validateDossierFile } from "./dossierFiles";

const identity = { quoteId: "synthetic-quote", source: "intake", sourceId: "synthetic-source", variant: "original" as const };
test("private adapter accepts 50 MiB boundary while database originals remain capped at 10 MiB", async () => {
  const bytes = Buffer.alloc(50 * 1024 * 1024, 1);
  let writes = 0;
  const store = privateHttpStore({ approvedTarget: "synthetic-only", sign: async () => ({ url: "https://private.example.test/object" }),
    fetcher: async (_url, init) => {
      if (init?.method === "PUT") { writes++; return new Response(null, { status: 200 }); }
      return writes ? new Response(new Uint8Array(bytes), { headers: { "content-length": String(bytes.length) } }) : new Response(null, { status: 404 });
    } });
  await store.putIfAbsent(binaryKey(identity), bytes);
  assert.equal(writes, 1);
  assert.throws(() => legacyBinaryData(bytes), /size/);
  await assert.rejects(store.putIfAbsent(binaryKey(identity), Buffer.alloc(bytes.length + 1)), /limit/);
  const lying = privateHttpStore({ approvedTarget: "synthetic-only", sign: async () => ({ url: "https://private.example.test/object" }),
    fetcher: async () => new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array(bytes)); controller.enqueue(new Uint8Array(1)); controller.close();
    } })) });
  await assert.rejects(lying.read(binaryKey(identity)), /limit/);
});
test("private binary copy is resumable, verified, non-destructive and dry-run is read-only", async () => {
  const original = Buffer.from("exact original bytes");
  const objects = new Map<string, Buffer>(); let writes = 0; let checkpoint: CopyRecord | undefined;
  const store: PrivateBinaryStore = { target: "isolated-private-fixture",
    async read(key) { return objects.get(key) || null; },
    async putIfAbsent(key, bytes) {
      writes++;
      const old = objects.get(key);
      if (old && !old.equals(bytes)) throw new Error("Conflict");
      objects.set(key, Buffer.from(bytes));
    } };
  const input = { identity, readOriginal: async () => original, store,
    saveCheckpoint: async (record: CopyRecord) => { checkpoint = record; } };
  await copyDossierBinary({ ...input, mode: "dry-run" });
  assert.equal(writes, 0); assert.equal(checkpoint, undefined);
  await copyDossierBinary({ ...input, mode: "copy-verify" });
  await copyDossierBinary({ ...input, checkpoint, mode: "copy-verify" });
  assert.equal(writes, 1); assert.equal(original.toString(), "exact original bytes");
  assert.deepEqual(legacyBinary(legacyBinaryData(original)), original);
  await assert.rejects(copyDossierBinary({ ...input, checkpoint, mode: "copy-verify", readOriginal: async () => Buffer.from("drift") }));
  await assert.rejects(copyDossierBinary({ ...input, mode: "dry-run", expectedIntegrity: { size: original.length, sha256: "bad" } }), /recorded integrity/);
  objects.set(binaryKey(identity), Buffer.from("corruption"));
  await assert.rejects(copyDossierBinary({ ...input, checkpoint, mode: "copy-verify" }), /integrity/);
  await assert.rejects(verifiedBinaryRead(store, { ...identity, key: binaryKey(identity), target: "another-target",
    size: original.length, sha256: binaryHash(original) }));
  assert.throws(() => binaryKey({ ...identity, quoteId: "../other" }));
});
test("private HTTP adapter reconciles ambiguous writes without fallback or overwriting", async () => {
  let data: Buffer | null = null, puts = 0, uncertain = true;
  const store = privateHttpStore({ approvedTarget: "isolated-private-http",
    sign: async key => ({ url: `https://objects.example.test/${key}` }),
    fetcher: async (_url, init) => {
      if (init?.method === "GET") return data ? new Response(new Uint8Array(data)) : new Response(null, { status: 404 });
      puts++;
      assert.equal((init?.headers as any)["If-None-Match"], "*");
      data = Buffer.from(init!.body as Uint8Array);
      if (uncertain) { uncertain = false; throw new Error("connection lost after write"); }
      return new Response(null, { status: 201 });
    } });
  const bytes = Buffer.from("durable despite lost response");
  await assert.rejects(store.putIfAbsent(binaryKey(identity), bytes));
  await store.putIfAbsent(binaryKey(identity), bytes);
  assert.equal(puts, 1);
  await assert.rejects(store.putIfAbsent(binaryKey(identity), Buffer.from("different")), /conflict/);
  const denied = privateHttpStore({ approvedTarget: "unavailable", sign: async () => ({ url: "https://objects.example.test/file" }),
    fetcher: async () => new Response(null, { status: 503 }) });
  await assert.rejects(denied.putIfAbsent(binaryKey(identity), bytes), /read failed/);
});
test("orphan inventory excludes committed, referenced, uncertain and live records", () => {
  const base = { key: "abandoned", createdAt: 0, leaseUntil: 1, committed: false, referenced: false, uncertain: false };
  const now = 8 * 86400_000;
  assert.deepEqual(orphanCandidates([base, { ...base, key: "committed", committed: true },
    { ...base, key: "referenced", referenced: true }, { ...base, key: "live", leaseUntil: now + 1 },
    { ...base, key: "uncertain", uncertain: true }], now), ["abandoned"]);
});
test("private deletion requires an exact object version and matching bytes", async () => {
  const bytes = Buffer.from("orphan fixture");
  const methods: string[] = [];
  const store = privateHttpStore({ approvedTarget: "isolated-delete-fixture",
    sign: async (key, method) => ({ url: `https://objects.example.test/${key}`,
      headers: method === "DELETE" ? { "If-Match": '"version-1"' } : {} }),
    fetcher: async (_url, init) => {
      methods.push(init?.method || "GET");
      if (init?.method === "DELETE") {
        assert.equal((init.headers as any)["If-Match"], '"version-1"');
        return new Response(null, { status: 204 });
      }
      return new Response(new Uint8Array(bytes), { headers: { ETag: '"version-1"' } });
    } });
  await assert.rejects(store.deleteVerified!(binaryKey(identity), "wrong-hash"), /integrity/);
  assert.equal(methods.includes("DELETE"), false);
  await store.deleteVerified!(binaryKey(identity), binaryHash(bytes));
  assert.equal(methods.at(-1), "DELETE");
  const unsafe = privateHttpStore({ approvedTarget: "unsafe-delete-fixture",
    sign: async () => ({ url: "https://objects.example.test/fixture", headers: { "If-Match": "*" } }) });
  await assert.rejects(unsafe.deleteVerified!(binaryKey(identity), binaryHash(bytes)), /Conditional/);
});
test("binary validation retains exact bytes and reusable thumbnails share bounded work", async () => {
  const bytes = Buffer.from("synthetic text");
  const result = await validateDossierFile({ fileName: "note.txt", mimeType: "text/plain", fileSize: bytes.length,
    key: "binary-fixture", bytes });
  assert.deepEqual(result.bytes, bytes);
  await assert.rejects(validateDossierFile({ fileName: "note.txt", mimeType: "text/plain", fileSize: bytes.length + 1,
    key: "binary-fixture", bytes }));
  const image = await sharp({ create: { width: 800, height: 500, channels: 3, background: "#714e79" } }).jpeg().toBuffer();
  const [a, b] = await Promise.all([dossierThumbnail("fixture", image), dossierThumbnail("fixture", image)]);
  assert.equal(a, b, "concurrent thumbnail requests reuse the same transform");
  assert.equal(await dossierThumbnail("fixture", image), a, "later requests reuse the saved cache variant");
  const meta = await sharp(a).metadata();
  assert.ok(meta.width! <= 400 && meta.height! <= 300); assert.equal(meta.exif, undefined);
});
