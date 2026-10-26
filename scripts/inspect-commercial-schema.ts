import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import pg from "pg";
import { commercialEvidenceIdentifiers, commercialGuardTriggers, commercialGuardFunctions } from "../server/commercialEvidenceContract";

// Metadata only. No production credentials, DDL, row contents or writable mode.
// --sql emits the same query for the authorized production read-only tool.
const values = (rows: readonly (readonly string[])[]) => rows.map(row =>
  `(${row.map(value => `'${value.replaceAll("'", "''")}'`).join(",")})`).join(",\n");
const query = `WITH expected(table_name,column_name) AS (VALUES
${values(commercialEvidenceIdentifiers.map(identifier => identifier.split(".")))}),
guards(table_name,trigger_name) AS (VALUES ${values(commercialGuardTriggers)}),
functions(signature) AS (VALUES ${values(commercialGuardFunctions.map(name => [name]))})
SELECT 'missing-column' AS kind, e.table_name||'.'||e.column_name AS identifier
FROM expected e LEFT JOIN information_schema.columns c ON c.table_schema='public'
AND c.table_name=e.table_name AND c.column_name=e.column_name WHERE c.column_name IS NULL
UNION ALL
SELECT 'missing-or-disabled-guard',g.table_name||'.'||g.trigger_name FROM guards g
WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
AND c.relname=g.table_name AND t.tgname=g.trigger_name AND t.tgenabled='O' AND NOT t.tgisinternal)
UNION ALL
SELECT 'missing-function',signature FROM functions WHERE to_regprocedure('public.'||signature) IS NULL
UNION ALL
SELECT 'function-body-md5',signature||':'||md5(pg_get_functiondef(to_regprocedure('public.'||signature)))
FROM functions WHERE to_regprocedure('public.'||signature) IS NOT NULL
ORDER BY kind,identifier`;
const args = process.argv.slice(2);
assert.ok(args.every(arg => ["--sql", "--preview"].includes(arg)), "Only --sql or --preview is supported");
if (args.includes("--sql")) {
  console.log(query + ";");
} else {
  let connectionString = process.env.DATABASE_URL;
  let manifestDigest: string | undefined;
  if (args.includes("--preview")) {
    const bundle = JSON.parse(await readFile(".migration-private/fresh-launch/dataset.json", "utf8"));
    const proof = JSON.parse(await readFile(".migration-private/fresh-launch/rehearsal.json", "utf8"));
    assert.match(bundle.datasetDigest, /^[a-f0-9]{64}$/);
    assert.equal(proof.datasetDigest, bundle.datasetDigest);
    assert.equal(proof.manifestDigest, bundle.manifestDigest);
    assert.equal(proof.initialized, true);
    manifestDigest = bundle.manifestDigest;
    connectionString = `postgresql://launch_preview@127.0.0.1:55439/launch_${bundle.datasetDigest.slice(0, 16)}`;
  }
  assert.ok(connectionString, "Workspace database is not configured");
  const client = new pg.Client({ connectionString, options: "-c default_transaction_read_only=on", statement_timeout: 15000 });
  try {
    await client.connect();
    if (manifestDigest) assert.equal((await client.query(
      "SELECT manifest_digest FROM fresh_launch_state WHERE key='setup-imported'")).rows[0]?.manifest_digest, manifestDigest);
    const findings = (await client.query(query)).rows;
    console.log(JSON.stringify({
      target: manifestDigest ? "marker-verified-preview" : "workspace-development-not-production",
      readOnly: true, findings,
      readColumnsCompatible: !findings.some(row => row.kind === "missing-column"),
      reviewGuardCatalogCompatible: !findings.some(row => ["missing-function", "missing-or-disabled-guard"].includes(row.kind)),
      guardBodiesAndRealSessionsVerified: false,
    }));
  } catch {
    console.error("Read-only commercial metadata inspection failed; no schema or data was changed.");
    process.exitCode = 1;
  } finally { await client.end(); }
}
