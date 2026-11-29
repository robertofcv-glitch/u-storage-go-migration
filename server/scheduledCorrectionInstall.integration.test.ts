import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pool } from "./db";
import { cleanupGuardMigrations } from "./testSupport/productionTestCleanupFixture";
import { ensureQuoteHistoryRetention } from "./adminDeletion/historyRetentionInstall";
import { quoteHistoryRetentionReady } from "./adminDeletion/historyRetention";
import { installProductionTestCleanup } from "./adminDeletion/testCleanupInstall";
import { testCleanupReady } from "./adminDeletion/testCleanup";
import { ensureScheduledCorrection, scheduledCorrectionReady } from "./services/scheduledCorrectionInstall";

test("scheduled correction installation preserves approved cleanup and history protections, and refuses subsequent drift", async () => {
  for (const name of cleanupGuardMigrations) await pool.query(await readFile(`migrations/${name}`, "utf8"));
  assert.notEqual(await ensureQuoteHistoryRetention(), "failed");
  const client = await pool.connect();
  try {
    await installProductionTestCleanup(client);
    assert.equal(await testCleanupReady(client), true);
    assert.equal(await ensureScheduledCorrection(true), true);
    assert.equal(await testCleanupReady(client), true);
    assert.equal(await quoteHistoryRetentionReady(client), true);
    assert.equal(await scheduledCorrectionReady(client), true);
    assert.equal(await ensureScheduledCorrection(true), true);
    await client.query(`ALTER TABLE operational_services DISABLE TRIGGER zz_corrected_service_admission`);
    assert.equal(await scheduledCorrectionReady(client), false);
    assert.equal(await ensureScheduledCorrection(), false, "drift is not silently repaired");
    await client.query(`ALTER TABLE operational_services ENABLE TRIGGER zz_corrected_service_admission`);
    assert.equal(await scheduledCorrectionReady(client), true);
  } finally { client.release(); }
});
test.after(async () => { await pool.end(); });
