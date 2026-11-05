import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { AdminDeletionService } from "./adminDeletion/service";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { classifyDeletionDatabaseError } from "./adminDeletion/policy";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";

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
  } finally {
    await service.close();
    await closeAccountDatabase();
    await pool.end();
  }
});
