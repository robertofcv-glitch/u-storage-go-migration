import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { AdminDeletionService } from "./adminDeletion/service";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { classifyDeletionDatabaseError } from "./adminDeletion/policy";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { ensureQuoteHistoryRetention } from "./adminDeletion/historyRetentionInstall";

test("permanent quote deletion agrees with real commercial guards without needless updates", async t => {
  assertIsolatedTestTarget(process.env);
  process.env.SESSION_SECRET = "synthetic_quote_deletion_guards_only";
  process.env.MIGRATION_MODE = "true";
  const service = new AdminDeletionService(async () => { throw new Error("Quote cleanup must not call identity providers"); });
  const actor = { id: "guard-operator", activeRole: "super_admin" };
  const remove = (p: Awaited<ReturnType<typeof service.preview>>) => service.remove(actor, "quotes", p.id, {
    previewToken: p.previewToken, confirmation: p.confirmationText, reason: "Synthetic reviewed guard regression",
  });
  const rows = (table: string, id: string) => db.execute(sql`SELECT * FROM ${sql.identifier(table)} WHERE id=${id}`);
  const preview = (id: string) => service.preview(actor, "quotes", id);
  try {
    await db.execute(sql`INSERT INTO users(id,email) VALUES('guard-operator','guard-operator@example.test'),
      ('guard-client','guard-client@example.test')`);
    await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES('guard-operator','admin'),('guard-operator','super_admin')`);
    await db.execute(sql`INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('guard-operator',true)`);
    // Historical fixtures are authored BEFORE installing the real guards;
    // never disable or replace a business protection to make cleanup pass.
    for (const [id, stage] of [
      ["cancelled-history", "cancelled"], ["completed-history", "completed"],
      ["sent-scope", "sent"], ["sent-empty", "sent"], ["no-selected-bid", "under_review"],
      ["circular-bid", "under_review"], ["legacy-no-stage", null],
    ] as const) {
      await db.execute(sql`INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,
        service_mode,user_id,is_partial,commercial_stage)
        VALUES(${id},${`GUARD-${id}`},'Synthetic A','Synthetic B','studio','general_move',
          'guard-client',false,${stage})`);
    }
    await db.execute(sql`INSERT INTO inventory_items(quote_id,item_name,quantity) VALUES('sent-scope','Retained item',1)`);
    await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name) VALUES('guard-mover','guard-client','Synthetic mover')`);
    await db.execute(sql`INSERT INTO quote_invitations(id,quote_id,mover_profile_id)
      VALUES('circular-invitation','circular-bid','guard-mover')`);
    await db.execute(sql`INSERT INTO quote_bids(id,quote_id,invitation_id,mover_profile_id,amount)
      VALUES('selected-bid','circular-bid','circular-invitation','guard-mover',100)`);
    await db.execute(sql`UPDATE quotes SET selected_bid_id='selected-bid' WHERE id='circular-bid'`);
    for (const file of ["0017_quote_commercial_foundation.sql", "0020_quote_finance.sql",
      "0063_commercial_outcomes.sql", "0064_direct_sourcing.sql", "0064_unresolved_quote_intake.sql",
      "0072_review_entry_ownership.sql"]) {
      await db.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
    }
    await initializeAdminDeletion();
    await t.test("populated old-schema history reproduces append-only rejection, then retains exact rows", async () => {
      await db.execute(sql`INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode)
        VALUES('ordinary-history','GUARD-ordinary','A','B','studio','general_move')`);
      await db.execute(sql`INSERT INTO quote_activity_log(id,quote_id,action_type,actor_id,description,metadata,created_at)
        VALUES('original-activity','ordinary-history','quote_submitted','guard-operator','Original evidence',
          '{"original":true}', '2026-11-01 12:34:56.123456')`);
      await db.execute(sql`INSERT INTO quote_status_history(id,quote_id,to_status,actor_id,created_at)
        VALUES('original-status','ordinary-history','pending','guard-operator','2026-11-01 12:34:56.654321')`);
      // Recreate the installed old FK layout, not an unguarded mock.
      for (const [table, cascade] of [["quote_activity_log", "CASCADE"], ["quote_status_history", "NO ACTION"]]) {
        const fks = await pool.query(`SELECT conname FROM pg_constraint WHERE conrelid=$1::regclass AND contype='f'`, [table]);
        for (const fk of fks.rows) await pool.query(`ALTER TABLE "${table}" DROP CONSTRAINT "${fk.conname}"`);
        await pool.query(`ALTER TABLE "${table}" ADD FOREIGN KEY(quote_id) REFERENCES quotes(id) ON DELETE ${cascade}`);
      }
      // Remove only the new synthetic fixture's identity scaffolding to rehearse
      // a genuinely old installation. Commercial history guards remain intact.
      await pool.query("DROP TRIGGER retained_quote_identity ON quotes");
      await pool.query("DROP TABLE quote_history_references");
      await pool.query(`INSERT INTO quote_audit_events(quote_id,event_type,actor_type)
        VALUES('previously-deleted-id','quotes.delete','system')`);
      await assert.rejects(pool.query("DELETE FROM quote_activity_log WHERE quote_id='ordinary-history'"),
        (e: any) => e.code === "P0001" && /append-only/.test(e.message));
      const old = await preview("ordinary-history");
      assert.equal(old.canDelete, false);
      assert.ok(old.blockers.some(b => b.code === "QUOTE_HISTORY_RETENTION_NOT_READY"));
      assert.ok(!old.affected.some(a => a.table === "quote_activity_log" || a.table === "quote_status_history"));
      const before = await pool.query(`SELECT 'activity' kind,to_jsonb(t)::text evidence FROM quote_activity_log t WHERE quote_id='ordinary-history'
        UNION ALL SELECT 'status',to_jsonb(t)::text FROM quote_status_history t WHERE quote_id='ordinary-history' ORDER BY kind`);
      // Owner-approved automatic startup install from the genuinely old
      // layout (no identity table, root FKs present), exactly as on production.
      const [first, concurrent] = await Promise.all([ensureQuoteHistoryRetention(), ensureQuoteHistoryRetention()]);
      assert.deepEqual([first, concurrent].sort(), ["installed", "ready"], "advisory lock serializes concurrent instances");
      // A later start is a read-only no-op and never rewrites history.
      assert.equal(await ensureQuoteHistoryRetention(), "ready");
      assert.equal((await pool.query(`SELECT count(*) n FROM pg_constraint WHERE contype='f'
        AND conrelid IN ('quote_activity_log'::regclass,'quote_status_history'::regclass)`)).rows[0].n, "0",
        "history keeps a trigger-guarded soft reference, so Publish never adds an unvalidatable FK");
      const p = await preview("ordinary-history");
      assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
      assert.equal(p.dependencies?.filter(d => d.disposition === "retain" && d.count === 1).length, 2);
      await assert.rejects(remove(old), /REFRESH_PREVIEW/);
      await remove(p);
      const after = await pool.query(`SELECT 'activity' kind,to_jsonb(t)::text evidence FROM quote_activity_log t WHERE quote_id='ordinary-history'
        UNION ALL SELECT 'status',to_jsonb(t)::text FROM quote_status_history t WHERE quote_id='ordinary-history' ORDER BY kind`);
      assert.deepEqual(after.rows, before.rows);
      assert.equal((await rows("quotes", p.id)).rows.length, 0);
      assert.equal((await rows("quote_history_references", p.id)).rows[0].quote_number, "GUARD-ordinary");
      assert.equal((await remove(p)).deleted, true);
      await assert.rejects(pool.query(`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode)
        VALUES('ordinary-history','A','B','studio','general_move')`), (e: any) => e.code === "23505");
      await assert.rejects(pool.query(`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode)
        VALUES('previously-deleted-id','A','B','studio','general_move')`), (e: any) => e.code === "23505");
      for (const table of ["quote_activity_log", "quote_status_history"]) {
        await assert.rejects(pool.query(`DELETE FROM ${table} WHERE quote_id='ordinary-history'`), /append-only/);
        await assert.rejects(pool.query(`UPDATE ${table} SET actor_id='someone-else' WHERE quote_id='ordinary-history'`), /append-only/);
      }
      await assert.rejects(pool.query(`INSERT INTO quote_status_history(quote_id,to_status) VALUES('ordinary-history','pending')`),
        (e: any) => e.code === "23503");
      await assert.rejects(pool.query(`INSERT INTO quote_status_history(quote_id,to_status) VALUES('never-existed','pending')`),
        (e: any) => e.code === "23503");
      const audit = await pool.query(`SELECT details FROM admin_deletion_operations WHERE target_id='ordinary-history'`);
      assert.ok(!audit.rows[0].details.affected.some((a: any) => /quote_(activity_log|status_history)/.test(a.table)));
    });
    await t.test("history added after preview invalidates confirmation and root failure rolls back children and audit", async () => {
      await pool.query(`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode) VALUES('atomic-history','A','B','studio','general_move')`);
      await pool.query(`INSERT INTO inventory_items(quote_id,item_name,quantity) VALUES('atomic-history','Disposable',1)`);
      const stale = await preview("atomic-history");
      await pool.query(`INSERT INTO quote_status_history(quote_id,to_status) VALUES('atomic-history','pending')`);
      await assert.rejects(remove(stale), /REFRESH_PREVIEW/);
      await pool.query(`CREATE FUNCTION synthetic_root_failure() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Synthetic root failure'; END $$`);
      await pool.query(`CREATE TRIGGER synthetic_child_failure BEFORE DELETE ON inventory_items FOR EACH ROW
        WHEN (OLD.quote_id='atomic-history') EXECUTE FUNCTION synthetic_root_failure()`);
      await assert.rejects(remove(await preview("atomic-history")), /Synthetic root failure/);
      assert.equal((await pool.query(`SELECT count(*) n FROM inventory_items WHERE quote_id='atomic-history'`)).rows[0].n, "1");
      assert.equal((await pool.query(`SELECT count(*) n FROM admin_deletion_operations WHERE target_id='atomic-history'`)).rows[0].n, "0");
      await pool.query("DROP TRIGGER synthetic_child_failure ON inventory_items");
      await pool.query(`CREATE TRIGGER synthetic_root_failure BEFORE DELETE ON quotes FOR EACH ROW
        WHEN (OLD.id='atomic-history') EXECUTE FUNCTION synthetic_root_failure()`);
      await assert.rejects(remove(await preview("atomic-history")), /Synthetic root failure/);
      assert.equal((await pool.query(`SELECT count(*) n FROM inventory_items WHERE quote_id='atomic-history'`)).rows[0].n, "1");
      assert.equal((await pool.query(`SELECT count(*) n FROM admin_deletion_operations WHERE target_id='atomic-history'`)).rows[0].n, "0");
      await pool.query("DROP TRIGGER synthetic_root_failure ON quotes");
      await remove(await preview("atomic-history"));
    });
    await t.test("cancellation and sent scope are rejected by actual guards and blocked by preview", async () => {
      for (const id of ["cancelled-history", "sent-scope"]) {
        const before = (await rows("quotes", id)).rows;
        await assert.rejects(db.execute(id === "sent-scope"
          ? sql`DELETE FROM inventory_items WHERE quote_id=${id}`
          : sql`DELETE FROM quotes WHERE id=${id}`), error => {
          // Drizzle wraps the real PostgreSQL exception in cause.
          const cause = (error as Error & { cause?: unknown }).cause ?? error;
          assert.equal(classifyDeletionDatabaseError(cause), "DELETION_PROTECTED_HISTORY");
          return true;
        });
        const p = await preview(id);
        assert.equal(p.canDelete, false);
        assert.ok(p.blockers.some(b => b.code === "FINANCIAL_OR_OPERATIONAL_HISTORY"));
        await assert.rejects(remove(p), /DELETION_BLOCKED/);
        assert.deepEqual((await rows("quotes", id)).rows, before);
      }
      assert.equal((await preview("completed-history")).canDelete, false);
      assert.equal((await db.execute(sql`SELECT count(*) n FROM inventory_items WHERE quote_id='sent-scope'`)).rows[0].n, "1");
    });
    await t.test("an empty circular reference never rewrites the quote or fires update-only guards", async () => {
      // Observer only, layered on top of real guards. Reproduces the old
      // unconditional UPDATE failure without changing business guard bodies.
      await db.execute(sql`CREATE FUNCTION synthetic_detect_unnecessary_update() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Unexpected quote update during cleanup'; END $$`);
      await db.execute(sql`CREATE TRIGGER synthetic_detect_unnecessary_update BEFORE UPDATE ON quotes
        FOR EACH ROW WHEN (OLD.id='no-selected-bid') EXECUTE FUNCTION synthetic_detect_unnecessary_update()`);
      const p = await preview("no-selected-bid");
      assert.equal(p.canDelete, true);
      await remove(p);
      assert.equal((await rows("quotes", p.id)).rows.length, 0);
      assert.equal((await rows("users", "guard-client")).rows.length, 1);
      await db.execute(sql`DROP TRIGGER synthetic_detect_unnecessary_update ON quotes`);
      await db.execute(sql`DROP FUNCTION synthetic_detect_unnecessary_update()`);
    });
    await t.test("selected bids retain existing invitation dependency restrictions", async () => {
      const p = await preview("circular-bid");
      assert.equal(p.canDelete, false);
      await assert.rejects(remove(p), /DELETION_BLOCKED/);
      for (const [table, id] of [["quotes", "circular-bid"], ["quote_bids", "selected-bid"],
        ["quote_invitations", "circular-invitation"]]) assert.equal((await rows(table, id)).rows.length, 1);
      assert.equal((await rows("mover_profiles", "guard-mover")).rows.length, 1);
    });
    await t.test("eligible historical sent and unresolved quotes delete without reclassification", async () => {
      for (const id of ["sent-empty", "legacy-no-stage"]) {
        const p = await preview(id);
        assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
        await remove(p);
        assert.equal((await rows("quotes", id)).rows.length, 0);
      }
      const audit = await db.execute(sql`SELECT event_type FROM quote_audit_events WHERE quote_id='legacy-no-stage'`);
      assert.ok(audit.rows.some(row => row.event_type === "quotes.delete"));
      assert.ok(!audit.rows.some(row => row.event_type === "quotes.update"));
    });
    await t.test("adjacent real closure, final-offer, sourcing and funds guards remain effective", async () => {
      await pool.query(`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode,quote_origin,is_partial)
        VALUES('guard-closure','A','B','studio','general_move','assisted',true),
          ('guard-offer','A','B','studio','general_move','public',false),
          ('guard-round','A','B','studio','general_move','public',false),
          ('guard-funds','A','B','studio','general_move','public',false),
          ('all-guards-ordinary','A','B','studio','general_move','public',false)`);
      await pool.query(`INSERT INTO quote_offer_revisions(id,quote_id,version,amount,snapshot,payment_request)
        VALUES('guard-offer-revision','guard-offer',1,100,'{}','{}')`);
      for (const file of ["0018_reviewed_final_offers.sql", "0022_assisted_draft_closure.sql", "0065_sourcing_bidding.sql"])
        await db.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
      await pool.query(`INSERT INTO assisted_draft_closures(quote_id,discarded_by) VALUES('guard-closure','guard-operator')`);
      await pool.query(`INSERT INTO quote_final_offer_states(offer_revision_id,quote_id,send_key,pdf_es,pdf_en)
        VALUES('guard-offer-revision','guard-offer','guard-send-key','synthetic-es','synthetic-en')`);
      await pool.query(`INSERT INTO sourcing_rounds(id,quote_id,review_version,job_hash,packet,deadline,timezone,opened_by)
        VALUES('guard-round-record','guard-round',1,'synthetic','{}',now()+interval '1 day','America/Mexico_City','guard-operator')`);
      // A retained soft-reference finance event is sufficient even without
      // currently declared financial foreign keys or a paid stage.
      await pool.query(`INSERT INTO quote_finance_events(quote_id,type,actor_id,reason,data)
        VALUES('guard-funds','synthetic','guard-operator','Synthetic retention evidence','{}')`);
      for (const [id, table, scope] of [
        ["guard-closure", "assisted_draft_closures", "quote_id='guard-closure'"],
        ["guard-offer", "quote_final_offer_states", "quote_id='guard-offer'"],
        ["guard-round", "sourcing_rounds", "quote_id='guard-round'"],
        ["guard-funds", "quote_finance_events", "quote_id='guard-funds'"],
        ["circular-bid", "quote_bids", "quote_id='circular-bid'"],
      ]) {
        const p = await preview(id);
        assert.equal(p.canDelete, false, id);
        await assert.rejects(remove(p), /DELETION_BLOCKED/);
        await assert.rejects(pool.query(`DELETE FROM ${table} WHERE ${scope}`));
        assert.equal((await rows("quotes", id)).rows.length, 1);
      }
      await pool.query(`INSERT INTO quote_status_history(quote_id,to_status,actor_id) VALUES('all-guards-ordinary','pending','guard-operator')`);
      await pool.query(`INSERT INTO quote_activity_log(quote_id,action_type,description,actor_id)
        VALUES('all-guards-ordinary','quote_created','Synthetic created','guard-operator')`);
      const ordinary = await preview("all-guards-ordinary");
      assert.equal(ordinary.canDelete, true, JSON.stringify(ordinary.blockers));
      await remove(ordinary);
      assert.equal((await pool.query(`SELECT count(*) n FROM quote_status_history WHERE quote_id='all-guards-ordinary'`)).rows[0].n, "1");
    });
    await t.test("missing or changed retention guards fail before confirmation", async () => {
      await pool.query(`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode)
        VALUES('partial-retention','A','B','studio','general_move')`);
      const definition = (await pool.query(`SELECT pg_get_functiondef('guard_quote_history_reference()'::regprocedure) body`)).rows[0].body;
      // Not a bypass used for deletion: the preview must reject this deliberately
      // incomplete disposable installation and nothing is removed.
      await pool.query(`CREATE OR REPLACE FUNCTION guard_quote_history_reference() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RETURN NEW; END $$`);
      const p = await preview("partial-retention");
      assert.equal(p.canDelete, false);
      assert.ok(p.blockers.some(b => b.code === "QUOTE_HISTORY_RETENTION_NOT_READY"));
      await assert.rejects(remove(p), /DELETION_BLOCKED/);
      await pool.query(definition);
      assert.equal((await preview("partial-retention")).canDelete, true);
    });
    await t.test("simultaneous history and intake cannot slip past the signed locked snapshot", async () => {
      await pool.query(`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode)
        VALUES('concurrent-retention','A','B','studio','general_move')`);
      await pool.query(`INSERT INTO inventory_items(quote_id,item_name,quantity) VALUES('concurrent-retention','Barrier',1)`);
      await pool.query(`INSERT INTO quote_status_history(quote_id,to_status) VALUES('concurrent-retention','pending')`);
      const p = await preview("concurrent-retention");
      const barrier = await pool.connect(), historyWriter = await pool.connect(), intakeWriter = await pool.connect();
      const waitFor = async (query: string) => {
        for (let i = 0; i < 200; i++) {
          if ((await pool.query(query)).rows[0].ready) return;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail("Expected database lock was not observed");
      };
      let deleting: Promise<unknown> | undefined, writingHistory: Promise<any> | undefined, writingIntake: Promise<any> | undefined;
      try {
        await historyWriter.query(`SET application_name='synthetic-retention-history'`);
        await intakeWriter.query(`SET application_name='synthetic-retention-intake'`);
        await barrier.query("SELECT pg_advisory_lock(482482)");
        await pool.query(`CREATE FUNCTION synthetic_retention_barrier() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN PERFORM pg_advisory_xact_lock(482482); RETURN OLD; END $$`);
        await pool.query(`CREATE TRIGGER synthetic_retention_barrier BEFORE DELETE ON inventory_items
          FOR EACH ROW WHEN (OLD.quote_id='concurrent-retention') EXECUTE FUNCTION synthetic_retention_barrier()`);
        deleting = remove(p);
        await waitFor(`SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=482482 AND NOT granted) ready`);
        // These must wait behind the real deletion service's table locks.
        writingHistory = historyWriter.query(`INSERT INTO quote_status_history(quote_id,to_status) VALUES('concurrent-retention','pending')`)
          .then(() => ({ ok: true }), error => ({ code: error.code }));
        writingIntake = intakeWriter.query(`INSERT INTO quote_client_intakes(quote_id) VALUES('concurrent-retention')`)
          .then(() => ({ ok: true }), error => ({ code: error.code }));
        await waitFor(`SELECT count(*)=2 ready FROM pg_stat_activity WHERE application_name IN
          ('synthetic-retention-history','synthetic-retention-intake') AND wait_event_type='Lock'`);
        await barrier.query("SELECT pg_advisory_unlock(482482)");
        await deleting;
        assert.equal((await writingHistory).code, "23503");
        assert.equal((await writingIntake).code, "23503");
        assert.equal((await rows("quotes", p.id)).rows.length, 0);
        assert.equal((await pool.query(`SELECT count(*) n FROM quote_status_history WHERE quote_id='concurrent-retention'`)).rows[0].n, "1");
      } finally {
        await barrier.query("SELECT pg_advisory_unlock(482482)");
        await Promise.allSettled([deleting, writingHistory, writingIntake].filter(Boolean));
        barrier.release(); historyWriter.release(); intakeWriter.release();
        await pool.query("DROP TRIGGER IF EXISTS synthetic_retention_barrier ON inventory_items");
        await pool.query("DROP FUNCTION IF EXISTS synthetic_retention_barrier()");
      }
    });
  } finally {
    await service.close();
    await closeAccountDatabase();
    await pool.end();
  }
});
