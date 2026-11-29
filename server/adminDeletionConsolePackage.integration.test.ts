import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pool, closeAccountDatabase } from "./db";
import { createTestCleanupConsolePackage } from "./adminDeletion/testCleanupConsolePackage";
import { cleanupRepairGuards } from "./adminDeletion/testCleanupRepairManifest";
import { cleanupGuardMigrations, createCleanupBrowserOpportunity } from "./testSupport/productionTestCleanupFixture";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { ensureQuoteHistoryRetention } from "./adminDeletion/historyRetentionInstall";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { quoteHistoryRetentionReady } from "./adminDeletion/historyRetention";
import { testCleanupReady, testCleanupRoleReady } from "./adminDeletion/testCleanup";
import { installProductionTestCleanup } from "./adminDeletion/testCleanupInstall";
import { ensureServiceAllocation } from "./services/serviceAllocationInstall";
import { AdminDeletionService } from "./adminDeletion/service";

test("collaborator console package is atomic, target-bound and cannot activate wider staffing on restart", { timeout: 120_000 }, async t => {
  assertIsolatedTestTarget(process.env);
  process.env.SESSION_SECRET = "synthetic_console_package_only";
  const client = await pool.connect();
  try {
    await client.query(`INSERT INTO users(id,email) VALUES('sa','console-rehearsal@example.test');
      INSERT INTO user_roles(user_id,role) VALUES('sa','admin'),('sa','super_admin');
      INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('sa',true)`);
    for (const file of cleanupGuardMigrations.filter(name =>
      !["0086_sent_quote_settlement.sql", "0089_toku_api_recovery_guard.sql"].includes(name))) {
      await client.query(await readFile(`migrations/${file}`, "utf8"));
    }
    await ensureQuoteHistoryRetention();
    await initializeAdminDeletion();
    for (const guard of cleanupRepairGuards) {
      const args = "args" in guard ? guard.args : "";
      await client.query(`DROP FUNCTION public.${guard.name}(${args}) CASCADE`);
    }
    await client.query("DROP FUNCTION public.service_allocation_scope_guard() CASCADE");
    const { rows: [target] } = await client.query("SELECT current_database() AS database,current_user AS role");
    const sql = await createTestCleanupConsolePackage(target);
    const snapshot = async () => (await client.query(`SELECT
      (SELECT count(*) FROM public.users) AS users,
      (SELECT count(*) FROM public.user_roles) AS roles,
      (SELECT count(*) FROM public.quote_activity_log) AS activity,
      (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.guard_quote_receipt()'::regprocedure) AS receipt`)).rows[0];
    const original = await snapshot();
    const noRepair = async () => {
      assert.equal((await client.query(`SELECT to_regprocedure('public.guard_sourcing_packet()') IS NULL
        AND to_regprocedure('public.quote_test_cleanup_relations()') IS NULL AS absent`)).rows[0].absent, true);
      assert.deepEqual(await snapshot(), original);
    };
    await t.test("production-target package refuses an isolated database before mutation", async () => {
      await assert.rejects(client.query(await createTestCleanupConsolePackage()), /Wrong database\/role/);
      await noRepair();
    });
    await t.test("selecting only the install statement with unbounded timeouts fails safely", async () => {
      await client.query("RESET statement_timeout; RESET lock_timeout");
      const statement = sql.slice(sql.indexOf("DO $cleanup_install$"), sql.indexOf("RESET lock_timeout;"));
      await assert.rejects(client.query(statement), /complete package with its bounded timeouts/);
      await noRepair();
    });
    await t.test("schema remains Publish-owned; missing tables are not created", async () => {
      await client.query("ALTER TABLE public.service_allocations RENAME TO synthetic_missing_allocations");
      try {
        await assert.rejects(client.query(sql), /Missing structural prerequisite service_allocations/);
        await noRepair();
      } finally { await client.query("ALTER TABLE public.synthetic_missing_allocations RENAME TO service_allocations"); }
    });
    await t.test("unknown guard body aborts rather than overwriting it", async () => {
      await client.query("CREATE FUNCTION public.guard_sourcing_packet() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$");
      try { await assert.rejects(client.query(sql), /Unreviewed predecessor/); }
      finally { await client.query("DROP FUNCTION public.guard_sourcing_packet()"); }
      await noRepair();
    });
    await t.test("failure at the end rolls back prerequisite restoration and cleanup together", async () => {
      const fault = sql.replace("RAISE NOTICE 'Cleanup safeguards verified; no opportunities deleted';",
        "RAISE EXCEPTION 'Synthetic final verification failure';");
      assert.notEqual(fault, sql);
      await assert.rejects(client.query(fault), /Synthetic final verification failure/);
      await noRepair();
    });
    await client.query(sql);
    assert.equal(await testCleanupReady(client), true);
    assert.equal(await quoteHistoryRetentionReady(client), true);
    assert.equal(await testCleanupRoleReady(client), true);
    const receipt = (await client.query("SELECT prosrc AS body FROM pg_proc WHERE oid='public.guard_quote_receipt()'::regprocedure")).rows[0].body;
    assert.doesNotMatch(receipt, /quote_historical_payment_terms|toku_api_recovery:/);
    const installed = await snapshot();
    assert.deepEqual({ ...installed, receipt: original.receipt }, original, "no business records or roles changed");
    await t.test("the existing installer recognizes the console contract and reruns do not rewrite it", async () => {
      assert.equal(await installProductionTestCleanup(client), "ready");
      await client.query(sql);
      assert.deepEqual(await snapshot(), installed);
    });
    await t.test("startup cannot replay allocation guards over cleanup or enable the wider feature", async () => {
      const before = (await client.query(`SELECT pg_get_triggerdef(oid) AS body FROM pg_trigger
        WHERE tgrelid='public.service_allocation_receipts'::regclass AND tgname='allocation_receipt_retained'`)).rows[0].body;
      assert.equal(await ensureServiceAllocation(), false);
      assert.equal((await client.query("SELECT to_regprocedure('public.service_allocation_scope_guard()') IS NULL AS absent")).rows[0].absent, true);
      assert.equal((await client.query(`SELECT pg_get_triggerdef(oid) AS body FROM pg_trigger
        WHERE tgrelid='public.service_allocation_receipts'::regclass AND tgname='allocation_receipt_retained'`)).rows[0].body, before);
      assert.equal(await testCleanupReady(client), true);
    });
    await t.test("console drift is rejected and the installed body is not silently repaired", async () => {
      await client.query("ALTER TABLE public.quote_bids DISABLE TRIGGER sourcing_bid_guard");
      try {
        await assert.rejects(client.query(sql), /Partial or drifted cleanup contract/);
        assert.equal(await testCleanupReady(client), false);
      } finally { await client.query("ALTER TABLE public.quote_bids ENABLE TRIGGER sourcing_bid_guard"); }
    });
    const offer = await createCleanupBrowserOpportunity("console-sent-test", false);
    const service = new AdminDeletionService(async () => { throw new Error("No provider calls allowed"); });
    const preview = await service.preview({ id: "sa", activeRole: "super_admin" }, "quotes", offer.quoteId, "production_test");
    assert.equal(preview.canDelete, true, JSON.stringify(preview.blockers));
    assert.equal((await client.query("SELECT count(*)::integer AS count FROM public.quotes WHERE id=$1", [offer.quoteId])).rows[0].count, 1);
  } finally { client.release(); await closeAccountDatabase(); }
});
