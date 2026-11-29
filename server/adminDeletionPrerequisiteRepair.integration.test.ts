import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pool, closeAccountDatabase } from "./db";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { cleanupGuardMigrations, createCleanupBrowserOpportunity } from "./testSupport/productionTestCleanupFixture";
import { rehearseTestCleanupPrerequisiteRepair } from "./testSupport/testCleanupPrerequisiteRepair";
import { ensureQuoteHistoryRetention } from "./adminDeletion/historyRetentionInstall";
import { quoteHistoryRetentionReady } from "./adminDeletion/historyRetention";
import { installProductionTestCleanup } from "./adminDeletion/testCleanupInstall";
import { testCleanupReady, testCleanupRoleReady } from "./adminDeletion/testCleanup";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { AdminDeletionService } from "./adminDeletion/service";
import { financeCommand } from "./services/quoteFinance";

test("cleanup prerequisite repair rehearses the deployed predecessor without financial feature activation", { timeout: 180_000 }, async t => {
  assertIsolatedTestTarget(process.env);
  process.env.SESSION_SECRET = "synthetic_prerequisite_rehearsal";
  const client = await pool.connect();
  const missingFunctions = [
    "guard_sourcing_packet()", "guard_sourcing_round()", "guard_round_bid()",
    "protect_service_confirmation_intent()", "retain_service_allocation_evidence()",
    "invalidate_service_preparation(character varying,text,text)",
  ];
  const functionDefinitions = async () => (await client.query(`SELECT p.proname,pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.oid=ANY(
      SELECT to_regprocedure(s) FROM unnest($1::text[]) AS signatures(s))
    ORDER BY p.proname`, [missingFunctions.map(s => `public.${s}`)])).rows;
  const noRepair = async () => assert.deepEqual(await functionDefinitions(), []);
  const receiptDefinition = async () => (await client.query(
    "SELECT pg_get_functiondef('public.guard_quote_receipt()'::regprocedure) AS body")).rows[0].body as string;
  try {
    await client.query(`INSERT INTO users(id,email) VALUES('sa','cleanup-rehearsal@example.test');
      INSERT INTO user_roles(user_id,role) VALUES('sa','admin'),('sa','super_admin');
      INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('sa',true)`);
    // Actual reviewed predecessors, with NO historical-payment or API recovery
    // migration. All records and table definitions are isolated synthetic data.
    for (const file of cleanupGuardMigrations.filter(name =>
      !["0086_sent_quote_settlement.sql", "0089_toku_api_recovery_guard.sql"].includes(name))) {
      await client.query(await readFile(`migrations/${file}`, "utf8"));
    }
    await ensureQuoteHistoryRetention();
    await initializeAdminDeletion();
    const receiptBefore = await receiptDefinition();
    assert.equal((await client.query("SELECT md5(prosrc) AS hash FROM pg_proc WHERE oid='public.guard_quote_receipt()'::regprocedure"))
      .rows[0].hash, "24d746b8fef3dd64c098be54132a2825", "reproduces the exact inspected production predecessor");
    for (const signature of missingFunctions) await client.query(`DROP FUNCTION public.${signature} CASCADE`);
    await noRepair();

    await t.test("refuses a client outside the isolated runner target before opening a transaction", async () => {
      const original = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";
      try { await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /Unsafe test database target/); }
      finally { process.env.NODE_ENV = original; }
      await noRepair();
    });
    await t.test("missing structural tables are blockers, not an invitation to install schema", async () => {
      for (const table of ["service_confirmations", "service_allocations", "service_allocation_receipts",
        "service_vehicle_requests", "quote_vehicle_selections", "personnel_credential_decisions", "personnel_operational_profiles"]) {
        await client.query(`ALTER TABLE public.${table} RENAME TO rehearsal_absent_table`);
        try {
          await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /Structural prerequisite missing/);
          await noRepair();
          assert.equal((await client.query("SELECT to_regclass($1) IS NULL AS absent", [`public.${table}`])).rows[0].absent, true);
        } finally { await client.query(`ALTER TABLE public.rehearsal_absent_table RENAME TO ${table}`); }
      }
    });
    await t.test("column drift also stops before writes", async () => {
      await client.query("ALTER TABLE public.service_allocations RENAME COLUMN draft TO rehearsal_missing_column");
      try {
        await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /service_allocations.draft/);
        await noRepair();
      } finally { await client.query("ALTER TABLE public.service_allocations RENAME COLUMN rehearsal_missing_column TO draft"); }
    });
    await t.test("does not repair a missing current-role contract or alter role allocations", async () => {
      const original = (await client.query("SELECT pg_get_functiondef('public.platform_role_guard_contract()'::regprocedure) AS body")).rows[0].body;
      await client.query("DROP FUNCTION public.platform_role_guard_contract()");
      try {
        await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /current-role prerequisite/);
        await assert.rejects(installProductionTestCleanup(client), /current-role authority/);
        await noRepair();
      } finally { await client.query(original); }
    });
    await t.test("unknown function or trigger predecessors require separate review", async () => {
      await client.query("CREATE FUNCTION public.guard_sourcing_packet() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$");
      try { await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /Unreviewed guard predecessor/); }
      finally { await client.query("DROP FUNCTION public.guard_sourcing_packet()"); }
      await client.query(`CREATE TRIGGER sourcing_packet_guard BEFORE UPDATE OR DELETE ON public.sourcing_commitments
        FOR EACH ROW EXECUTE FUNCTION public.guard_quote_scope_write()`);
      try {
        await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /Unreviewed trigger predecessor/);
        await noRepair();
      } finally { await client.query("DROP TRIGGER sourcing_packet_guard ON public.sourcing_commitments"); }
    });
    await t.test("never overwrites an unknown receipt body", async () => {
      await client.query("CREATE OR REPLACE FUNCTION public.guard_quote_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$");
      const unknown = await receiptDefinition();
      try {
        await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /Unreviewed receipt predecessor/);
        assert.equal(await receiptDefinition(), unknown);
        await noRepair();
      } finally { await client.query(receiptBefore); }
    });
    await t.test("mid-install failure rolls back every function and binding", async () => {
      const original = client.query.bind(client);
      client.query = (async (...args: any[]) => {
        if (typeof args[0] === "string" && args[0].startsWith("CREATE TRIGGER service_confirmation_immutable")) {
          throw new Error("Synthetic mid-repair fault");
        }
        return original(...args as [any]);
      }) as typeof client.query;
      try { await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /Synthetic mid-repair fault/); }
      finally { client.query = original; }
      await noRepair();
      assert.equal((await client.query(`SELECT count(*)::integer AS count FROM pg_trigger
        WHERE tgname IN ('sourcing_packet_guard','sourcing_round_guard','sourcing_bid_guard')`)).rows[0].count, 0);
    });
    await t.test("advisory lock contention times out and does not install anything", async () => {
      const other = await pool.connect();
      try {
        await other.query("BEGIN");
        await other.query("SELECT pg_advisory_xact_lock(hashtext('production_test_cleanup_install_v1'))");
        await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /lock timeout/);
        await noRepair();
      } finally { await other.query("ROLLBACK"); other.release(); }
    });

    assert.equal(await rehearseTestCleanupPrerequisiteRepair(client), "installed");
    const installed = await functionDefinitions();
    assert.equal(installed.length, 6);
    assert.equal(await rehearseTestCleanupPrerequisiteRepair(client), "ready");
    assert.deepEqual(await functionDefinitions(), installed, "repeat does not rewrite reviewed guards");
    assert.equal(await receiptDefinition(), receiptBefore, "prerequisite repair does not touch receipt policy");
    assert.equal(await quoteHistoryRetentionReady(client), true);
    assert.equal(await testCleanupRoleReady(client), true);

    await t.test("disabled bindings stay disabled and are rejected, never silently repaired", async () => {
      await client.query("ALTER TABLE public.quote_bids DISABLE TRIGGER sourcing_bid_guard");
      try { await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /Unreviewed trigger predecessor/); }
      finally { await client.query("ALTER TABLE public.quote_bids ENABLE TRIGGER sourcing_bid_guard"); }
    });
    await t.test("even a partial cleanup function without its relations registry blocks reinstall", async () => {
      await client.query("CREATE FUNCTION public.quote_test_cleanup_partial() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$");
      try { await assert.rejects(installProductionTestCleanup(client), /contract drift/); }
      finally { await client.query("DROP FUNCTION public.quote_test_cleanup_partial()"); }
    });
    await t.test("cleanup installation rolls back rather than reporting ready with a required table absent", async () => {
      await client.query("ALTER TABLE public.quote_vehicle_selections RENAME TO rehearsal_absent_table");
      try {
        await assert.rejects(installProductionTestCleanup(client), /verification failed/);
        assert.equal(await receiptDefinition(), receiptBefore, "guard wrapping was rolled back");
        assert.equal((await client.query("SELECT to_regprocedure('public.quote_test_cleanup_relations()') IS NULL AS absent")).rows[0].absent, true);
      } finally { await client.query("ALTER TABLE public.rehearsal_absent_table RENAME TO quote_vehicle_selections"); }
    });
    assert.equal(await installProductionTestCleanup(client), "installed");
    assert.equal(await installProductionTestCleanup(client), "ready");
    assert.equal(await testCleanupReady(client), true);
    await assert.rejects(rehearseTestCleanupPrerequisiteRepair(client), /Cleanup contract already present/);
    assert.equal(await quoteHistoryRetentionReady(client), true);
    assert.equal(await testCleanupRoleReady(client), true);
    const receiptAfter = await receiptDefinition();
    assert.doesNotMatch(receiptAfter, /quote_historical_payment_terms|toku_api_recovery:/);
    assert.match(receiptAfter, /platform_actor_has_permission\(actor,'capability:quotes:finance'\)/);
    assert.match(receiptAfter, /Toku receipts require authenticated webhook processing/);
    const unchangedPolicy = receiptAfter.replace(
      "\n IF public.quote_test_cleanup_permits(TG_TABLE_NAME,to_jsonb(OLD),TG_OP,to_jsonb(NEW)) THEN\n IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;\n END IF;", "");
    assert.equal(unchangedPolicy, receiptBefore, "only the reviewed cleanup exception changes the original function");

    const service = new AdminDeletionService(async () => { throw new Error("Provider calls are forbidden in this rehearsal"); });
    const actor = { id: "sa", activeRole: "super_admin" };
    await t.test("real guarded service produces an actionable preview only for a non-impersonating superadmin", async () => {
      const offer = await createCleanupBrowserOpportunity("rehearsed-sent", false);
      const preview = await service.preview(actor, "quotes", offer.quoteId, "production_test");
      assert.equal(preview.canDelete, true, JSON.stringify(preview.blockers));
      await assert.rejects(service.preview({ ...actor, impersonating: true }, "quotes", offer.quoteId, "production_test"));
      await assert.rejects(service.preview({ ...actor, activeRole: "ventas" }, "quotes", offer.quoteId, "production_test"));
      assert.equal((await client.query("SELECT count(*)::integer AS count FROM public.quotes WHERE id=$1", [offer.quoteId])).rows[0].count, 1,
        "preview never deletes its target");
    });
    await t.test("historical generated-only receipts remain eligible without enabling new payment commands", async () => {
      const offer = await createCleanupBrowserOpportunity("rehearsed-paid", false);
      // The current mark-paid command independently requires the later
      // settlement contract. Preserve that explicit blocker, not a fallback or
      // hidden installation merely to make this older-schema test pass.
      await assert.rejects(financeCommand(offer.quoteId, { action: "mark_paid", key: randomUUID(), offerRevisionId: offer.id }, "sa"),
        (error: any) => error.details?.code === "QUOTE_PAYMENT_SETUP_REQUIRED");
      assert.equal((await client.query("SELECT count(*)::integer AS count FROM public.quote_payment_receipts WHERE quote_id=$1",
        [offer.quoteId])).rows[0].count, 0);
      // Reproduce an already-saved historical attestation through the REAL
      // receipt/finance triggers; no trigger is disabled and no app command is
      // claimed to have generated it on the older contract.
      const receipt = randomUUID(), key = randomUUID();
      const evidence = `admin-attestation:${offer.quoteId}:${key}`;
      await client.query("BEGIN");
      try {
        await client.query("SELECT set_config('app.quote_actor','sa',true),set_config('app.platform_role','super_admin',true)");
        await client.query(`INSERT INTO public.quote_payment_receipts(id,quote_id,offer_revision_id,key,fingerprint,
          source,amount,currency,reference,evidence_reference,effective_at,transaction_fee,fee_evidence,status,actor_id)
          VALUES($1,$2,$3,$4,'synthetic-historical-attestation','external_other',10000,'MXN',$5,$6,
            clock_timestamp()-interval '1 minute',0,'','awaiting_validation','sa')`,
        [receipt, offer.quoteId, offer.id, key, `manual-payment:${offer.quoteId}:${offer.id}`, evidence]);
        for (const event of [
          { type: "receipt.recorded", entity: receipt, reason: "manual_payment_attestation", data: {} },
          { type: "payment.manual_attestation", entity: key, reason: "Synthetic historical exact-revision attestation",
            data: { receiptId: receipt, requestFingerprint: "synthetic-historical-attestation",
              offerRevisionId: offer.id, currency: "MXN", amount: "10000.00", supportingEvidenceProvided: false } },
          { type: "receipt.verified", entity: receipt, reason: "Explicit administrator payment confirmation", data: {} },
        ]) {
          await client.query(`INSERT INTO public.quote_finance_events(quote_id,entity_id,type,actor_id,reason,evidence_reference,data)
            VALUES($1,$2,$3,'sa',$4,$5,$6::jsonb)`, [offer.quoteId, event.entity, event.type, event.reason, evidence, JSON.stringify(event.data)]);
        }
        await client.query(`UPDATE public.quote_payment_receipts SET status='verified',verified_by='sa',verified_at=clock_timestamp()
          WHERE id=$1`, [receipt]);
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      await assert.rejects(client.query("DELETE FROM public.quote_payment_receipts WHERE quote_id=$1", [offer.quoteId]), /cannot be deleted/);
      const preview = await service.preview(actor, "quotes", offer.quoteId, "production_test");
      assert.equal(preview.canDelete, true, JSON.stringify(preview.blockers));
      assert.equal(preview.evidenceClassification, "generated_manual_attestation_only");
      assert.equal((await service.preview(actor, "quotes", offer.quoteId)).canDelete, false);
      await service.remove(actor, "quotes", offer.quoteId, { mode: "production_test",
        previewToken: preview.previewToken, confirmation: preview.confirmationText,
        reason: "Exact synthetic no-real-money test", testNoRealMoney: true, productionAcknowledged: true });
      assert.equal((await client.query("SELECT count(*)::integer AS count FROM public.quotes WHERE id=$1", [offer.quoteId])).rows[0].count, 0);
    });
    await t.test("external or uncertain receipt evidence still blocks test cleanup on the earlier contract", async () => {
      const offer = await createCleanupBrowserOpportunity("rehearsed-uncertain", false);
      await client.query(`INSERT INTO public.quote_payment_receipts(quote_id,offer_revision_id,key,fingerprint,
        source,amount,currency,reference,evidence_reference,effective_at,transaction_fee,fee_evidence,status,actor_id)
        VALUES($1,$2,$3,'synthetic-bank-reference','bank_transfer',10000,'MXN',
          'synthetic-external-bank-reference','synthetic-supporting-evidence',
          clock_timestamp()-interval '1 minute',0,'','awaiting_validation','sa')`,
      [offer.quoteId, offer.id, randomUUID()]);
      const preview = await service.preview(actor, "quotes", offer.quoteId, "production_test");
      assert.equal(preview.canDelete, false);
      assert.ok(preview.blockers.some(block => block.code === "REAL_OR_UNCERTAIN_PAYMENT"));
    });
    await t.test("current-role readiness cannot go stale after cleanup installation", async () => {
      const original = (await client.query("SELECT pg_get_functiondef('public.platform_role_guard_contract()'::regprocedure) AS body")).rows[0].body;
      await client.query("DROP FUNCTION public.platform_role_guard_contract()");
      try { assert.equal(await testCleanupReady(client), false); }
      finally { await client.query(original); }
      assert.equal(await testCleanupReady(client), true);
    });
  } finally {
    client.release();
    await closeAccountDatabase();
  }
});
