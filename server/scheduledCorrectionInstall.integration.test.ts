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
import { scheduledCorrectionStatus } from "./services/scheduledCorrectionContract";
// @ts-expect-error launch helper has no TypeScript declarations
import { previewGuardReplayFrozen } from "../scripts/lib/preview-guard-replay.mjs";

test("scheduled correction installation preserves approved cleanup and history protections, and refuses subsequent drift", async () => {
  for (const name of cleanupGuardMigrations) await pool.query(await readFile(`migrations/${name}`, "utf8"));
  assert.notEqual(await ensureQuoteHistoryRetention(), "failed");
  const client = await pool.connect();
  try {
    await installProductionTestCleanup(client);
    assert.equal(await testCleanupReady(client), true);
    assert.deepEqual(await scheduledCorrectionStatus(client), { ready: false, code: "installation_missing" });
    await client.query("BEGIN");
    await client.query("ALTER FUNCTION protect_service_confirmation_intent() RENAME TO hidden_correction_predecessor");
    assert.deepEqual(await scheduledCorrectionStatus(client), { ready: false, code: "predecessor_missing" });
    await client.query("ROLLBACK");
    assert.equal(await ensureScheduledCorrection(true), true);
    assert.equal(await testCleanupReady(client), true);
    assert.equal(await quoteHistoryRetentionReady(client), true);
    assert.equal(await scheduledCorrectionReady(client), true);
    assert.equal(await previewGuardReplayFrozen(client), true, "launch must not replay predecessors over either installed contract");
    assert.equal(await ensureScheduledCorrection(true), true);
    await client.query(`ALTER TABLE operational_services DISABLE TRIGGER zz_corrected_service_admission`);
    assert.deepEqual(await scheduledCorrectionStatus(client), { ready: false, code: "binding_disabled" });
    assert.equal(await scheduledCorrectionReady(client), false);
    assert.equal(await ensureScheduledCorrection(), false, "drift is not silently repaired");
    await client.query(`ALTER TABLE operational_services ENABLE TRIGGER zz_corrected_service_admission`);
    assert.equal(await scheduledCorrectionReady(client), true);
    await client.query("BEGIN");
    await client.query("UPDATE scheduled_correction_installation SET guard_hash='synthetic-drift'");
    assert.deepEqual(await scheduledCorrectionStatus(client), { ready: false, code: "fingerprint_changed" });
    await client.query("ROLLBACK");
    // Current isolated-preview incident: legacy startup replay overwrites
    // wrapped predecessors while leaving the marker intact. Refuse, never reset.
    await client.query(await readFile("migrations/0059_paid_service_handoff.sql", "utf8"));
    assert.deepEqual(await scheduledCorrectionStatus(client), { ready: false, code: "fingerprint_changed" });
    assert.equal(await ensureScheduledCorrection(), false);
    assert.equal(await scheduledCorrectionReady(client), false);
  } finally { client.release(); }
});
test.after(async () => { await pool.end(); });
