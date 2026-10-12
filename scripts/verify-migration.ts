import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { is } from "drizzle-orm";
import { PgTable, PgDialect, getTableConfig } from "drizzle-orm/pg-core";
import * as schema from "../shared/schema";
import { verifyMigration, validateCounts } from "./migration-verifier.mjs";

// Derive expectations from the application schema without importing server/db,
// authentication, seeders, workers or routes. Deduplicate legacy table aliases.
export function expectedSchema() {
  const tables = new Map<string, ReturnType<typeof getTableConfig>>();
  for (const value of Object.values(schema)) {
    if (is(value, PgTable)) {
      const config = getTableConfig(value);
      tables.set(config.name, config);
    }
  }
  return [...tables.values()].sort((a, b) => a.name.localeCompare(b.name)).map(t => ({
    name: t.name,
    columns: t.columns.map(c => ({ name: c.name, notNull: c.notNull, sqlType: c.getSQLType() })),
    keys: [
      ...t.columns.filter(c => c.primary).map(c => ({ kind: "p", columns: [c.name] })),
      ...t.primaryKeys.map(k => ({ kind: "p", columns: k.columns.map(c => c.name) })),
      ...t.columns.filter(c => c.isUnique).map(c => ({ kind: "u", columns: [c.name] })),
      ...t.uniqueConstraints.map(k => ({ kind: "u", columns: k.columns.map(c => c.name) })),
      ...t.indexes.filter(i => i.config.unique).map(i => ({
        kind: "u", columns: i.config.columns.map(c => "name" in c ? c.name : "expression"),
        predicate: i.config.where ? new PgDialect().sqlToQuery(i.config.where).sql : null,
      })),
    ],
    foreignKeys: t.foreignKeys.map(f => {
      const ref = f.reference();
      return { columns: ref.columns.map(c => c.name),
        foreignTable: getTableConfig(ref.foreignTable).name,
        foreignColumns: ref.foreignColumns.map(c => c.name) };
    }),
  }));
}

async function main() {
  const args = process.argv.slice(2);
  const allowed = new Set(["--environment", "--snapshot", "--baseline", "--baseline-time", "--configuration-baseline"]);
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    if (!allowed.has(args[i]) || !args[i + 1] || values.has(args[i])) throw new Error("Invalid arguments");
    values.set(args[i], args[i + 1]);
  }
  // This workspace CLI deliberately cannot claim a source/production check.
  // Production verification must use the approved production read-only access.
  if (values.get("--environment") !== "development" ||
      !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(values.get("--snapshot") ?? "")) {
    throw new Error("Specify --environment development --snapshot SAFE_LABEL");
  }
  if (process.env.MIGRATION_MODE !== "true") throw new Error("Migration mode must remain enabled");
  const baselinePath = values.get("--baseline") ?? ".migration-private/verified-row-counts.json";
  const baselineTime = values.get("--baseline-time") ??
    (values.has("--baseline") ? null : "2026-10-06T22:40:56Z");
  if (!baselineTime || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(baselineTime) ||
      !Number.isFinite(Date.parse(baselineTime))) throw new Error("Baseline UTC time required");
  let baseline = null;
  let baselineHash = null;
  try {
    const bytes = await fs.readFile(baselinePath);
    baseline = validateCounts(JSON.parse(bytes.toString()));
    baselineHash = createHash("sha256").update(bytes).digest("hex");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Invalid baseline");
  }
  let previousConfiguration = null;
  let configurationBaselineMetadata = null;
  if (values.has("--configuration-baseline")) {
    const bytes = await fs.readFile(values.get("--configuration-baseline")!);
    const previous = JSON.parse(bytes.toString());
    previousConfiguration = validateCounts(previous.configuration);
    configurationBaselineMetadata = {
      sha256: createHash("sha256").update(bytes).digest("hex"),
      provenance: "Operator-supplied aggregate report; source identity must be reviewed separately",
    };
  }
  const artifacts = [];
  for (const [name, path] of [
    ["private_dump", ".migration-private/production.dump"],
    ["private_counts", baselinePath],
    ["encrypted_dump", ".migration/database.dump.enc"],
    ["manifest", ".migration/manifest.json"],
  ]) {
    try {
      const stat = await fs.stat(path);
      artifacts.push({ name, available: stat.isFile(), bytes: stat.size });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Metadata unavailable");
      artifacts.push({ name, available: false });
    }
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1,
    connectionTimeoutMillis: 10000, application_name: "migration-read-only-verifier" });
  try {
    const client = await pool.connect();
    try {
      const report = await verifyMigration(client, expectedSchema(), {
        baseline, environment: "development", snapshotLabel: values.get("--snapshot"),
        previousConfiguration,
        baselineMetadata: {
          sourceExportCompletedUtc: values.has("--baseline") ? null : "2026-10-06T22:47:18Z",
          documentedArchiveCreatedUtc: values.has("--baseline") ? null : "2026-10-06T22:40:56Z",
          activityAfterUtc: baselineTime,
          countFileSha256: baselineHash, artifacts, configurationBaselineMetadata,
          provenance: values.has("--baseline") ? "Operator-supplied counts; source identity must be reviewed separately" :
            "Historical documented post-restore counts; archive contents not opened or authenticated by this verifier",
        },
      });
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.structuralFailures ? 2 : report.status !== "aggregate-checks-pass" ? 3 : 0;
    } finally { client.release(); }
  } finally { await pool.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    // Database/JSON errors can contain values, SQL details and connection strings.
    console.error("Migration verification failed safely. Check arguments, baseline format, read permissions and database availability; no raw error details are emitted.");
    process.exitCode = 1;
  });
}
