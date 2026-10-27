// SELECT-only evidence for the currently listening task/workspace preview.
// No source URL, schema installation, application routes or workers are used.
import { readFile, readdir, readlink } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";
import { readPreviewDiscardApproval, previewDiscardOperation } from "./lib/preview-discard-approval.mjs";

let client;
try {
  if (process.argv.length !== 2) throw new Error("No arguments supported");
  const socketIds = new Set();
  for (const family of ["tcp", "tcp6"]) {
    let contents;
    try { contents = await readFile(`/proc/net/${family}`, "utf8"); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    for (const line of contents.trim().split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields[1].split(":")[1] === "1388" && fields[3] === "0A") socketIds.add(fields[9]);
    }
  }
  const listeners = new Set();
  for (const pid of await readdir("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      for (const fd of await readdir(`/proc/${pid}/fd`)) {
        const link = await readlink(`/proc/${pid}/fd/${fd}`).catch(() => "");
        if ([...socketIds].some(id => link === `socket:[${id}]`)) listeners.add(pid);
      }
    } catch (error) {
      if (!["ENOENT", "EACCES", "ESRCH"].includes(error.code)) throw error;
    }
  }
  if (listeners.size !== 1) throw new Error("Unique preview listener required");
  const [pid] = listeners;
  const cwd = await readlink(`/proc/${pid}/cwd`);
  const args = (await readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0");
  if (cwd !== process.cwd() || !args.includes("server/index.ts")) throw new Error("Not this workspace backend");
  const runtime = Object.fromEntries((await readFile(`/proc/${pid}/environ`, "utf8"))
    .split("\0").filter(Boolean).map(item => {
      const split = item.indexOf("=");
      return [item.slice(0, split), item.slice(split + 1)];
    }));
  const root = resolve(".migration-private/fresh-launch");
  const bundle = JSON.parse(await readFile(`${root}/dataset.json`, "utf8"));
  const manifest = JSON.parse(await readFile(`${root}/manifest.json`, "utf8"));
  const rehearsal = JSON.parse(await readFile(`${root}/rehearsal.json`, "utf8"));
  if (!/^[a-f0-9]{64}$/.test(bundle.datasetDigest) || bundle.manifestDigest !== manifest.digest ||
      rehearsal.manifestDigest !== bundle.manifestDigest ||
      rehearsal.datasetDigest !== bundle.datasetDigest || !rehearsal.initialized) throw new Error("Prepared metadata mismatch");
  const connectionString = `postgresql://launch_preview@127.0.0.1:55439/launch_${bundle.datasetDigest.slice(0, 16)}`;
  if (runtime.DATABASE_URL !== connectionString || runtime.FRESH_LAUNCH_MODE !== "true" ||
      runtime.MIGRATION_MODE !== "true") throw new Error("Listener is not the prepared isolated target");
  client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000,
    options: "-c default_transaction_read_only=on", statement_timeout: 15_000 });
  await client.connect();
  const marker = (await client.query(
    "SELECT manifest_digest FROM fresh_launch_state WHERE key='setup-imported'")).rows[0];
  if (marker?.manifest_digest !== bundle.manifestDigest) throw new Error("Target marker mismatch");
  const receipt = await readPreviewDiscardApproval(`${root}/preview`, bundle);
  const inspection = spawnSync(process.execPath, ["--import", "tsx", "scripts/inspect-assisted-discard.ts"], {
    // Never inherit the caller's source URL or independent approval.
    env: { PATH: process.env.PATH, DATABASE_URL: connectionString,
      NODE_ENV: "development", FRESH_LAUNCH_MODE: "true" },
    encoding: "utf8", timeout: 30_000,
  });
  if (inspection.status !== 0) throw new Error("Readiness inspection failed");
  const readiness = JSON.parse(inspection.stdout);
  const operationApproved = runtime.ASSISTED_DISCARD_APPROVAL === previewDiscardOperation;
  console.log(JSON.stringify({
    scope: "current workspace preview only; not main or production attestation",
    backendPid: Number(pid), listenerPort: 5000,
    datasetDigest: bundle.datasetDigest, manifestDigest: bundle.manifestDigest,
    preparedTargetVerified: true, receipt, operationApproved, ...readiness,
    discardAvailable: receipt.approved && operationApproved && readiness.schemaReady && readiness.writable,
    allDraftsAvailable: receipt.approved && operationApproved &&
      readiness.allOrigins?.schemaReady === true && readiness.allOrigins?.writable === true,
    signedInWorkflowVerified: false,
  }, null, 2));
} catch {
  // Suppress exceptions that might contain connection details or process state.
  console.error("Preview discard inspection failed. Verify one managed backend in this workspace and matching prepared metadata. No activation was attempted.");
  process.exitCode = 1;
} finally {
  await client?.end();
}
