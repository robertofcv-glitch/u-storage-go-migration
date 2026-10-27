import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { AdminDeletionService } from "./adminDeletion/service";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { provisionVerifiedIdentity } from "./clerkIdentity";

test("partial mapped-provider timeout checkpoints never restore access or replay successful subjects", async () => {
  process.env.SESSION_SECRET = "synthetic-lifecycle-recovery-only";
  await db.execute(sql.raw(await readFile("migrations/admin_deletion_operations.sql", "utf8")));
  await db.execute(sql`INSERT INTO users(id,email) VALUES ('root','root@example.test'),('target','target@example.test')`);
  await db.execute(sql`INSERT INTO admin_permissions(user_id,is_super_admin) VALUES ('root',true)`);
  await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES ('root','admin'),('target','client')`);
  // Current schema is one subject per user. Model a historical multi-subject
  // mapping only in this disposable DB to verify partial checkpoint recovery.
  await db.execute(sql`ALTER TABLE auth_identities DROP CONSTRAINT auth_identities_user_id_unique`);
  await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email)
    VALUES ('mapped-a','target','target@example.test'),('mapped-b','target','target@example.test')`);
  await initializeAdminDeletion();
  const calls: string[] = [];
  let uncertain = true;
  const service = new AdminDeletionService(async subject => {
    calls.push(subject);
    if (subject === "mapped-b" && uncertain) return new Promise(() => {});
    return { deleted: true };
  }, 30);
  const remove = (p: any) => service.remove({ id: "root" }, "users", "target", {
    previewToken: p.previewToken, confirmation: p.confirmationText, reason: "Disposable recovery verification",
  });
  try {
    const p = await service.preview({ id: "root" }, "users", "target");
    await assert.rejects(remove(p), /PROVIDER_DELETE_REQUIRES_REVIEW/);
    assert.equal((await db.execute(sql`SELECT is_active FROM users WHERE id='target'`)).rows[0].is_active, false);
    await assert.rejects(provisionVerifiedIdentity({ subject: "mapped-b", email: "target@example.test", verified: true }));
    const checkpoint = (await db.execute(sql`SELECT state,details FROM admin_deletion_operations WHERE target_id='target'`)).rows[0] as any;
    assert.notEqual(checkpoint.state, "completed");
    assert.deepEqual(checkpoint.details.providerDeleted, ["mapped-a"]);
    uncertain = false;
    const recovery = await service.preview({ id: "root" }, "users", "target");
    assert.equal(recovery.recovery, true);
    await remove(recovery);
    assert.deepEqual(calls, ["mapped-a", "mapped-b", "mapped-b"]);
    await assert.rejects(provisionVerifiedIdentity({ subject: "mapped-a", email: "target@example.test", verified: true }));
    const fresh = await provisionVerifiedIdentity({ subject: "brand-new-subject", email: "target@example.test", verified: true });
    assert.notEqual(fresh.id, "target");
    assert.equal((await db.execute(sql`SELECT count(*) n FROM company_memberships WHERE user_id=${fresh.id}`)).rows[0].n, "0");
    const roles = (await db.execute(sql`SELECT role FROM user_roles WHERE user_id=${fresh.id}`)).rows.map(row => row.role);
    assert.deepEqual(roles, ["client"]);
  } finally { await service.close(); await closeAccountDatabase(); await pool.end(); }
});
