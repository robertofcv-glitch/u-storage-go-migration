/**
 * Synthetic, local-only rehearsal. Does not import the app/database, discover
 * credentials, send network requests or change runtime routing.
 */
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { copyDossierBinary, type CopyRecord } from "../server/services/dossierMigration";
import { binaryKey, type PrivateBinaryStore } from "../server/services/dossierBinaryStore";

const mode = process.argv[2] || "dry-run";
if (!["dry-run", "copy-verify", "verify"].includes(mode)) throw new Error("Use dry-run, copy-verify or verify");
const root = path.resolve("generated-artifacts/dossier-storage-rehearsal");
const checkpointPath = path.join(root, "checkpoint.json");
const identity = { quoteId: "synthetic-quote", source: "intake", sourceId: "synthetic-source", variant: "original" as const };
let checkpoint: CopyRecord | undefined;
try { checkpoint = JSON.parse(await readFile(checkpointPath, "utf8")); }
catch (error: any) { if (error.code !== "ENOENT") throw error; }
const store: PrivateBinaryStore = {
  target: "isolated-local-rehearsal",
  async read(key) {
    if (key !== binaryKey(identity)) throw new Error("Unexpected fixture identity");
    try { return await readFile(path.join(root, "original.bin")); }
    catch (error: any) { if (error.code === "ENOENT") return null; throw error; }
  },
  async putIfAbsent(key, bytes) {
    if (key !== binaryKey(identity)) throw new Error("Unexpected fixture identity");
    await mkdir(root, { recursive: true });
    try { await writeFile(path.join(root, "original.bin"), bytes, { flag: "wx" }); }
    catch (error: any) { if (error.code !== "EEXIST") throw error; }
  },
};
if (mode === "verify" && !checkpoint) throw new Error("No completed checkpoint to verify");
const result = await copyDossierBinary({
  identity, store, mode: mode === "dry-run" ? "dry-run" : "copy-verify", checkpoint,
  readOriginal: async () => Buffer.from("Synthetic dossier fixture. No customer data."),
  saveCheckpoint: async record => {
    const temporary = `${checkpointPath}.pending`;
    await writeFile(temporary, JSON.stringify(record, null, 2), { mode: 0o600 });
    await rename(temporary, checkpointPath);
  },
});
console.log(JSON.stringify({ mode, ...result, note: "Isolated fixture only. No production files moved or deleted." }, null, 2));
