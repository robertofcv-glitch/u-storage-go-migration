// Explicit maintenance for the isolated launch preview only. Never accepts a URL
// or uses the inherited DATABASE_URL. It is not part of startup or publishing.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { ancillaryReadiness } from "../server/services/ancillaryReadiness.ts";

assert.ok(process.argv.slice(2).every(arg => arg === "--apply"), "Only --apply is supported; no database target may be supplied");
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
  options: apply ? "-c statement_timeout=30000" : "-c default_transaction_read_only=on",
});
await client.connect();
try {
  const marker = (await client.query("SELECT manifest_digest FROM fresh_launch_state WHERE key='setup-imported'")).rows[0];
  assert.equal(marker?.manifest_digest, bundle.manifestDigest, "Prepared preview marker mismatch");
  const db = drizzle(client);
  const before = await ancillaryReadiness(db);
  if (!apply) {
    console.log(JSON.stringify({ target: "isolated local preview", mode: "READ ONLY", ...before }, null, 2));
  } else {
    process.umask(0o077);
    const evidence = join(root, "preview", "ancillary-activation", new Date().toISOString().replace(/[:.]/g, "-"));
    await mkdir(evidence, { recursive: true, mode: 0o700 });
    const backup = spawnSync("pg_dump", ["-h", "127.0.0.1", "-p", "55439", "-U", "launch_preview",
      "-d", database, "-Fc", "-f", join(evidence, "before.dump")], {
      encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, PGOPTIONS: "-c default_transaction_read_only=on" },
    });
    assert.equal(backup.status, 0, "Preview backup failed; no setup changes were applied");
    const receipt = {
      target: "marker-verified isolated local preview",
      approval: "Explicit --apply for the owner's request to enable this preview catalog",
      checkedAt: new Date().toISOString(), before, migrations: ["0025", "0026"],
      scope: "Catalog setup only; no prices approved, no source or production access",
      backup: "before.dump",
      rollback: "Keep preview offline; review and restore catalog setup from the private archive. Do not overwrite newer quotes or financial history.",
    };
    await writeFile(join(evidence, "receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { mode: 0o600 });
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    let committed = false;
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('ancillary-catalog',0))");
      const history = async () => {
        const result = {};
        for (const table of ["quotes", "quote_add_ons", "quote_offer_revisions", "quote_final_offer_states", "service_collections"]) {
          const exists = (await client.query("SELECT to_regclass($1) IS NOT NULL AS present", [`public.${table}`])).rows[0].present;
          if (exists) result[table] = (await client.query(`SELECT count(*)::int AS count,
            md5(coalesce(string_agg(to_jsonb(t)::text, E'\\n' ORDER BY to_jsonb(t)::text),'')) AS fingerprint
            FROM public."${table}" t`)).rows[0];
        }
        return result;
      };
      const historicalBefore = await history();
      for (const file of ["0025_ancillary_service_config.sql", "0026_simplified_ancillary_services.sql"]) {
        const sql = (await readFile(resolve("migrations", file), "utf8")).replace(/^\s*(?:BEGIN|COMMIT);\s*$/gm, "");
        await client.query(sql);
      }
      const after = await ancillaryReadiness(db);
      assert.equal(after.ready, true, "Catalog setup remains incomplete; transaction will roll back");
      assert.deepEqual(await history(), historicalBefore, "History changed; transaction will roll back");
      await client.query("COMMIT");
      committed = true;
      await writeFile(join(evidence, "receipt.json"), JSON.stringify({ ...receipt, after, result: "committed", historyUnchanged: true }, null, 2) + "\n", { mode: 0o600 });
      console.log(JSON.stringify({ target: "isolated local preview", ready: after.ready,
        historyUnchanged: true, pricingApproved: false, productionChanged: false,
        privateEvidence: evidence.replace(process.cwd() + "/", "") }, null, 2));
    } catch (error) {
      if (!committed) await client.query("ROLLBACK");
      else console.error("Preview catalog setup committed, but its receipt could not be finalized. Verify readiness before retrying.");
      throw error;
    }
  }
} finally {
  await client.end();
}
