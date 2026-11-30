import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { db, pool, closeAccountDatabase } from "./db";
import { sql } from "drizzle-orm";
import { AdminDeletionService } from "./adminDeletion/service";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { ensureQuoteHistoryRetention } from "./adminDeletion/historyRetentionInstall";
import { installProductionTestCleanup } from "./adminDeletion/testCleanupInstall";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { financeCommand } from "./services/quoteFinance";
import { serviceAllocationCommand } from "./services/serviceAllocation";
import { finalReviewContext } from "./services/finalOffers";
import { COMMERCIAL_POLICY } from "@shared/quoteFinance";
import { quotes, quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions, quoteOfferPaymentWindows } from "@shared/schema";
import { eq } from "drizzle-orm";
import { cleanupGuardMigrations } from "./testSupport/productionTestCleanupFixture";
import { applyEventFacts } from "./services/toku/webhooks";
import { testCleanupReady } from "./adminDeletion/testCleanup";

test("production test cleanup uses real guards, independent financial evidence and permanent history", { timeout: 180_000 }, async t => {
  assertIsolatedTestTarget(process.env);
  process.env.SESSION_SECRET = "synthetic_production_cleanup_only";
  const service = new AdminDeletionService(async () => { throw new Error("No provider calls allowed"); });
  const actor = { id: "test-cleaner", activeRole: "super_admin" };
  let serial = 0;
  const preview = (id: string) => service.preview(actor, "quotes", id, "production_test");
  const remove = (p: Awaited<ReturnType<typeof preview>>, extra = {}) => service.remove(actor, "quotes", p.id, {
    mode: "production_test", previewToken: p.previewToken, confirmation: p.confirmationText,
    reason: "Synthetic exact test with no real funds", testNoRealMoney: true, productionAcknowledged: true, ...extra,
  });
  const fixture = async (paid = false) => {
    const id = `test-opportunity-${++serial}`;
    let [q] = await db.insert(quotes).values({ id, quoteNumber: `TEST-${serial}`, userId: "test-client",
      fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
      serviceMode: "general_point_to_point", isPartial: false, workflowMode: "dispatch",
      contactName: "Synthetic client", contactEmail: "client@example.test", contactPhone: "+525555555555",
      moveDate: new Date(Date.now() + 10 * 86400_000),
    }).returning();
    [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review",
      priceProposalVersion: 1, priceProposalAmount: "10000.00", priceProposalCurrency: "MXN" }).where(eq(quotes.id, id)).returning();
    await pool.query("INSERT INTO inventory_items(quote_id,item_name,quantity) VALUES($1,'Synthetic item',1)", [id]);
    const context = await finalReviewContext(db, q);
    const start = new Date(Date.now() + 240 * 3600_000), sent = new Date(Date.now() - 3600_000), expires = new Date(Date.now() + 36 * 3600_000);
    const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: id, version: 1, amount: "10000.00",
      currency: "MXN", sentBy: actor.id, deadline: expires, snapshot: { fingerprints: context.fingerprints,
        paymentPolicy: COMMERCIAL_POLICY, agreedServiceStart: start.toISOString(), serviceTimezone: "America/Mexico_City",
        quote: q }, paymentRequest: { amount: "10000.00", currency: "MXN", instructions: "Synthetic only" } }).returning();
    await db.insert(quoteFinalOfferStates).values({ quoteId: id, offerRevisionId: offer.id, deliveryState: "accepted",
      acceptedAt: sent, providerEvidence: { offerRevisionId: offer.id, recipient: q.contactEmail }, sendKey: randomUUID(), pdfEs: "synthetic", pdfEn: "synthetic" });
    await db.insert(quoteCustomerDecisions).values({ quoteId: id, offerRevisionId: offer.id, decision: "offer_sent", actorId: actor.id });
    await db.insert(quoteOfferPaymentWindows).values({ quoteId: id, offerRevisionId: offer.id, sentAt: sent,
      expiresAt: expires, timezone: "America/Mexico_City", serviceStart: start, policy: COMMERCIAL_POLICY });
    await pool.query("UPDATE quotes SET commercial_stage='sent',workflow_status='sent' WHERE id=$1", [id]);
    if (paid) {
      await financeCommand(id, { action: "mark_paid", key: randomUUID(), offerRevisionId: offer.id }, actor.id);
      await financeCommand(id, { action: "confirm_booking", offerRevisionId: offer.id,
        reason: "Synthetic explicit booking confirmation" }, actor.id);
    }
    return { id, offer };
  };
  const link = async (f: Awaited<ReturnType<typeof fixture>>, provider = false) => {
    const id = randomUUID();
    await pool.query(`INSERT INTO toku_links(id,key,payload_hash,token_hash,token,customer_name,customer_email,
      customer_phone,concept,amount,quote_id,offer_revision_id,creator_id,status,dry_run,methods,delivery,
      wants_factura,publico_general,fiscal,expires_at,account_id,provider_session_id,provider_customer_id)
      VALUES($1,$1,'synthetic',$1,$1,'Test','test@example.test','+525555555555','Synthetic',10000,$2,$3,$4,$5,false,
        '[]','copy',false,true,'{}',now()+interval '1 day','synthetic-account',$6,'synthetic-customer')`,
    [id, f.id, f.offer.id, actor.id, provider ? "open" : "approval_required", provider ? `synthetic-session-${id}` : null]);
    return id;
  };
  try {
    await pool.query(`INSERT INTO users(id,email) VALUES('test-cleaner','cleaner@example.test'),('test-client','client@example.test');
      INSERT INTO user_roles(user_id,role) VALUES('test-cleaner','admin'),('test-cleaner','super_admin');
      INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('test-cleaner',true)`);
    for (const file of cleanupGuardMigrations) await pool.query(await readFile(`migrations/${file}`, "utf8"));
    await ensureQuoteHistoryRetention();
    await initializeAdminDeletion();
    const missing = await fixture();
    assert.ok((await preview(missing.id)).blockers.some(b => b.code === "TEST_CLEANUP_GUARDS_NOT_READY"));
    const client = await pool.connect();
    try {
      const original = (await client.query("SELECT pg_get_functiondef('guard_quote_delete()'::regprocedure) body")).rows[0].body;
      await client.query("CREATE OR REPLACE FUNCTION guard_quote_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic drift'; END $$");
      await assert.rejects(installProductionTestCleanup(client), /Unreviewed cleanup guard body/);
      assert.equal((await client.query("SELECT to_regprocedure('quote_test_cleanup_report(text)') IS NULL absent")).rows[0].absent, true, "whole installation rolled back");
      await client.query(original);
      assert.equal(await installProductionTestCleanup(client), "installed"); assert.equal(await installProductionTestCleanup(client), "ready");
    }
    finally { client.release(); }

    await t.test("missing CRM approval storage is named before preview; restoring it does not approve delivery", async () => {
      const f = await fixture();
      await pool.query("ALTER TABLE crm_release_approvals RENAME TO synthetic_hidden_crm_approvals");
      const c = await pool.connect();
      try {
        // Reproduce the deployed problem: function/trigger hashes alone passed.
        assert.equal((await c.query("SELECT quote_test_cleanup_ready() AS ready")).rows[0].ready, true);
        assert.equal(await testCleanupReady(c), false);
        const p = await preview(f.id);
        assert.equal(p.canDelete, false);
        assert.ok(p.blockers.some(b => b.code === "TEST_CLEANUP_SCHEMA_MISSING" &&
          b.table === "crm_release_approvals" && b.detail?.includes("outbox_id")));
        await assert.rejects(remove(p), /TEST_CLEANUP_GUARDS_NOT_READY/);
        assert.equal((await c.query("SELECT count(*)::int AS n FROM quotes WHERE id=$1", [f.id])).rows[0].n, 1);
      } finally {
        await pool.query("ALTER TABLE synthetic_hidden_crm_approvals RENAME TO crm_release_approvals");
        c.release();
      }
      assert.equal((await preview(f.id)).canDelete, true);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM crm_release_approvals")).rows[0].n, 0);
    });
    await t.test("closed-lost tests and their owned inventory can be removed without granting other roles access", async () => {
      const f = await fixture();
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT set_config('app.quote_actor',$1,true),set_config('app.platform_role','super_admin',true),set_config('app.quote_reason','Synthetic closed-lost test',true)", [actor.id]);
        await c.query("UPDATE quotes SET commercial_stage='lost',workflow_status='closed_lost' WHERE id=$1", [f.id]);
        await c.query("INSERT INTO quote_finance_events(quote_id,type,actor_id,reason) VALUES($1,'quote.lost',$2,'Synthetic lost test')", [f.id, actor.id]);
        await c.query(`INSERT INTO dossier_binary_objects(quote_id,source,source_id,target,object_key,byte_size,sha256,fingerprint)
          VALUES($1::text,'synthetic',$1::text,'synthetic',$1::text,1,'synthetic','synthetic')`, [f.id]);
        await c.query("COMMIT");
      } catch (error) { await c.query("ROLLBACK"); throw error; }
      finally { c.release(); }
      const p = await preview(f.id);
      assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
      assert.ok(p.affected.some(row => row.table === "inventory_items" && row.count === 1));
      for (const forbidden of [
        { id: actor.id, activeRole: "admin" },
        { id: "test-client", activeRole: "super_admin" },
        { ...actor, impersonating: true },
      ]) {
        await assert.rejects(service.preview(forbidden, "quotes", f.id, "production_test"), /SUPERADMIN_REQUIRED/);
        await assert.rejects(service.remove(forbidden, "quotes", f.id, {
          mode: "production_test", previewToken: p.previewToken, confirmation: p.confirmationText,
          reason: "Synthetic forbidden request", testNoRealMoney: true, productionAcknowledged: true,
        }), /SUPERADMIN_REQUIRED/);
      }
      await remove(p);
      assert.equal((await pool.query("SELECT id FROM quotes WHERE id=$1", [f.id])).rowCount, 0);
      assert.equal((await pool.query("SELECT id FROM inventory_items WHERE quote_id=$1", [f.id])).rowCount, 0);
      assert.equal((await pool.query("SELECT id FROM quote_finance_events WHERE quote_id=$1", [f.id])).rowCount, 0);
      assert.equal((await pool.query("SELECT source_id FROM dossier_binary_objects WHERE quote_id=$1", [f.id])).rowCount, 1,
        "retained file inventory must survive deletion of the lost test");
    });

    await t.test("sent and manual-paid test descendants delete atomically; histories and shared accounts remain", async () => {
      for (const paid of [false, true]) {
        const f = await fixture(paid);
        await pool.query(`INSERT INTO quote_status_history(quote_id,to_status,actor_id) VALUES($1,'pending',$2)`, [f.id, actor.id]);
        await pool.query(`INSERT INTO quote_activity_log(quote_id,action_type,description,actor_id) VALUES($1,'quote_created','Synthetic',$2)`, [f.id, actor.id]);
        const original = (await pool.query("SELECT to_jsonb(t) row FROM quote_status_history t WHERE quote_id=$1", [f.id])).rows;
        assert.equal((await service.preview(actor, "quotes", f.id)).canDelete, false, "ordinary flow remains protected");
        const p = await preview(f.id);
        assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
        assert.equal(p.evidenceClassification, paid ? "generated_manual_attestation_only" : "no_recorded_money");
        await assert.rejects(pool.query("DELETE FROM quote_offer_revisions WHERE quote_id=$1", [f.id]));
        await remove(p);
        assert.equal((await pool.query("SELECT id FROM quotes WHERE id=$1", [f.id])).rowCount, 0);
        assert.deepEqual((await pool.query("SELECT to_jsonb(t) row FROM quote_status_history t WHERE quote_id=$1", [f.id])).rows, original);
        assert.equal((await pool.query("SELECT id FROM quote_history_references WHERE id=$1", [f.id])).rowCount, 1);
        const audit = (await pool.query("SELECT * FROM admin_deletion_operations WHERE target_id=$1", [f.id])).rows[0];
        assert.equal(audit.details.mode, "production_test");
        assert.equal(audit.actor_id, actor.id);
        assert.ok(audit.details.manifest.some((r: any) => r.tab === "quote_offer_revisions" && r.count === 1));
        await assert.rejects(pool.query("DELETE FROM admin_deletion_operations WHERE id=$1", [audit.id]), /permanent/);
        await assert.rejects(pool.query("UPDATE admin_deletion_operations SET details='{}' WHERE id=$1", [audit.id]), /permanent/);
        await assert.rejects(pool.query("INSERT INTO quote_finance_events(quote_id,type,reason) VALUES($1,'late','synthetic')", [f.id]), /live opportunity/);
        await assert.rejects(pool.query(`INSERT INTO quotes(id,from_address,to_address,home_size) VALUES($1,'A','B','studio')`, [f.id]));
        assert.deepEqual(await remove(p), { deleted: true, kind: "quotes", id: f.id }, "replay does not duplicate cleanup");
      }
      assert.equal((await pool.query("SELECT id FROM users WHERE id IN ('test-client','test-cleaner')")).rowCount, 2);
    });
    await t.test("mode, attestation, role, impersonation and stale evidence cannot be forged", async () => {
      const f = await fixture(), p = await preview(f.id);
      await assert.rejects(remove(p, { mode: "ordinary" }), /REFRESH_PREVIEW/);
      await assert.rejects(remove(p, { testNoRealMoney: false }), /TEST_ATTESTATION_REQUIRED/);
      await assert.rejects(remove(p, { confirmation: "ELIMINAR PRUEBA otro" }), /CONFIRMATION_MISMATCH/);
      await assert.rejects(service.preview({ ...actor, impersonating: true }, "quotes", f.id, "production_test"), /SUPERADMIN_REQUIRED/);
      await assert.rejects(service.preview({ ...actor, activeRole: "ventas" }, "quotes", f.id, "production_test"), /SUPERADMIN_REQUIRED/);
      await pool.query("INSERT INTO quote_activity_log(quote_id,action_type,description) VALUES($1,'late','Synthetic late event')", [f.id]);
      await assert.rejects(remove(p), /REFRESH_PREVIEW/);
    });
    await t.test("real, refunded and pending Toku transactions block without any quote receipt", async () => {
      for (const status of ["succeeded", "refunded", "pending", "failed"]) {
        const f = await fixture(), lid = await link(f, true), reference = `synthetic-transaction-${randomUUID()}`;
        await pool.query(`INSERT INTO toku_transactions(provider_id,link_id,event_id,customer_id,account_id,amount,currency,method,status,effective_at)
          VALUES($1,$2,'synthetic-event','synthetic-customer','synthetic-account',10000,'MXN','card',$3,now())`, [reference, lid, status]);
        const p = await preview(f.id);
        assert.equal(p.canDelete, false);
        assert.ok(p.blockers.some(b => b.code === "TOKU_TRANSACTION_BLOCKS_DELETION" && b.detail === `${reference} · ${status}`));
        assert.equal((await pool.query("SELECT id FROM quote_payment_receipts WHERE quote_id=$1", [f.id])).rowCount, 0);
        await assert.rejects(remove(p), /DELETION_BLOCKED/);
        assert.equal((await pool.query("SELECT provider_id FROM toku_transactions WHERE link_id=$1", [lid])).rowCount, 1);
      }
    });
    await t.test("an unused link is retained, never mistaken for a transaction, and cannot be activated after cleanup", async () => {
      const f = await fixture(true), lid = await link(f);
      await pool.query(`INSERT INTO toku_operations(id,key,link_id,kind,payload,payload_hash,state,dry_run,actor_id)
        VALUES($1,$1,$2,'create',$3,'synthetic','approval_required',false,$4)`, [randomUUID(), lid, JSON.stringify({ linkId: lid }), actor.id]);
      const p = await preview(f.id);
      assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
      await remove(p);
      assert.equal((await pool.query("SELECT id FROM toku_links WHERE id=$1", [lid])).rowCount, 1);
      await assert.rejects(pool.query("UPDATE toku_operations SET state='sending' WHERE link_id=$1", [lid]), /Retired opportunity/);
      assert.equal((await pool.query("SELECT id FROM quote_finance_events WHERE quote_id=$1", [f.id])).rowCount, 0);
      // Unexpected late authenticated provider facts remain correlatable. The
      // local ledger/job/outbox must not be recreated.
      process.env.TOKU_ACCOUNT_ID = "synthetic-account";
      const session = `synthetic-late-session-${lid}`;
      await pool.query("UPDATE toku_links SET provider_session_id=$2 WHERE id=$1", [lid, session]);
      const providerId = `synthetic-late-payment-${randomUUID()}`;
      await db.transaction(tx => applyEventFacts(tx, { eventId: randomUUID() }, { kind: "transaction", data: {
        transaction: { id: providerId, type: "PAYMENT", status: "SUCCESS", id_account: "synthetic-account",
          id_checkout_session: session, amount: 10000, currency: "MXN", transaction_date: new Date(Date.now() - 1000).toISOString() },
        customer: { id: "synthetic-customer" },
      } }));
      assert.equal((await pool.query("SELECT reconciliation FROM toku_transactions WHERE provider_id=$1", [providerId])).rows[0].reconciliation, "retired_opportunity_requires_review");
      assert.equal((await pool.query("SELECT id FROM quote_payment_receipts WHERE quote_id=$1", [f.id])).rowCount, 0);
      assert.equal((await pool.query("SELECT id FROM operational_services WHERE quote_id=$1", [f.id])).rowCount, 0);
      // A resolved review remains permanent evidence, not a global pending hold.
      await pool.query("UPDATE toku_reconciliation SET state='resolved' WHERE provider_id=$1", [providerId]);
    });
    await t.test("owned assignments and reservations release resources without deleting Mover assets or another job", async () => {
      const f = await fixture(true);
      await pool.query(`INSERT INTO mover_profiles(id,user_id,company_name,partner_status,onboarding_complete)
        VALUES('cleanup-mover','test-client','Synthetic Mover','active',true)`);
      await pool.query(`INSERT INTO companies(id,name,mover_profile_id,classification,is_active)
        VALUES('cleanup-company','Synthetic Mover','cleanup-mover','partner',true)`);
      await pool.query(`INSERT INTO partner_vehicles(id,mover_profile_id,name,registration) VALUES('cleanup-truck','cleanup-mover','Synthetic truck','SYNTHETIC')`);
      await pool.query(`INSERT INTO partner_crews(id,mover_profile_id,name,identity_kind)
        VALUES('cleanup-person','cleanup-mover','Synthetic person','individual')`);
      const aid = randomUUID();
      await pool.query(`INSERT INTO dispatch_assignments(id,quote_id,mover_profile_id,starts_at,ends_at)
        VALUES($1,$2,'cleanup-mover',now()+interval '1 day',now()+interval '1 day 3 hours')`, [aid, f.id]);
      await pool.query("UPDATE operational_services SET assignment_id=$2 WHERE quote_id=$1", [f.id, aid]);
      await pool.query(`INSERT INTO assignment_reservations(assignment_id,vehicle_id,starts_at,ends_at)
        VALUES($1,'cleanup-truck',now()+interval '1 day',now()+interval '1 day 3 hours')`, [aid]);
      await pool.query(`INSERT INTO crew_assignment_reservations(assignment_id,crew_id,starts_at,ends_at)
        VALUES($1,'cleanup-person',now()+interval '1 day',now()+interval '1 day 3 hours')`, [aid]);
      await serviceAllocationCommand(aid, { command: "draft", key: randomUUID(), expectedVersion: 0,
        roster: [], reason: "Synthetic test allocation draft" }, { userId: actor.id, activeRole: actor.activeRole }, true);
      const receipt = (await pool.query("SELECT * FROM service_allocation_receipts WHERE scope=$1", ["allocation:" + aid])).rows[0];
      assert.ok(receipt, "real allocation command created its immutable receipt");
      await assert.rejects(pool.query("DELETE FROM service_allocation_receipts WHERE id=$1", [receipt.id]), /append-only/);
      await assert.rejects(pool.query("UPDATE service_allocation_receipts SET fingerprint='forged' WHERE id=$1", [receipt.id]), /append-only/);
      await pool.query(`INSERT INTO personnel_credential_decisions(id,crew_id,company_id,function,status,reason,evidence_reference,evidence,reviewer_id,version)
        VALUES('cleanup-credential','cleanup-person','cleanup-mover','helper','changes_requested','Synthetic evidence review','synthetic','{}',$1,1)`, [actor.id]);
      const credential = (await pool.query("SELECT to_jsonb(c) row FROM personnel_credential_decisions c WHERE id='cleanup-credential'")).rows;
      await assert.rejects(pool.query("DELETE FROM personnel_credential_decisions WHERE id='cleanup-credential'"), /append-only/);
      const other = await fixture(), otherAssignment = randomUUID();
      await pool.query(`INSERT INTO dispatch_assignments(id,quote_id,mover_profile_id,starts_at,ends_at)
        VALUES($1,$2,'cleanup-mover',now()+interval '2 days',now()+interval '2 days 3 hours')`, [otherAssignment, other.id]);
      await pool.query(`INSERT INTO assignment_reservations(assignment_id,vehicle_id,starts_at,ends_at)
        VALUES($1,'cleanup-truck',now()+interval '2 days',now()+interval '2 days 3 hours')`, [otherAssignment]);
      const retained = (await pool.query("SELECT to_jsonb(t) row FROM assignment_reservations t WHERE assignment_id=$1", [otherAssignment])).rows;
      const p = await preview(f.id);
      assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
      assert.equal(p.dependencies?.filter(d => d.disposition === "release").length, 2);
      await remove(p);
      assert.equal((await pool.query("SELECT id FROM service_allocation_receipts WHERE id=$1", [receipt.id])).rowCount, 0);
      assert.deepEqual((await pool.query("SELECT to_jsonb(c) row FROM personnel_credential_decisions c WHERE id='cleanup-credential'")).rows, credential);
      assert.equal((await pool.query("SELECT id FROM assignment_reservations WHERE assignment_id=$1", [aid])).rowCount, 0);
      assert.equal((await pool.query("SELECT id FROM crew_assignment_reservations WHERE assignment_id=$1", [aid])).rowCount, 0);
      assert.equal((await pool.query("SELECT id FROM partner_vehicles WHERE id='cleanup-truck'")).rowCount, 1);
      assert.equal((await pool.query("SELECT id FROM partner_crews WHERE id='cleanup-person'")).rowCount, 1);
      assert.equal((await pool.query("SELECT id FROM mover_profiles WHERE id='cleanup-mover'")).rowCount, 1);
      assert.deepEqual((await pool.query("SELECT to_jsonb(t) row FROM assignment_reservations t WHERE assignment_id=$1", [otherAssignment])).rows, retained);
      assert.equal((await pool.query("SELECT id FROM quotes WHERE id=$1", [other.id])).rowCount, 1);
    });
    await t.test("external receipts, unknown finance, refunds and performed services cannot pass as manual tests", async () => {
      const external = await fixture();
      await financeCommand(external.id, { action: "receipt", key: randomUUID(), offerRevisionId: external.offer.id,
        amount: "10000.00", currency: "MXN", source: "bank_transfer", reference: randomUUID(),
        evidenceReference: "Synthetic bank statement", effectiveAt: new Date().toISOString(), transactionFee: "0", feeEvidence: "" }, actor.id);
      assert.ok((await preview(external.id)).blockers.some(b => b.code === "REAL_OR_UNCERTAIN_PAYMENT"));
      const unknown = await fixture();
      await pool.query("INSERT INTO quote_finance_events(quote_id,type,reason) VALUES($1,'unknown.payment','Synthetic unknown money')", [unknown.id]);
      assert.ok((await preview(unknown.id)).blockers.some(b => b.code === "UNREVIEWED_FINANCE_EVIDENCE"));
      const refund = await fixture();
      await db.transaction(async tx => {
        await tx.execute(sql`SELECT set_config('app.quote_actor',${actor.id},true),set_config('app.platform_role','super_admin',true)`);
        const adjustment = randomUUID();
        await tx.execute(sql`INSERT INTO quote_price_adjustments(id,quote_id,base_offer_revision_id,key,fingerprint,reason,changes,
          currency,original_total,agreed_total,revised_total,difference,kind,actor_id)
          VALUES(${adjustment},${refund.id},${refund.offer.id},${randomUUID()},'synthetic','Synthetic','Synthetic',
            'MXN',10000,10000,9900,-100,'decrease',${actor.id})`);
        await tx.execute(sql`INSERT INTO quote_adjustment_refunds(quote_id,adjustment_id,key,amount,currency,actor_id)
          VALUES(${refund.id},${adjustment},${randomUUID()},100,'MXN',${actor.id})`);
      });
      assert.ok((await preview(refund.id)).blockers.some(b => b.code === "UNREVIEWED_TEST_REFERENCE" && b.table === "quote_adjustment_refunds"));
      const performed = await fixture(true);
      await pool.query("UPDATE operational_services SET started_at=now() WHERE quote_id=$1", [performed.id]);
      assert.ok((await preview(performed.id)).blockers.some(b => b.code === "PERFORMED_OR_CANCELLED_SERVICE"));
      const uncertain = await fixture(true);
      // A NULL evidence link is unknown, not a harmless non-match.
      await pool.query(`INSERT INTO service_collection_events(collection_id,to_status,evidence_reference)
        SELECT c.id,'verified',NULL FROM service_collections c JOIN operational_services s ON s.id=c.service_id WHERE s.quote_id=$1`, [uncertain.id]);
      assert.ok((await preview(uncertain.id)).blockers.some(b => b.table === "service_collection_events"));
    });
    await t.test("unresolved provider work and indirect recovery block even without a receipt", async () => {
      const f = await fixture(), lid = await link(f);
      const eventId = randomUUID();
      await pool.query(`INSERT INTO toku_events(event_id,event_type,signature_time,payload_hash,raw_body,state)
        VALUES($1,'checkout_session.accessed',now(),'synthetic','{}','pending')`, [eventId]);
      assert.ok((await preview(f.id)).blockers.some(b => b.code === "PENDING_PROVIDER_EVIDENCE"));
      await pool.query("UPDATE toku_events SET state='processed' WHERE event_id=$1", [eventId]);
      await pool.query(`INSERT INTO toku_reconciliation(key,resource,state,detail,checkpoint)
        VALUES($1,'event','resolved','Synthetic correlation',$2)`, [randomUUID(), JSON.stringify({ linkId: lid })]);
      assert.ok((await preview(f.id)).blockers.some(b => b.table === "toku_reconciliation"));
    });
    await t.test("tax documents and incomplete provider schemas are protected, not treated as empty", async () => {
      const f = await fixture(), lid = await link(f);
      await pool.query(`INSERT INTO toku_billing_documents(provider_id,link_id,type,status,sat_uuid,fiscal_snapshot,event_id)
        VALUES($1,$2,'INVOICE','issued','synthetic-tax-uuid','{}','synthetic-tax-event')`, [randomUUID(), lid]);
      const p = await preview(f.id);
      assert.equal(p.canDelete, false);
      assert.ok(p.blockers.some(b => b.code === "PROVIDER_OUTCOME_REQUIRES_REVIEW"));
      await assert.rejects(remove(p), /DELETION_BLOCKED/);
      assert.equal((await pool.query("SELECT id FROM toku_billing_documents WHERE link_id=$1", [lid])).rowCount, 1);
      await pool.query("ALTER TABLE toku_events RENAME TO synthetic_missing_events");
      try {
        assert.ok((await preview(f.id)).blockers.some(b => b.code === "TEST_CLEANUP_SCHEMA_MISSING"));
      } finally { await pool.query("ALTER TABLE synthetic_missing_events RENAME TO toku_events"); }
    });
    await t.test("shared email history survives, claimed sends block, and retired intents cannot deliver later", async () => {
      const f = await fixture(), mailbox = randomUUID(), ticket = randomUUID(), key = randomUUID();
      await pool.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,approved_by,approval_digest)
        VALUES($1,'synthetic@example.test','Synthetic','synthetic','test',now(),'sa','synthetic')`, [mailbox]);
      await pool.query(`INSERT INTO support_tickets(id,mailbox_id,subject,quote_id) VALUES($1,$2,'Synthetic retained thread',$3)`, [ticket, mailbox, f.id]);
      await pool.query(`INSERT INTO support_email_messages(mailbox_id,generation,ticket_id,rfc_message_id,intent_key,origin,direction,from_address,to_addresses,subject,body,state)
        VALUES($1,1,$2,$3,$4,'system','outbound','synthetic@example.test','["client@example.test"]','Synthetic','Synthetic','pending')`,
      [mailbox, ticket, randomUUID(), key]);
      assert.ok((await preview(f.id)).blockers.some(b => b.table === "support_email_messages"));
      await pool.query("UPDATE support_email_messages SET state='cancelled' WHERE ticket_id=$1", [ticket]);
      await pool.query("INSERT INTO delivery_operations(key,provider,payload_hash,state,attempts) VALUES($1,'gmail','synthetic','sending',1)", [key]);
      assert.ok((await preview(f.id)).blockers.some(b => b.table === "delivery_operations"));
      await pool.query("UPDATE delivery_operations SET state='pending',attempts=0 WHERE key=$1", [key]);
      await remove(await preview(f.id));
      assert.equal((await pool.query("SELECT quote_id FROM support_tickets WHERE id=$1", [ticket])).rows[0].quote_id, f.id);
      assert.equal((await pool.query("SELECT id FROM support_email_messages WHERE ticket_id=$1", [ticket])).rowCount, 1);
      assert.equal((await pool.query("SELECT state FROM delivery_operations WHERE key=$1", [key])).rows[0].state, "retired_test_cleanup");
      await assert.rejects(pool.query("UPDATE delivery_operations SET state='sending' WHERE key=$1", [key]), /requires review/);
      const late = randomUUID();
      await pool.query(`INSERT INTO support_email_messages(mailbox_id,generation,ticket_id,rfc_message_id,intent_key,origin,direction,from_address,to_addresses,subject,body,state)
        VALUES($1,1,$2,$3,$4,'system','outbound','synthetic@example.test','["client@example.test"]','Late','Late','pending')`, [mailbox, ticket, randomUUID(), late]);
      await assert.rejects(pool.query("INSERT INTO delivery_operations(key,provider,payload_hash) VALUES($1,'gmail','synthetic')", [late]), /requires review/);
      await pool.query("UPDATE delivery_operations SET state='accepted',provider_id='synthetic-late-provider-id' WHERE key=$1", [key]);
      assert.equal((await pool.query("SELECT state FROM delivery_operations WHERE key=$1", [key])).rows[0].state, "review");
    });
    await t.test("new soft and FK shapes, extra references and cross-opportunity ownership fail closed", async () => {
      const f = await fixture(), other = await fixture();
      await pool.query("CREATE TABLE synthetic_money_evidence(id text PRIMARY KEY,quote_id text)");
      await pool.query("INSERT INTO synthetic_money_evidence VALUES('new-reference',$1)", [f.id]);
      assert.ok((await preview(f.id)).blockers.some(b => b.code === "UNREVIEWED_TEST_REFERENCE" && b.table === "synthetic_money_evidence"));
      await pool.query("DROP TABLE synthetic_money_evidence");
      await pool.query("ALTER TABLE quote_documents ADD COLUMN synthetic_quote_reference text REFERENCES quotes(id)");
      await pool.query("INSERT INTO quote_documents(quote_id,file_name,synthetic_quote_reference) VALUES($1,'Synthetic',$2)", [other.id, f.id]);
      assert.ok((await preview(f.id)).blockers.some(b => b.code === "UNREVIEWED_TEST_REFERENCE" && b.detail === "synthetic_quote_reference"));
      await pool.query("ALTER TABLE quote_documents DROP COLUMN synthetic_quote_reference");
      await pool.query(`INSERT INTO quote_customer_decisions(quote_id,offer_revision_id,decision) VALUES($1,$2,'accepted')`, [f.id, other.offer.id]);
      assert.ok((await preview(f.id)).blockers.some(b => b.code === "TEST_OWNERSHIP_CONFLICT"));
      assert.equal((await pool.query("SELECT id FROM quotes WHERE id=$1", [other.id])).rowCount, 1);
    });
    await t.test("SQL authorization independently rejects real money and cannot delete another target", async () => {
      const f = await fixture(), real = await fixture(), lid = await link(real, true);
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT set_config('app.quote_actor',$1,true),set_config('app.platform_role','super_admin',true)", [actor.id]);
        await assert.rejects(c.query("SELECT quote_test_cleanup_authorize($1,$2,$3,$4,$5,$6,$7)", [
          randomUUID(), real.id, actor.id, "Synthetic SQL authorization", `ELIMINAR PRUEBA TEST-${serial} ${real.id}`, "a".repeat(64),
          JSON.stringify({ testNoRealMoney: true, productionAcknowledged: true })]), /Financial or ownership/);
        await c.query("ROLLBACK");
        await c.query("BEGIN");
        const forged = randomUUID();
        await c.query("SELECT set_config('app.quote_actor',$1,true),set_config('app.platform_role','super_admin',true),set_config('app.test_cleanup_authorizing',$2,true)", [actor.id, forged]);
        await assert.rejects(c.query(`INSERT INTO admin_deletion_operations(id,kind,target_id,actor_id,state,reason,details)
          SELECT $1,'quotes',$2,$3,'completed','Synthetic forged SQL operation',
            jsonb_build_object('mode','production_test','attestation','{"testNoRealMoney":true,"productionAcknowledged":true}'::jsonb,
              'contextTx',txid_current()::text,'manifest',quote_test_cleanup_report($2)->'rows',
              'classification','no_recorded_money','confirmation','ELIMINAR PRUEBA forged')
        `, [forged, real.id, actor.id]), /Independent evidence rejects/);
        await c.query("ROLLBACK");
        const p = await preview(f.id);
        await c.query("BEGIN");
        await c.query("SELECT set_config('app.quote_actor',$1,true),set_config('app.platform_role','super_admin',true)", [actor.id]);
        await c.query("SELECT quote_test_cleanup_authorize($1,$2,$3,$4,$5,$6,$7)", [randomUUID(), f.id, actor.id,
          "Synthetic SQL authorization", p.confirmationText, "a".repeat(64), JSON.stringify({ testNoRealMoney: true, productionAcknowledged: true })]);
        await assert.rejects(c.query("DELETE FROM quote_offer_revisions WHERE quote_id=$1", [real.id]));
        await c.query("ROLLBACK");
        assert.equal((await pool.query("SELECT id FROM toku_links WHERE id=$1", [lid])).rowCount, 1);
      } finally { await c.query("ROLLBACK"); c.release(); }
    });
    await t.test("late failures roll back the entire plan and permanent audit", async () => {
      const f = await fixture(true), p = await preview(f.id);
      await pool.query(`CREATE FUNCTION synthetic_cleanup_abort() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Synthetic rollback barrier'; END $$;
        CREATE TRIGGER synthetic_cleanup_abort BEFORE DELETE ON quotes FOR EACH ROW EXECUTE FUNCTION synthetic_cleanup_abort()`);
      try {
        await assert.rejects(remove(p), /Synthetic rollback barrier/);
        assert.equal((await pool.query("SELECT id FROM quote_payment_receipts WHERE quote_id=$1", [f.id])).rowCount, 1);
        assert.equal((await pool.query("SELECT id FROM operational_services WHERE quote_id=$1", [f.id])).rowCount, 1);
        assert.equal((await pool.query("SELECT id FROM admin_deletion_operations WHERE target_id=$1", [f.id])).rowCount, 0);
      } finally { await pool.query("DROP TRIGGER synthetic_cleanup_abort ON quotes; DROP FUNCTION synthetic_cleanup_abort()"); }
    });
    await t.test("concurrent worker writes wait for cleanup, then fail instead of resurrecting state", async () => {
      const f = await fixture(true), p = await preview(f.id);
      const barrier = await pool.connect(), writer = await pool.connect();
      let deleting: Promise<unknown> | undefined, writing: Promise<any> | undefined;
      const waitFor = async (query: string) => {
        for (let i = 0; i < 200; i++) {
          if ((await pool.query(query)).rows[0].ready) return;
          await new Promise(r => setTimeout(r, 10));
        }
        assert.fail("Synthetic lock barrier was not observed");
      };
      try {
        await pool.query(`CREATE FUNCTION synthetic_cleanup_wait() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN PERFORM pg_advisory_xact_lock(712712); RETURN OLD; END $$;
          CREATE TRIGGER synthetic_cleanup_wait BEFORE DELETE ON quotes FOR EACH ROW EXECUTE FUNCTION synthetic_cleanup_wait()`);
        await barrier.query("SELECT pg_advisory_lock(712712)");
        deleting = remove(p);
        await waitFor("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=712712 AND NOT granted) ready");
        await writer.query("SET application_name='synthetic-test-cleanup-writer'");
        writing = writer.query("INSERT INTO quote_finance_events(quote_id,type,reason) VALUES($1,'late.payment','Synthetic')", [f.id])
          .then(() => ({ ok: true }), error => ({ code: error.code }));
        await waitFor("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='synthetic-test-cleanup-writer' AND wait_event_type='Lock') ready");
        await barrier.query("SELECT pg_advisory_unlock(712712)");
        await deleting;
        assert.equal((await writing).code, "23503");
        assert.equal((await pool.query("SELECT id FROM quotes WHERE id=$1", [f.id])).rowCount, 0);
      } finally {
        await barrier.query("SELECT pg_advisory_unlock(712712)");
        await Promise.allSettled([deleting, writing].filter(Boolean));
        barrier.release(); writer.release();
        await pool.query("DROP TRIGGER synthetic_cleanup_wait ON quotes; DROP FUNCTION synthetic_cleanup_wait()");
      }
    });
    await t.test("guard drift disables only the override and the installer will not silently repair it", async () => {
      const f = await fixture();
      const definition = (await pool.query("SELECT pg_get_functiondef('guard_quote_delete()'::regprocedure) body")).rows[0].body;
      await pool.query("CREATE OR REPLACE FUNCTION guard_quote_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic drift'; END $$");
      try {
        assert.ok((await preview(f.id)).blockers.some(b => b.code === "TEST_CLEANUP_GUARDS_NOT_READY"));
        const c = await pool.connect();
        try { await assert.rejects(installProductionTestCleanup(c), /contract drift/); } finally { c.release(); }
      } finally { await pool.query(definition); }
    });
  } finally { await service.close(); await closeAccountDatabase(); await pool.end(); }
});
