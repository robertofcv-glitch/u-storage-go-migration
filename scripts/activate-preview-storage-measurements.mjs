// Explicit maintenance for the marker-verified loopback preview only.
// Never reads DATABASE_URL, accepts a connection string or runs during startup.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";

assert.ok(process.argv.slice(2).every(arg => arg === "--apply"), "Only --apply is supported");
const apply = process.argv.includes("--apply");
const root = resolve(".migration-private/fresh-launch");
const bundle = JSON.parse(await readFile(join(root, "dataset.json"), "utf8"));
const rehearsal = JSON.parse(await readFile(join(root, "rehearsal.json"), "utf8"));
const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
assert.match(bundle.datasetDigest, /^[a-f0-9]{64}$/);
assert.equal(rehearsal.datasetDigest, bundle.datasetDigest);
assert.equal(rehearsal.manifestDigest, bundle.manifestDigest);
assert.equal(manifest.digest, bundle.manifestDigest);
assert.equal(rehearsal.initialized, true);
const database = `launch_${bundle.datasetDigest.slice(0, 16)}`;
const client = new pg.Client({
  host: "127.0.0.1", port: 55439, user: "launch_preview", database,
  options: apply ? "-c statement_timeout=30000 -c lock_timeout=5000" : "-c default_transaction_read_only=on",
});
await client.connect();
try {
  const marker = (await client.query("SELECT manifest_digest FROM fresh_launch_state WHERE key='setup-imported'")).rows[0];
  assert.equal(marker?.manifest_digest, bundle.manifestDigest, "Prepared preview marker mismatch");
  const readiness = async () => {
    const columns = (await client.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='quotes'
      AND column_name IN ('storage_existing_area_m2','storage_existing_height_m')`)).rows;
    const constraints = (await client.query(`SELECT conname FROM pg_constraint WHERE conrelid='public.quotes'::regclass
      AND conname IN ('quotes_existing_area_positive','quotes_existing_height_positive') AND convalidated`)).rows;
    return { ready: columns.length === 2 && constraints.length === 2,
      measurementColumnsPresent: columns.length, validatedConstraints: constraints.length };
  };
  const before = await readiness();
  if (!apply) {
    console.log(JSON.stringify({ target: "isolated local preview", mode: "READ ONLY", ...before }));
  } else {
    process.umask(0o077);
    const evidence = join(root, "preview", "storage-measurements", new Date().toISOString().replace(/[:.]/g, "-"));
    await mkdir(evidence, { recursive: true, mode: 0o700 });
    const backup = spawnSync("pg_dump", ["-h", "127.0.0.1", "-p", "55439", "-U", "launch_preview",
      "-d", database, "-Fc", "-f", join(evidence, "before.dump")], {
      encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, PGOPTIONS: "-c default_transaction_read_only=on" },
    });
    assert.equal(backup.status, 0, "Preview backup failed; no changes applied");
    const receipt = { target: "marker-verified isolated local preview", before, migration: "0023_assisted_existing_storage.sql",
      scope: "Existing-unit measurements only; no source or production access", backup: "before.dump",
      approval: "Explicit --apply for the owner's request to save existing-bodega measurements" };
    await writeFile(join(evidence, "receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { mode: 0o600 });
    let committed = false;
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    try {
      await client.query("LOCK TABLE public.quotes IN ACCESS EXCLUSIVE MODE");
      const fingerprint = async () => (await client.query(`SELECT count(*)::int AS count,
        md5(coalesce(string_agg((to_jsonb(q) - 'storage_existing_area_m2' - 'storage_existing_height_m')::text,
          E'\\n' ORDER BY id), '')) AS fingerprint FROM public.quotes q`)).rows;
      const recordsBefore = await fingerprint();
      await client.query(await readFile(resolve("migrations/0023_assisted_existing_storage.sql"), "utf8"));
      const after = await readiness();
      assert.equal(after.ready, true, "Measurement storage is not ready; rolling back");
      assert.deepEqual(await fingerprint(), recordsBefore, "Existing quote data changed; rolling back");
      await client.query("COMMIT");
      committed = true;
      await writeFile(join(evidence, "receipt.json"), JSON.stringify({ ...receipt, after, historyUnchanged: true,
        result: "committed" }, null, 2) + "\n", { mode: 0o600 });
      console.log(JSON.stringify({ target: "isolated local preview", ...after, historyUnchanged: true, productionChanged: false }));
    } catch (error) {
      if (!committed) await client.query("ROLLBACK");
      else console.error("Schema committed but receipt could not be finalized. Inspect readiness before retrying.");
      throw error;
    }
  }
} finally {
  await client.end();
}
