import test from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { AdminDeletionService, type DeletionActor } from "./adminDeletion/service";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { referenceAction } from "./adminDeletion/policy";
import { ensureQuoteHistoryRetention } from "./adminDeletion/historyRetentionInstall";
import { readFile } from "node:fs/promises";

test("user-owned prospects use guarded cleanup without widening other deletion policies", async t => {
  process.env.SESSION_SECRET = "synthetic_prospect_cleanup_secret";
  process.env.MIGRATION_MODE = "true";
  await db.execute(sql`INSERT INTO users(id,email) VALUES('operator','operator@example.test'),('ordinary','ordinary@example.test')`);
  await db.execute(sql`INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('operator',true)`);
  await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES('operator','admin'),('operator','super_admin'),('ordinary','client')`);
  await initializeAdminDeletion();
  // Same installed history guards as a started application (automatic install).
  await db.execute(sql.raw(await readFile("migrations/0017_quote_commercial_foundation.sql", "utf8")));
  assert.equal(await ensureQuoteHistoryRetention(), "installed");
  const calls: string[] = [];
  let providerFailure = false, duringProvider: (() => Promise<void>) | undefined;
  const service = new AdminDeletionService(async subject => {
    calls.push(subject);
    if (providerFailure) throw { status: 503 };
    await duringProvider?.();
  });
  const actor: DeletionActor = { id: "operator", activeRole: "super_admin" };
  const preview = (id: string, kind: "users" | "quotes" | "companies" = "users") => service.preview(actor, kind, id);
  const remove = (p: Awaited<ReturnType<typeof preview>>, as = actor) => service.remove(as, p.kind, p.id, {
    previewToken: p.previewToken, confirmation: p.confirmationText, reason: "Synthetic reviewed prospect cleanup",
  });
  const create = async (id: string, state = "unclaimed") => {
    await db.execute(sql`INSERT INTO users(id,email,full_name) VALUES(${id},${`${id}@example.test`},'Prospect Person')`);
    await db.execute(sql`INSERT INTO client_prospects(user_id,state,source,email,claimed_at)
      VALUES(${id},${state},'quote_intake_v1',${`${id}@example.test`},${state === "claimed" ? new Date() : null})`);
  };
  const rows = async (id: string) => ({
    users: (await db.execute(sql`SELECT * FROM users WHERE id=${id}`)).rows,
    prospects: (await db.execute(sql`SELECT * FROM client_prospects WHERE user_id=${id}`)).rows,
  });
  const quote = (id: string, userId: string | null) => db.execute(sql`INSERT INTO quotes
    (id,quote_number,from_address,to_address,home_size,service_mode,user_id)
    VALUES(${id},${`PROSPECT-${id}`},'A','B','medium','general_move',${userId})`);
  try {
    await t.test("only the exact public ownership reference is approved", async () => {
      const action = (schema: string, column: string, ps: string, pt: string, pc: string) =>
        referenceAction("users", schema, "client_prospects", column, false, ps, pt, pc);
      assert.equal(action("public", "user_id", "public", "users", "id"), "delete");
      for (const args of [
        ["private", "user_id", "public", "users", "id"],
        ["public", "other_user_id", "public", "users", "id"],
        ["public", "user_id", "private", "users", "id"],
        ["public", "user_id", "public", "other_users", "id"],
        ["public", "user_id", "public", "users", "email"],
      ]) assert.equal(action(...args as [string, string, string, string, string]), "block");
      for (const kind of ["quotes", "companies"] as const)
        assert.equal(referenceAction(kind, "public", "client_prospects", "user_id", false, "public", "users", "id"), "block");
    });
    await create("survivor");
    const survivor = await rows("survivor");
    for (const state of ["unclaimed", "claimed", "review"]) await t.test(`${state} profile is explained, audited and removed only with its account`, async () => {
      const id = `cleanup-${state}`;
      await create(id, state);
      const p = await preview(id);
      assert.equal(p.canDelete, true, JSON.stringify(p.blockers));
      const d = p.dependencies!.find(d => d.label.en === "Client prospect profile")!;
      assert.equal(d.label.es, "Perfil de prospecto del cliente");
      assert.equal(d.disposition, "delete");
      assert.equal(d.count, 1);
      assert.match(d.reason.en, /Future claiming of this profile will no longer be possible/);
      assert.match(d.reason.es, /Ya no será posible vincular este perfil/);
      assert.match(d.reason.en, /does not grant authentication or access/);
      assert.ok(d.records.some(r => r.id === id && r.label.includes("Prospect Person") && r.label.includes(`${id}@example.test`) && r.label.includes(state)));
      assert.ok(p.affected.some(d => d.table === "client_prospects" && d.action === "delete"));
      const before = await rows(id);
      await assert.rejects(remove(p, { id: "ordinary" }), /SUPERADMIN_REQUIRED/);
      await assert.rejects(remove(p, { id: "operator", impersonating: true }), /SUPERADMIN_REQUIRED/);
      assert.deepEqual(await rows(id), before);
      await remove(p);
      assert.deepEqual(await rows(id), { users: [], prospects: [] });
      const op = (await db.execute(sql`SELECT state,details FROM admin_deletion_operations WHERE target_id=${id}`)).rows[0];
      assert.equal(op.state, "completed");
      assert.ok((op.details as any).affected.some((d: any) => d.table === "client_prospects"));
      assert.deepEqual(await rows("survivor"), survivor);
    });
    await t.test("direct and indirect quote links remain navigable blockers; quote/company deletion retains profiles", async () => {
      await create("linked-prospect");
      await quote("direct-prospect", "linked-prospect");
      await quote("indirect-prospect", null);
      await db.execute(sql`INSERT INTO quote_prospects(quote_id,user_id,state) VALUES('indirect-prospect','linked-prospect','review')`);
      const before = await rows("linked-prospect");
      const p = await preview("linked-prospect");
      assert.equal(p.canDelete, false);
      assert.deepEqual(new Set(p.linkedQuotes.map(q => q.reference)), new Set(["PROSPECT-direct-prospect", "PROSPECT-indirect-prospect"]));
      assert.ok(p.linkedQuotes.every(q => q.href === `/admin/dashboard/quotes/${q.id}`));
      await assert.rejects(remove(p), /DELETION_BLOCKED/);
      assert.deepEqual(await rows("linked-prospect"), before);
      for (const id of ["direct-prospect", "indirect-prospect"]) await remove(await preview(id, "quotes"));
      assert.deepEqual(await rows("linked-prospect"), before);
      await db.execute(sql`INSERT INTO companies(id,name,owner_user_id) VALUES('prospect-company','Prospect Company','linked-prospect')`);
      await db.execute(sql`INSERT INTO company_memberships(company_id,user_id,role,status) VALUES('prospect-company','linked-prospect','owner','active')`);
      await remove(await preview("prospect-company", "companies"));
      assert.deepEqual(await rows("linked-prospect"), before);
      await remove(await preview("linked-prospect"));
    });
    await t.test("profile mutations, new dependencies and nested protected history fail closed", async () => {
      await create("changed-prospect");
      const p = await preview("changed-prospect");
      await db.execute(sql`UPDATE client_prospects SET phone='synthetic-new-phone' WHERE user_id='changed-prospect'`);
      await assert.rejects(remove(p), /REFRESH_PREVIEW/);
      const fresh = await preview("changed-prospect");
      await db.execute(sql`CREATE TABLE synthetic_prospect_history(id text PRIMARY KEY, user_id text REFERENCES client_prospects(user_id) ON DELETE CASCADE)`);
      await db.execute(sql`INSERT INTO synthetic_prospect_history VALUES('retain','changed-prospect')`);
      await assert.rejects(remove(fresh), /REFRESH_PREVIEW/);
      const blocked = await preview("changed-prospect");
      assert.equal(blocked.canDelete, false);
      assert.ok(blocked.blockers.some(b => b.table === "synthetic_prospect_history"));
      const before = await rows("changed-prospect");
      await assert.rejects(remove(blocked), /DELETION_BLOCKED/);
      assert.deepEqual(await rows("changed-prospect"), before);
      // Synthetic history is removed only to continue this disposable fixture.
      await db.execute(sql`DROP TABLE synthetic_prospect_history`);
      await quote("protected-prospect", null);
      await db.execute(sql`INSERT INTO quote_prospects(quote_id,user_id,state) VALUES('protected-prospect','changed-prospect','associated')`);
      await db.execute(sql`INSERT INTO operational_services(quote_id,snapshot) VALUES('protected-prospect','{}')`);
      const protectedPlan = await preview("changed-prospect");
      assert.equal(protectedPlan.canDelete, false);
      assert.match(protectedPlan.dependencies!.find(d => d.key === "quote:protected-prospect")!.reason.en, /do not erase/);
      await assert.rejects(remove(protectedPlan), /DELETION_BLOCKED/);
      assert.deepEqual(await rows("changed-prospect"), before);
    });
    await t.test("additional and composite references on the approved table are still blocked", async () => {
      await create("extra-reference");
      await db.execute(sql`ALTER TABLE client_prospects ADD COLUMN synthetic_other_user_id varchar REFERENCES users(id) ON DELETE CASCADE`);
      await db.execute(sql`UPDATE client_prospects SET synthetic_other_user_id='extra-reference' WHERE user_id='survivor'`);
      const p = await preview("extra-reference");
      assert.equal(p.canDelete, false);
      await assert.rejects(remove(p), /DELETION_BLOCKED/);
      assert.equal((await rows("survivor")).prospects.length, 1);
      await db.execute(sql`ALTER TABLE client_prospects DROP COLUMN synthetic_other_user_id`);
      await db.execute(sql`ALTER TABLE users ADD CONSTRAINT synthetic_user_pair UNIQUE(id,email)`);
      await db.execute(sql`ALTER TABLE client_prospects ADD CONSTRAINT synthetic_composite FOREIGN KEY(user_id,email) REFERENCES users(id,email) ON DELETE CASCADE`);
      const composite = await preview("extra-reference");
      assert.equal(composite.canDelete, false);
      await assert.rejects(remove(composite), /DELETION_BLOCKED/);
      await db.execute(sql`ALTER TABLE client_prospects DROP CONSTRAINT synthetic_composite`);
      await db.execute(sql`ALTER TABLE users DROP CONSTRAINT synthetic_user_pair`);
      // Even the approved column cannot acquire permission to target a
      // different key. Populate only this row for the synthetic extra FK.
      await db.execute(sql`ALTER TABLE client_prospects ADD CONSTRAINT synthetic_email_reference
        FOREIGN KEY(user_id) REFERENCES users(email) NOT VALID`);
      await db.execute(sql`UPDATE users SET email='extra-reference' WHERE id='extra-reference'`);
      const differentTarget = await preview("extra-reference");
      assert.equal(differentTarget.canDelete, false);
      await assert.rejects(remove(differentTarget), /DELETION_BLOCKED/);
      await db.execute(sql`ALTER TABLE client_prospects DROP CONSTRAINT synthetic_email_reference`);
      await remove(await preview("extra-reference"));
    });
    await t.test("failure after child deletion rolls back profile, account and audit together", async () => {
      await create("rollback-prospect");
      await db.execute(sql`CREATE FUNCTION synthetic_prospect_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'synthetic rollback'; END $$`);
      await db.execute(sql`CREATE TRIGGER synthetic_prospect_rollback BEFORE DELETE ON users
        FOR EACH ROW WHEN (OLD.id='rollback-prospect') EXECUTE FUNCTION synthetic_prospect_rollback()`);
      const before = await rows("rollback-prospect");
      await assert.rejects(remove(await preview("rollback-prospect")), /synthetic rollback/);
      assert.deepEqual(await rows("rollback-prospect"), before);
      assert.equal((await db.execute(sql`SELECT count(*) n FROM admin_deletion_operations WHERE target_id='rollback-prospect'`)).rows[0].n, "0");
      await db.execute(sql`DROP TRIGGER synthetic_prospect_rollback ON users`);
      await db.execute(sql`DROP FUNCTION synthetic_prospect_rollback()`);
      await remove(await preview("rollback-prospect"));
    });
    await t.test("mapped identity recovery retains prospects on uncertainty and rechecks them after provider work", async () => {
      await create("mapped-prospect", "claimed");
      await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email)
        VALUES('user_synthetic_prospect','mapped-prospect','mapped-prospect@example.test')`);
      providerFailure = true;
      await assert.rejects(remove(await preview("mapped-prospect")), /PROVIDER_DELETE_REQUIRES_REVIEW/);
      assert.equal((await rows("mapped-prospect")).prospects.length, 1);
      assert.equal((await rows("mapped-prospect")).users[0].is_active, false);
      providerFailure = false;
      duringProvider = async () => { await db.execute(sql`UPDATE client_prospects SET phone='synthetic-provider-change' WHERE user_id='mapped-prospect'`); };
      await assert.rejects(remove(await preview("mapped-prospect")), /RELATED_RECORDS_CHANGED_REVIEW_REQUIRED/);
      assert.equal((await rows("mapped-prospect")).prospects.length, 1);
      duringProvider = undefined;
      const recovery = await preview("mapped-prospect");
      assert.equal(recovery.recovery, true);
      await remove(recovery);
      assert.deepEqual(await rows("mapped-prospect"), { users: [], prospects: [] });
      assert.deepEqual(calls, ["user_synthetic_prospect", "user_synthetic_prospect"], "only mapped synthetic identities, no repeat after recorded success");
      assert.deepEqual(await rows("survivor"), survivor);
    });
  } finally {
    await service.close();
    await pool.end();
  }
});
