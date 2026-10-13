import { createHash } from "node:crypto";
import { classifyTable } from "./fresh-launch-policy.mjs";
const quote = name => `"${name.replaceAll('"', '""')}"`;
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sorted = rows => [...rows].sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

// Data only. No DDL, production connection discovery, or production migration.
// Production execution must be an independently approved operator action.
export async function initializeSetup(client, bundle, manifest, approval) {
  if (approval?.manifestDigest !== bundle.manifestDigest ||
      approval?.datasetDigest !== bundle.datasetDigest ||
      digest({ manifestDigest: bundle.manifestDigest, data: bundle.data, fingerprints: bundle.fingerprints }) !== bundle.datasetDigest ||
      approval?.initializationApproved !== true || manifest.digest !== bundle.manifestDigest) {
    throw new Error("Explicit exact-dataset initialization approval required");
  }
  const expectedNames = manifest.tables.filter(t => ["keep","transform","keep-schema-history"].includes(t.decision))
    .map(t => `${t.schema}.${t.name}`).sort();
  if (JSON.stringify(Object.keys(bundle.data).sort()) !== JSON.stringify(expectedNames) ||
      JSON.stringify(Object.keys(bundle.fingerprints).sort()) !== JSON.stringify(expectedNames)) {
    throw new Error("Missing or unexpected reviewed setup tables");
  }
  for (const [name, rows] of Object.entries(bundle.data)) {
    const [schema, table] = name.split(".");
    if (!["keep", "transform", "keep-schema-history"].includes(classifyTable(schema, table))) throw new Error("Unexpected exported table");
    if (digest(sorted(rows)) !== bundle.fingerprints[name]?.sha256 ||
        rows.length !== bundle.fingerprints[name]?.count) throw new Error("Dataset fingerprint changed");
  }
  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('fresh-launch-initialization'))");
    const tables = (await client.query(`SELECT table_schema AS schema,table_name AS name
      FROM information_schema.tables WHERE table_type='BASE TABLE'
      AND table_schema NOT IN ('pg_catalog','information_schema')`)).rows;
    for (const table of tables) {
      if (classifyTable(table.schema, table.name) === "BLOCKED") throw new Error("Unknown target table blocks initialization");
      if (table.schema === "drizzle") continue; // Target Publish schema history is never overwritten.
      const count = Number((await client.query(`SELECT count(*) AS n FROM ${quote(table.schema)}.${quote(table.name)}`)).rows[0].n);
      if (count !== 0) throw new Error("Target is not empty. No overwrite or retry on populated databases.");
    }
    const pending = new Set(Object.keys(bundle.data).filter(name => !name.startsWith("drizzle.")));
    while (pending.size) {
      let progressed = false;
      for (const name of pending) {
        const [schema, table] = name.split(".");
        const dependencies = manifest.fks.filter(f => f.schema === schema && f.table_name === table)
          .filter(f => bundle.data[name].some(row => row[f.column_name] !== null))
          .map(f => `${f.target_schema}.${f.target_table}`).filter(dep => dep !== name);
        if (dependencies.some(dep => pending.has(dep))) continue;
        const columns = manifest.tables.find(t => t.schema === schema && t.name === table)?.columns.map(c => c.column_name);
        if (!columns?.length) throw new Error("Missing reviewed columns");
        for (const row of bundle.data[name]) {
          // pg needs JSONB values stringified, but ARRAY values as arrays.
          const types = manifest.tables.find(t => t.schema === schema && t.name === table).columns;
          const values = columns.map(column => {
            const value = row[column];
            return value !== null && ["json", "jsonb"].includes(types.find(c => c.column_name === column).data_type)
              ? JSON.stringify(value) : value;
          });
          await client.query(`INSERT INTO ${quote(schema)}.${quote(table)} (${columns.map(quote).join(",")})
            VALUES (${values.map((_,i) => `$${i+1}`).join(",")})`, values);
        }
        pending.delete(name); progressed = true;
      }
      if (!progressed) throw new Error("Unresolved dependency cycle");
    }
    for (const [name, expected] of Object.entries(bundle.fingerprints)) {
      if (name.startsWith("drizzle.")) continue;
      const [schema, table] = name.split(".");
      const rows = (await client.query(`SELECT * FROM ${quote(schema)}.${quote(table)}`)).rows;
      // Source JSON property order comes from its column order. Reconstruct it
      // rather than relying on target schema's physical order.
      const ordered = rows.map(row => Object.fromEntries(Object.keys(bundle.data[name][0] || row).map(k => [k, row[k]])));
      if (digest(sorted(ordered)) !== expected.sha256 || rows.length !== expected.count) throw new Error(`Retained setup mismatch: ${name}`);
    }
    await client.query(`INSERT INTO fresh_launch_state(key,manifest_digest) VALUES ('setup-imported',$1)`, [bundle.manifestDigest]);
    await client.query("COMMIT");
    return { initialized: true, manifestDigest: bundle.manifestDigest, datasetDigest: bundle.datasetDigest, fingerprints: bundle.fingerprints };
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}
