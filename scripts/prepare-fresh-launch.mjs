import pg from "pg";
import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile, chmod } from "node:fs/promises";
import { classifyTable, redactedColumns, overrides } from "./fresh-launch-policy.mjs";

const destination = ".migration-private/fresh-launch";
const quote = name => `"${name.replaceAll('"', '""')}"`;
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function inventory(client) {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const tables = (await client.query(`SELECT table_schema AS schema,table_name AS name
    FROM information_schema.tables WHERE table_type='BASE TABLE'
    AND table_schema NOT IN ('pg_catalog','information_schema') ORDER BY 1,2`)).rows;
  const columns = (await client.query(`SELECT table_schema,table_name,column_name,data_type,is_nullable
    FROM information_schema.columns WHERE table_schema NOT IN ('pg_catalog','information_schema')
    ORDER BY table_schema,table_name,ordinal_position`)).rows;
  const fks = (await client.query(`SELECT ns.nspname AS schema,cl.relname AS table_name,
    a.attname AS column_name,tn.nspname AS target_schema,tc.relname AS target_table,ta.attname AS target_column
    FROM pg_constraint c JOIN pg_class cl ON cl.oid=c.conrelid JOIN pg_namespace ns ON ns.oid=cl.relnamespace
    JOIN pg_class tc ON tc.oid=c.confrelid JOIN pg_namespace tn ON tn.oid=tc.relnamespace
    CROSS JOIN LATERAL unnest(c.conkey,c.confkey) AS k(src,dst)
    JOIN pg_attribute a ON a.attrelid=cl.oid AND a.attnum=k.src
    JOIN pg_attribute ta ON ta.attrelid=tc.oid AND ta.attnum=k.dst
    WHERE c.contype='f' AND ns.nspname NOT IN ('pg_catalog','information_schema') ORDER BY 1,2,3`)).rows;
  for (const table of tables) {
    table.decision = classifyTable(table.schema, table.name);
    table.count = Number((await client.query(`SELECT count(*) AS n FROM ${quote(table.schema)}.${quote(table.name)}`)).rows[0].n);
    table.columns = columns.filter(c => c.table_schema === table.schema && c.table_name === table.name);
    table.clear = [];
    if (["keep", "transform"].includes(table.decision)) {
      for (const fk of fks.filter(f => f.schema === table.schema && f.table_name === table.name)) {
        if (classifyTable(fk.target_schema, fk.target_table) === "exclude") {
          const column = table.columns.find(c => c.column_name === fk.column_name);
          if (column.is_nullable !== "YES") table.blocker = "Required historical owner";
          else table.clear.push(fk.column_name);
        }
      }
      for (const column of table.columns) {
        if (/^(created_by|updated_by|author_id)$/.test(column.column_name) && !table.clear.includes(column.column_name)) {
          if (column.is_nullable !== "YES") table.blocker = "Required historical owner";
          else table.clear.push(column.column_name);
        }
        if (/(password|secret|token|credential|api_key)/i.test(column.column_name) &&
            !["max_tokens"].includes(column.column_name) && table.name !== "platform_secrets") table.blocker = "Unreviewed sensitive column";
      }
    }
  }
  return { version: 1, tables, fks, digest: hash({ tables, fks }) };
}
export async function prepare(client, manifest, approved) {
  if (approved !== manifest.digest) throw new Error("Review current manifest and approve its exact digest");
  if (manifest.tables.some(t => t.decision === "BLOCKED" || t.blocker)) throw new Error("Unresolved classification blocks export");
  const data = {};
  for (const table of manifest.tables) {
    if (!["keep", "transform", "keep-schema-history"].includes(table.decision)) continue;
    if (table.name === "platform_secrets") {
      // Only this documented non-secret enum is transferable; never fetch
      // credential rows, values, or hashes of those values.
      const rows = (await client.query(`SELECT key,value,provider,updated_at,NULL AS last_updated_by
        FROM platform_secrets WHERE key='anthropic_credential_source'
        AND value IN ('anthropic_direct','replit_managed')`)).rows;
      const present = Number((await client.query(`SELECT count(*) AS n FROM platform_secrets
        WHERE key='anthropic_credential_source'`)).rows[0].n);
      if (present !== rows.length) throw new Error("Invalid AI billing source");
      data["public.platform_secrets"] = rows;
      continue;
    }
    // Sensitive provider settings are replaced in SQL, never fetched into process memory.
    const selection = table.columns.map(c =>
      (table.clear.includes(c.column_name) || redactedColumns[table.name]?.includes(c.column_name))
        ? `NULL AS ${quote(c.column_name)}` : quote(c.column_name));
    const rows = (await client.query(`SELECT ${selection.join(",")} FROM ${quote(table.schema)}.${quote(table.name)}`)).rows;
    for (const row of rows) for (const [column, value] of Object.entries(overrides[table.name] || {}))
      if (Object.hasOwn(row, column)) row[column] = value;
    rows.sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    data[`${table.schema}.${table.name}`] = rows;
  }
  const fingerprints = Object.fromEntries(Object.entries(data).map(([name, rows]) => [name, { count: rows.length, sha256: hash(rows) }]));
  const core = { manifestDigest: manifest.digest, data, fingerprints };
  return { version: 1, ...core, datasetDigest: hash(core) };
}
if (process.argv[1]?.endsWith("prepare-fresh-launch.mjs")) {
  process.umask(0o077);
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await mkdir(destination, { recursive: true, mode: 0o700 });
    await chmod(destination, 0o700);
    await client.connect();
    const manifest = await inventory(client);
    await writeFile(`${destination}/inventory-candidate.json`, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    await mkdir(`${destination}/manifests`, { recursive: true, mode: 0o700 });
    // Retain each reviewed metadata snapshot, not just the latest one.
    await writeFile(`${destination}/manifests/${manifest.digest}.json`, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ manifestDigest: manifest.digest, tables: manifest.tables.length,
      blockers: manifest.tables.filter(t => t.decision === "BLOCKED" || t.blocker).map(t => ({ table: t.name, reason: t.blocker || "Unknown table" })) }));
    if (process.argv.includes("--export")) {
      const approval = JSON.parse(await readFile(`${destination}/approval.json`, "utf8"));
      if (approval.assetsReviewed !== true || approval.backupVerified !== true) throw new Error("Backup and asset review required");
      const bundle = await prepare(client, manifest, approval.manifestDigest);
      if (bundle.datasetDigest !== approval.datasetDigest) throw new Error("Reviewed setup content changed");
      await writeFile(`${destination}/manifest.json`, JSON.stringify(manifest, null, 2), { mode: 0o600 });
      await writeFile(`${destination}/dataset.json`, JSON.stringify(bundle), { mode: 0o600 });
      await writeFile(`${destination}/fingerprints.json`, JSON.stringify(bundle.fingerprints, null, 2), { mode: 0o600 });
      console.log("Setup-only dataset prepared; no source writes.");
    }
    await client.query("ROLLBACK");
  } catch { console.error("Preparation stopped. Review classification, approval and asset evidence in the private destination."); process.exitCode = 1; }
  finally { await client.end(); }
}
