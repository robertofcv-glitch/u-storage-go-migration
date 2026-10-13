import pg from "pg";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initializeSetup } from "./initialize-fresh-launch.mjs";

process.umask(0o077);
const directory = ".migration-private/fresh-launch";
const root = await mkdtemp(join(tmpdir(), "launch-rehearsal-"));
const port = 55438;
let started = false;
function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} failed (private output suppressed)`);
  return result.stdout;
}
try {
  run("initdb", ["-D", `${root}/pg`, "-A", "trust", "-U", "launch_rehearsal", "--no-locale"]);
  run("pg_ctl", ["-D", `${root}/pg`, "-l", `${root}/postgres.log`, "-o", `-h 127.0.0.1 -p ${port} -k ${root}`, "-w", "start"]);
  started = true;
  const admin = new pg.Client({ connectionString: `postgresql://launch_rehearsal@127.0.0.1:${port}/postgres` });
  await admin.connect();
  // Authenticated archive already decrypted in the protected destination.
  const backup = await readFile(".migration-private/production.dump");
  const archive = JSON.parse(await readFile(".migration/manifest.json", "utf8"));
  if (createHash("sha256").update(backup).digest("hex") !== archive.database_plaintext_sha256) throw new Error("Backup checksum mismatch");
  await admin.query("CREATE DATABASE backup_proof");
  const backupUrl = `postgresql://launch_rehearsal@127.0.0.1:${port}/backup_proof`;
  run("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "-d", backupUrl, ".migration-private/production.dump"]);
  const restored = new pg.Client({ connectionString: backupUrl });
  await restored.connect();
  const expectedCounts = JSON.parse(await readFile(".migration-private/verified-row-counts.json", "utf8"));
  for (const [table, count] of Object.entries(expectedCounts)) {
    if (!/^[a-z][a-z0-9_]*$/.test(table)) throw new Error("Invalid count table");
    if (Number((await restored.query(`SELECT count(*) AS n FROM "${table}"`)).rows[0].n) !== count) throw new Error("Backup restore count mismatch");
  }
  await restored.end();
  const manifest = JSON.parse(await readFile(`${directory}/manifest.json`, "utf8"));
  const bundle = JSON.parse(await readFile(`${directory}/dataset.json`, "utf8"));
  await admin.query("CREATE DATABASE clean_launch");
  const url = `postgresql://launch_rehearsal@127.0.0.1:${port}/clean_launch`;
  const clean = new pg.Client({ connectionString: url });
  await clean.connect();
  const schema = run(process.execPath, ["node_modules/drizzle-kit/bin.cjs", "export", "--dialect", "postgresql", "--schema", "./shared/schema.ts"]);
  await clean.query(schema);
  const report = await initializeSetup(clean, bundle, manifest, {
    manifestDigest: manifest.digest, datasetDigest: bundle.datasetDigest, initializationApproved: true });
  await clean.end();
  await admin.end();
  await writeFile(`${directory}/rehearsal.json`, JSON.stringify({ ...report, backupRestoreCountsMatch: true, historicalRecords: 0, sourceWrites: 0 }, null, 2), { mode: 0o600 });
  console.log("Isolated backup restore and setup-only initialization passed.");
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally {
  if (started) run("pg_ctl", ["-D", `${root}/pg`, "-m", "immediate", "-w", "stop"]);
  await rm(root, { recursive: true, force: true });
}
