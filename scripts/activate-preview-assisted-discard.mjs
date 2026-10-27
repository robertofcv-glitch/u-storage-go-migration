// One explicitly approved local target only. Never reads the source DATABASE_URL.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import pg from "pg";

if (process.argv.slice(2).join(" ") !== "--approve-preview-schema --approve-preview-discard") {
  console.error("Requires separate approval of this local preview's schema and discard operation.");
  process.exit(1);
}
let client;
try {
  const directory = resolve(".migration-private/fresh-launch");
  const bundle = JSON.parse(await readFile(`${directory}/dataset.json`, "utf8"));
  const rehearsal = JSON.parse(await readFile(`${directory}/rehearsal.json`, "utf8"));
  const manifest = JSON.parse(await readFile(`${directory}/manifest.json`, "utf8"));
  if (!/^[a-f0-9]{64}$/.test(bundle.datasetDigest) ||
      bundle.manifestDigest !== manifest.digest ||
      rehearsal.manifestDigest !== bundle.manifestDigest ||
      rehearsal.datasetDigest !== bundle.datasetDigest || !rehearsal.initialized) {
    throw new Error("Unverified preview");
  }
  client = new pg.Client({
    host: "127.0.0.1", port: 55439, user: "launch_preview",
    database: `launch_${bundle.datasetDigest.slice(0, 16)}`,
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout = '2s'");
  await client.query("SET LOCAL statement_timeout = '15s'");
  const marker = (await client.query(
    "SELECT manifest_digest FROM fresh_launch_state WHERE key='setup-imported'",
  )).rows[0];
  if (marker?.manifest_digest !== bundle.manifestDigest) throw new Error("Target mismatch");
  // Exactly these two reviewed additive migrations; no runner, ORM push or data repair.
  for (const file of ["0022_assisted_draft_closure.sql", "0026_assisted_discard_creator.sql"]) {
    await client.query(await readFile(resolve("migrations", file), "utf8"));
  }
  await client.query("COMMIT");
  // Operation approval is separate from schema and bound to this prepared target.
  // A new dataset cannot inherit it. This private receipt contains no credentials.
  await writeFile(`${directory}/preview/assisted-discard-approval.json`, JSON.stringify({
    datasetDigest: bundle.datasetDigest, manifestDigest: bundle.manifestDigest,
    operation: "owned-assisted-draft-discard-v1",
  }), { mode: 0o600 });
  console.log("Approved local preview discard schema and target-bound operation receipt installed. Restart the preview, then inspect readiness.");
} catch {
  await client?.query("ROLLBACK").catch(() => {});
  console.error("Preview discard activation could not finish. Reinspect schema and operation approval before retrying; no source or production target was used.");
  process.exitCode = 1;
} finally {
  await client?.end();
}
