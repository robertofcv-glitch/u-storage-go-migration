import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { getTableColumns, getTableName } from "drizzle-orm";
import { quoteReadDependencies } from "../server/quoteReadContract";

// Deliberately ignore inherited DATABASE_URL. No remote target argument exists.
// Usage: node --import tsx scripts/check-preview-quotes.ts
const bundle = JSON.parse(await readFile(".migration-private/fresh-launch/dataset.json", "utf8"));
const proof = JSON.parse(await readFile(".migration-private/fresh-launch/rehearsal.json", "utf8"));
assert.match(bundle.datasetDigest, /^[a-f0-9]{64}$/);
assert.equal(proof.datasetDigest, bundle.datasetDigest);
assert.equal(proof.manifestDigest, bundle.manifestDigest);
assert.equal(proof.initialized, true);
const database = `launch_${bundle.datasetDigest.slice(0, 16)}`;
const url = `postgresql://launch_preview@127.0.0.1:55439/${database}`;
const client = new pg.Client({ connectionString: url, options: "-c default_transaction_read_only=on" });
let pool: pg.Pool | undefined;
try {
  await client.connect();
  const marker = await client.query("SELECT manifest_digest FROM fresh_launch_state WHERE key='setup-imported'");
  assert.equal(marker.rows[0]?.manifest_digest, bundle.manifestDigest);
  const fingerprint = async () => {
    // Values never leave this process. Compare retained rows without logging
    // customer data, identities, session contents, or fingerprints.
    const result = await client.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(q) ORDER BY id) FROM quotes q) AS quotes,
      (SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM inventory_items i) AS inventory,
      (SELECT jsonb_agg(to_jsonb(u) ORDER BY id) FROM users u) AS users`);
    return createHash("sha256").update(JSON.stringify(result.rows)).digest("hex");
  };
  const before = await fingerprint();
  const columns = await client.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public'");
  const present = new Set(columns.rows.map(row => `${row.table_name}.${row.column_name}`));
  const missingByStage = Object.fromEntries(Object.entries(quoteReadDependencies).map(([stage, tables]) =>
    [stage, tables.flatMap(table => Object.values(getTableColumns(table))
      .map(column => `${getTableName(table)}.${column.name}`).filter(name => !present.has(name)))]));

  process.env.DATABASE_URL = url;
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.MIGRATION_MODE = "true";
  process.env.NODE_ENV = "development";
  const databaseModule = await import("../server/db");
  pool = databaseModule.pool;
  pool.options.options = "-c default_transaction_read_only=on";
  const { storage } = await import("../server/storage");
  const { existingStorageMeasurementsReady } = await import("../server/services/existingStorageMetadata");
  const storageMeasurementsAvailable = await existingStorageMeasurementsReady();
  const { sql } = await import("drizzle-orm");
  assert.equal((await databaseModule.db.execute(sql`SHOW transaction_read_only`)).rows[0].transaction_read_only, "on");
  const list = await storage.getAdminQuotesList();
  for (const quote of list) {
    const detail = await storage.getQuoteWithDetails(quote.id);
    assert.ok(detail);
    assert.equal(detail.userId, quote.userId);
    assert.deepEqual(detail.inventoryItems, quote.inventoryItems);
    assert.equal(detail.commercialEvidenceUnavailable, quote.commercialEvidenceUnavailable);
    assert.equal(detail.storageExistingMeasurementsAvailable, storageMeasurementsAvailable);
  }
  const retry = await storage.getAdminQuotesList();
  assert.deepEqual(retry.map(quote => quote.id), list.map(quote => quote.id));
  assert.equal(await fingerprint(), before, "Retained records changed during read verification");
  console.log(JSON.stringify({
    target: "marker-verified-loopback-rehearsal", database,
    runtime: "tsx-source", node: process.version, readOnly: true,
    missingByStage, listCount: list.length, detailsChecked: list.length,
    retryCount: retry.length, retainedRecordsUnchanged: true,
    unavailableCommercialEvidenceCount: list.filter(q => q.commercialEvidenceUnavailable).length,
    storageMeasurementsAvailable,
    authenticatedHttpSessionVerified: false,
  }));
} catch (error) {
  const { safeErrorMetadata } = await import("../server/privateLogging");
  console.error(JSON.stringify({ event: "preview-quote-check-failed", ...safeErrorMetadata(error) }));
  process.exitCode = 1;
} finally {
  await pool?.end();
  await client.end();
}
