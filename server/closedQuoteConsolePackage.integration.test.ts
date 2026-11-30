import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pool, closeAccountDatabase } from "./db";
import { createClosedQuoteConsolePackage } from "./adminDeletion/closedQuoteConsolePackage";
import { createCleanupRetentionConsolePackage } from "./adminDeletion/cleanupRetentionConsolePackage";
import { createManualSourcingRetentionPackage, manualRetentionRegistryBefore, manualRetentionRegistryAfter } from "./adminDeletion/manualSourcingRetentionPackage";
import { AdminDeletionService } from "./adminDeletion/service";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { ensureDossier } from "./services/dossierInstall";
import { cleanupRepairGuards } from "./adminDeletion/testCleanupRepairManifest";
import { cleanupGuardMigrations } from "./testSupport/productionTestCleanupFixture";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { ensureQuoteHistoryRetention } from "./adminDeletion/historyRetentionInstall";
import { quoteHistoryRetentionReady } from "./adminDeletion/historyRetention";
import { testCleanupReady } from "./adminDeletion/testCleanup";
import { ensureServiceAllocation } from "./services/serviceAllocationInstall";
import { ensureScheduledCorrection, scheduledCorrectionReady } from "./services/scheduledCorrectionInstall";
// @ts-expect-error loopback-launch helper has no TypeScript declarations
import { previewGuardReplayFrozen } from "../scripts/lib/preview-guard-replay.mjs";

test("combined console installation preserves both contracts atomically without touching business records", { timeout: 120_000 }, async t => {
  assertIsolatedTestTarget(process.env);
  const client = await pool.connect();
  try {
    for (const file of cleanupGuardMigrations.filter(name =>
      !["0086_sent_quote_settlement.sql", "0089_toku_api_recovery_guard.sql"].includes(name))) {
      await client.query(await readFile(`migrations/${file}`, "utf8"));
    }
    assert.notEqual(await ensureQuoteHistoryRetention(), "failed");
    for (const guard of cleanupRepairGuards) {
      await client.query(`DROP FUNCTION public.${guard.name}(${"args" in guard ? guard.args : ""}) CASCADE`);
    }
    await client.query("DROP FUNCTION public.service_allocation_scope_guard() CASCADE");
    const { rows: [target] } = await client.query("SELECT current_database() AS database,current_user AS role");
    const source = await createClosedQuoteConsolePackage(target);
    const snapshot = async () => (await client.query(`SELECT
      (SELECT count(*) FROM quotes) AS quotes,
      (SELECT count(*) FROM operational_services) AS services,
      (SELECT count(*) FROM quote_activity_log) AS activity,
      (SELECT count(*) FROM users) AS users,
      (SELECT count(*) FROM user_roles) AS roles,
      (SELECT count(*) FROM quote_payment_receipts) AS receipts,
      (SELECT count(*) FROM scheduled_closure_corrections) AS corrections,
      (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.guard_quote_receipt()'::regprocedure) AS receipt`)).rows[0];
    const original = await snapshot();
    const originalReceiptBody = (await client.query("SELECT prosrc FROM pg_proc WHERE oid='public.guard_quote_receipt()'::regprocedure")).rows[0].prosrc;
    const untouched = async () => {
      assert.deepEqual(await snapshot(), original);
      assert.equal((await client.query(`SELECT to_regprocedure('public.quote_test_cleanup_ready()') IS NULL
        AND to_regprocedure('public.scheduled_correction_permits(text,text,jsonb,jsonb)') IS NULL AS absent`)).rows[0].absent, true);
    };
    await t.test("contains no managed table DDL and rejects the production target in isolation", async () => {
      assert.doesNotMatch(source, /\b(?:CREATE|ALTER|DROP)\s+TABLE\b/i);
      await assert.rejects(client.query(await createClosedQuoteConsolePackage()), /Wrong database\/role/);
      await untouched();
    });
    await t.test("missing audit tables cannot be created by the package or startup", async () => {
      await client.query("ALTER TABLE scheduled_closure_corrections RENAME TO hidden_corrections");
      try {
        assert.equal(await ensureScheduledCorrection(), false);
        await assert.rejects(client.query(source), /Missing correction audit tables/);
        assert.equal((await client.query("SELECT to_regclass('public.scheduled_closure_corrections') IS NULL AS absent")).rows[0].absent, true);
      } finally { await client.query("ALTER TABLE hidden_corrections RENAME TO scheduled_closure_corrections"); }
      await untouched();
    });
    await t.test("late failure rolls back cleanup restoration and correction installation together", async () => {
      const fault = source.replace("IF ready IS NOT TRUE OR public.quote_test_cleanup_ready()", "IF true OR public.quote_test_cleanup_ready()");
      assert.notEqual(fault, source);
      await assert.rejects(client.query(fault), /Combined safeguard verification failed/);
      await untouched();
    });
    await client.query(source);
    const installed = await snapshot();
    await t.test("both contracts and history remain ready, preserving the exact original receipt policy", async () => {
      assert.equal(await testCleanupReady(client), true);
      assert.equal(await scheduledCorrectionReady(client), true);
      assert.equal(await quoteHistoryRetentionReady(client), true);
      const body = (await client.query("SELECT prosrc FROM pg_proc WHERE oid='public.guard_quote_receipt()'::regprocedure")).rows[0].prosrc;
      const branch = "BEGIN\n IF public.quote_test_cleanup_permits(TG_TABLE_NAME,to_jsonb(OLD),TG_OP,to_jsonb(NEW)) THEN\n IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;\n END IF;";
      assert.notEqual(body.indexOf(branch), -1);
      assert.equal(body.replace(branch, "BEGIN"), originalReceiptBody);
      assert.deepEqual({ ...installed, receipt: original.receipt }, original);
    });
    await t.test("reruns and application restarts preserve both contracts without enabling staffing", async () => {
      await client.query(source);
      assert.equal(await previewGuardReplayFrozen(client), true);
      assert.equal(await ensureServiceAllocation(), false);
      assert.equal(await ensureScheduledCorrection(true), true);
      assert.equal(await testCleanupReady(client), true);
      assert.equal(await scheduledCorrectionReady(client), true);
      assert.deepEqual(await snapshot(), installed);
    });
    await t.test("missing production dependency tables do not authorize guard reinstallation or change either contract", async () => {
      const dependencies = ["partner_service_evidence", "quote_adjustment_refunds", "quote_price_adjustments", "mover_incident_events"];
      for (const table of dependencies) await client.query(`ALTER TABLE ${table} RENAME TO hidden_${table}`);
      try {
        await client.query(source);
        assert.equal(await ensureScheduledCorrection(true), true);
        assert.equal(await scheduledCorrectionReady(client), true);
        assert.equal(await testCleanupReady(client), true);
        assert.equal(await quoteHistoryRetentionReady(client), true);
        assert.deepEqual(await snapshot(), installed);
      } finally {
        for (const table of dependencies) await client.query(`ALTER TABLE hidden_${table} RENAME TO ${table}`);
      }
    });
    await t.test("later drift is refused, not overwritten", async () => {
      await client.query("ALTER TABLE operational_services DISABLE TRIGGER zz_corrected_service_admission");
      try {
        await assert.rejects(client.query(source), /Scheduled correction guard drift/);
        assert.equal(await ensureScheduledCorrection(), false);
      } finally { await client.query("ALTER TABLE operational_services ENABLE TRIGGER zz_corrected_service_admission"); }
      assert.equal(await scheduledCorrectionReady(client), true);
      assert.equal(await testCleanupReady(client), true);
      assert.deepEqual(await snapshot(), installed);
    });
    await t.test("retention repair accepts only the reviewed registry change and survives dossier startup", async t => {
      const readyDefinition = (await client.query("SELECT pg_get_functiondef('public.quote_test_cleanup_ready()'::regprocedure) AS body")).rows[0].body;
      const registryDefinition = (await client.query("SELECT pg_get_functiondef('public.quote_test_cleanup_relations()'::regprocedure) AS body")).rows[0].body;
      const retainedHash = "b19af66640c5d4ef105690627995c2c0";
      const oldHash = "2b1517b210b381541452b172c7678b34";
      assert.equal((await client.query("SELECT md5($1::text) AS hash", [registryDefinition])).rows[0].hash, retainedHash);
      const historicalRegistry = registryDefinition.replace("('dossier_binary_objects','source_id','quote_id','quotes','retain'),", "");
      const historicalReady = readyDefinition.replace(retainedHash, oldHash);
      assert.notEqual(historicalRegistry, registryDefinition);
      assert.notEqual(historicalReady, readyDefinition);
      const hash = async (body: string) => (await client.query("SELECT md5($1::text) AS hash", [body])).rows[0].hash;
      const options = { ...target, beforeHash: await hash(historicalReady), afterHash: await hash(readyDefinition) };
      const repair = createCleanupRetentionConsolePackage(options);
      assert.doesNotMatch(repair, /\b(?:CREATE|ALTER|DROP)\s+TABLE\b/i);
      await client.query(historicalRegistry);
      await client.query(historicalReady);
      assert.equal(await testCleanupReady(client), true);
      assert.equal(await ensureDossier(), true);
      assert.equal(await testCleanupReady(client), false, "reproduced the deployed startup fingerprint failure");
      const unchanged = async () => {
        assert.equal((await client.query("SELECT pg_get_functiondef('public.quote_test_cleanup_ready()'::regprocedure) AS body")).rows[0].body, historicalReady);
        assert.deepEqual(await snapshot(), installed);
      };
      await t.test("rejects the wrong target without changes", async () => {
        await assert.rejects(client.query(createCleanupRetentionConsolePackage()), /Wrong database\/role/);
        await unchanged();
      });
      await t.test("refuses an unreviewed registry", async () => {
        await client.query(historicalRegistry);
        try {
          await assert.rejects(client.query(repair), /Unreviewed cleanup registry/);
          await unchanged();
        } finally { await client.query(registryDefinition); }
      });
      await t.test("refuses a different readiness definition instead of accepting new protections", async () => {
        const changed = historicalReady.replace("production-test-cleanup-v1", "production-test-cleanup-unreviewed");
        await client.query(changed);
        try {
          await assert.rejects(client.query(repair), /Unreviewed cleanup readiness contract/);
          assert.equal((await client.query("SELECT pg_get_functiondef('public.quote_test_cleanup_ready()'::regprocedure) AS body")).rows[0].body, changed);
          assert.deepEqual(await snapshot(), installed);
        } finally { await client.query(historicalReady); }
      });
      await t.test("missing retained inventory is not treated as empty", async () => {
        await client.query("ALTER TABLE dossier_binary_objects RENAME TO hidden_binary_inventory");
        try {
          await assert.rejects(client.query(repair), /Missing existing retention/);
          await unchanged();
        } finally { await client.query("ALTER TABLE hidden_binary_inventory RENAME TO dossier_binary_objects"); }
      });
      await t.test("unrelated trigger drift rolls back the fingerprint repair", async () => {
        await client.query("ALTER TABLE inventory_items DISABLE TRIGGER test_cleanup_delete_scope");
        try {
          await assert.rejects(client.query(repair), /Other cleanup safeguard drift/);
          await unchanged();
        } finally { await client.query("ALTER TABLE inventory_items ENABLE TRIGGER test_cleanup_delete_scope"); }
      });
      await client.query(repair);
      assert.equal(await testCleanupReady(client), true);
      assert.equal(await scheduledCorrectionReady(client), true);
      assert.equal(await quoteHistoryRetentionReady(client), true);
      assert.equal((await client.query("SELECT pg_get_functiondef('public.quote_test_cleanup_ready()'::regprocedure) AS body")).rows[0].body, readyDefinition);
      await client.query(repair);
      assert.equal(await ensureDossier(), true);
      assert.equal(await testCleanupReady(client), true);
      assert.equal(await scheduledCorrectionReady(client), true);
      assert.deepEqual(await snapshot(), installed);
      await t.test("a rerun cannot authorize unrelated later drift", async () => {
        await client.query("ALTER TABLE inventory_items DISABLE TRIGGER test_cleanup_delete_scope");
        try {
          await assert.rejects(client.query(repair), /Previously repaired cleanup contract has other drift/);
          assert.equal((await client.query("SELECT pg_get_functiondef('public.quote_test_cleanup_ready()'::regprocedure) AS body")).rows[0].body, readyDefinition);
        } finally { await client.query("ALTER TABLE inventory_items ENABLE TRIGGER test_cleanup_delete_scope"); }
        assert.equal(await testCleanupReady(client), true);
      });
    });
    await t.test("manual sourcing repair retains all 13 immutable receipts and permits only eligible test cleanup", async t => {
      const registry = (await client.query("SELECT pg_get_functiondef('public.quote_test_cleanup_relations()'::regprocedure) AS body")).rows[0].body;
      const readiness = (await client.query("SELECT pg_get_functiondef('public.quote_test_cleanup_ready()'::regprocedure) AS body")).rows[0].body;
      const hash = (s: string) => createHash("md5").update(s).digest("hex");
      const repairedReadiness = readiness.replace(manualRetentionRegistryBefore, manualRetentionRegistryAfter);
      const repair = createManualSourcingRetentionPackage({
        ...target, beforeHash: hash(readiness), afterHash: hash(repairedReadiness),
      });
      const same = async () => {
        assert.equal((await client.query("SELECT pg_get_functiondef('public.quote_test_cleanup_relations()'::regprocedure) AS body")).rows[0].body, registry);
        assert.equal((await client.query("SELECT pg_get_functiondef('public.quote_test_cleanup_ready()'::regprocedure) AS body")).rows[0].body, readiness);
        assert.deepEqual(await snapshot(), installed);
      };
      await t.test("refuses wrong target, unrelated drift and missing table without changes", async () => {
        await assert.rejects(client.query(createManualSourcingRetentionPackage()), /Wrong database\/role/);
        await same();
        await client.query("ALTER TABLE inventory_items DISABLE TRIGGER test_cleanup_delete_scope");
        try { await assert.rejects(client.query(repair), /Existing role\/cleanup safeguards not ready/); }
        finally { await client.query("ALTER TABLE inventory_items ENABLE TRIGGER test_cleanup_delete_scope"); }
        await same();
        await client.query("ALTER TABLE manual_sourcing_commands RENAME TO hidden_manual_commands");
        try { await assert.rejects(client.query(repair), /Missing existing manual sourcing/); }
        finally { await client.query("ALTER TABLE hidden_manual_commands RENAME TO manual_sourcing_commands"); }
        await same();
      });
      await t.test("rejects an incorrect postimage atomically", async () => {
        const invalid = createManualSourcingRetentionPackage({ ...target, beforeHash: hash(readiness), afterHash: "0".repeat(32) });
        await assert.rejects(client.query(invalid), /differs from reviewed/);
        await same();
      });
      await client.query(repair);
      await client.query(repair);
      assert.equal(await testCleanupReady(client), true);
      assert.equal(await scheduledCorrectionReady(client), true);
      assert.equal(await quoteHistoryRetentionReady(client), true);
      await ensureDossier();
      assert.equal(await testCleanupReady(client), true);
      assert.deepEqual(await snapshot(), installed, "installation does not change business data or payment policy");
      process.env.SESSION_SECRET = "synthetic_manual_retention_test_only";
      await initializeAdminDeletion();
      await client.query(`INSERT INTO users(id,email) VALUES('manual-test-admin','manual-admin@example.test');
        INSERT INTO user_roles(user_id,role) VALUES('manual-test-admin','admin'),('manual-test-admin','super_admin');
        INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('manual-test-admin',true);
        INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode)
          VALUES('manual-retention-test','TEST-MANUAL-RETAIN','Synthetic origin','Synthetic destination','studio','general_point_to_point')`);
      await client.query(`INSERT INTO manual_sourcing_commands(id,quote_id,key,payload_hash,actor_id,kind,evidence)
        SELECT 'retained-command-'||i,'manual-retention-test','synthetic-'||i,'synthetic','manual-test-admin',
          CASE WHEN i<=2 THEN 'assignment' WHEN i=3 THEN 'assignment_check'
            WHEN i<=10 THEN 'assignment_review' WHEN i<=12 THEN 'confirm' ELSE 'offer' END,
          jsonb_build_object('synthetic',true,'sequence',i)
        FROM generate_series(1,13) i`);
      const receipts = (await client.query("SELECT * FROM manual_sourcing_commands WHERE quote_id=$1 ORDER BY id", ["manual-retention-test"])).rows;
      const service = new AdminDeletionService(async () => { throw new Error("Provider access forbidden"); });
      const actor = { id: "manual-test-admin", activeRole: "super_admin" };
      const preview = await service.preview(actor, "quotes", "manual-retention-test", "production_test");
      assert.equal(preview.canDelete, true, JSON.stringify(preview.blockers));
      await assert.rejects(service.preview({ ...actor, activeRole: "admin" }, "quotes", "manual-retention-test", "production_test"), /SUPERADMIN_REQUIRED/);
      await assert.rejects(client.query("DELETE FROM manual_sourcing_commands WHERE quote_id=$1", ["manual-retention-test"]), /append-only/);
      await service.remove(actor, "quotes", "manual-retention-test", {
        mode: "production_test", previewToken: preview.previewToken, confirmation: preview.confirmationText,
        reason: "Synthetic test only; retain all manual assignment receipts", testNoRealMoney: true, productionAcknowledged: true,
      });
      assert.equal((await client.query("SELECT id FROM quotes WHERE id=$1", ["manual-retention-test"])).rowCount, 0);
      assert.deepEqual((await client.query("SELECT * FROM manual_sourcing_commands WHERE quote_id=$1 ORDER BY id", ["manual-retention-test"])).rows, receipts);
      assert.equal((await client.query("SELECT id FROM quote_history_references WHERE id=$1", ["manual-retention-test"])).rowCount, 1);
      await assert.rejects(client.query("UPDATE manual_sourcing_commands SET kind='rewritten' WHERE quote_id=$1", ["manual-retention-test"]), /append-only/);
      await client.query(repair);
      assert.equal(await testCleanupReady(client), true);
      await t.test("financial evidence and unknown relations still block after the retention repair", async () => {
        await client.query(`INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode)
          VALUES('manual-retention-protected','TEST-MANUAL-PROTECTED','Synthetic origin','Synthetic destination','studio','general_point_to_point');
          INSERT INTO manual_sourcing_commands(id,quote_id,key,payload_hash,actor_id,kind,evidence)
          VALUES('protected-command','manual-retention-protected','protected-key','synthetic','manual-test-admin','assignment','{}');
          INSERT INTO quote_finance_events(quote_id,type,actor_id,reason)
          VALUES('manual-retention-protected','provider.payment_received','manual-test-admin','Synthetic protected financial evidence')`);
        const protectedPreview = await service.preview(actor, "quotes", "manual-retention-protected", "production_test");
        assert.equal(protectedPreview.canDelete, false);
        assert.ok(protectedPreview.blockers.some(b => b.code === "UNREVIEWED_FINANCE_EVIDENCE"));
        await assert.rejects(service.remove(actor, "quotes", "manual-retention-protected", {
          mode: "production_test", previewToken: protectedPreview.previewToken, confirmation: protectedPreview.confirmationText,
          reason: "Synthetic forbidden financial deletion", testNoRealMoney: true, productionAcknowledged: true,
        }));
        await client.query(`CREATE TABLE synthetic_unreviewed_quote_ref(id text PRIMARY KEY, quote_id text);
          INSERT INTO synthetic_unreviewed_quote_ref VALUES('unknown','manual-retention-protected')`);
        try {
          const p = await service.preview(actor, "quotes", "manual-retention-protected", "production_test");
          assert.equal(p.canDelete, false);
          assert.ok(p.blockers.some(b => b.code === "UNREVIEWED_TEST_REFERENCE" && b.table === "synthetic_unreviewed_quote_ref"));
        } finally { await client.query("DROP TABLE synthetic_unreviewed_quote_ref"); }
        assert.equal((await client.query("SELECT id FROM quotes WHERE id='manual-retention-protected'")).rowCount, 1);
        assert.equal((await client.query("SELECT id FROM manual_sourcing_commands WHERE id='protected-command'")).rowCount, 1);
      });
    });
  } finally { client.release(); await closeAccountDatabase(); }
});
