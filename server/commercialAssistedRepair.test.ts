import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, pool } from "./db";
import { activityLogs, adminPermissions, platformRoles, platformRoleModules, userRoles, users } from "@shared/schema";

test("operator-only correction and rollback are atomic, audited and refuse drift", async () => {
  const actor = randomUUID(), target = randomUUID();
  const [role] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "commercial"));
  assert.ok(role);
  const expected = ["module:analytics", "module:communications", "module:dashboard", "module:marketing", "module:pricing", "module:quotes", "module:ratings"];
  const cap = "capability:quotes:assisted";
  await db.insert(users).values([{ id: actor, email: "repair-root@example.test", isActive: true }, { id: target, email: "repair-target@example.test", isActive: true }]);
  await db.insert(userRoles).values([{ userId: actor, role: "admin" }, { userId: target, role: "commercial" }]);
  await db.insert(adminPermissions).values({ userId: actor, isSuperAdmin: true });
  await db.delete(platformRoleModules).where(eq(platformRoleModules.roleId, role.id));
  await db.insert(platformRoleModules).values(expected.map(moduleKey => ({ roleId: role.id, moduleKey })));
  const template = await readFile("scripts/approve-commercial-assisted-access.sql", "utf8");
  const correction = template
    .replaceAll("REPLACE_WITH_CONFIRMED_SUPERADMIN_USER_ID", actor)
    .replaceAll("REPLACE_WITH_CONFIRMED_AFFECTED_USER_ID", target)
    .replaceAll("REPLACE_WITH_REVIEWED_COMMERCIAL_ROLE_ID", role.id)
    .replaceAll("REPLACE_WITH_APPROVAL_REFERENCE", "synthetic-approved-exact-diff");
  const run = async (text: string) => {
    const client = await pool.connect();
    try { await client.query(text); }
    finally { await client.query("ROLLBACK"); client.release(); }
  };
  const modules = async () => (await db.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, role.id))).map(row => row.moduleKey).sort();
  const failure = (pattern: RegExp) => (error: any) => pattern.test(error.message);
  try {
    await assert.rejects(run(template), failure(/Explicit reviewed/));
    await assert.rejects(run(correction.replaceAll(actor, target)), failure(/authorized superadmin/));
    await db.update(platformRoles).set({ isActive: false }).where(eq(platformRoles.id, role.id));
    await assert.rejects(run(correction), failure(/active account\/role/));
    await db.update(platformRoles).set({ isActive: true }).where(eq(platformRoles.id, role.id));
    await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:payments" });
    await assert.rejects(run(correction), failure(/fresh reviewed diff/));
    await db.delete(platformRoleModules).where(and(eq(platformRoleModules.roleId, role.id), eq(platformRoleModules.moduleKey, "module:payments")));
    await assert.rejects(run(correction.replace("INSERT INTO activity_logs(", "INSERT INTO nonexistent_audit_table(")), failure(/nonexistent_audit_table/));
    assert.deepEqual(await modules(), expected, "audit failure must roll back the grant");
    await run(correction);
    assert.deepEqual(await modules(), [cap, ...expected]);
    const [grant] = await db.select().from(activityLogs).where(eq(activityLogs.action, "platform_role.assisted_access_granted"));
    assert.equal(grant.userId, actor);
    assert.deepEqual((grant.details as any).before, expected);
    assert.deepEqual((grant.details as any).affectedUserIds, [target]);
    await assert.rejects(run(correction), failure(/fresh reviewed diff/));
    const rollback = (await readFile("scripts/rollback-commercial-assisted-access.sql", "utf8"))
      .replaceAll("REPLACE_WITH_CONFIRMED_SUPERADMIN_USER_ID", actor)
      .replaceAll("REPLACE_WITH_VERIFIED_GRANT_AUDIT_ID", grant.id)
      .replaceAll("REPLACE_WITH_ROLLBACK_APPROVAL_REFERENCE", "synthetic-approved-rollback");
    await run(rollback);
    assert.deepEqual(await modules(), expected);
    assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.action, "platform_role.assisted_access_rolled_back"))).length, 1);
    assert.equal((await db.select().from(userRoles).where(and(eq(userRoles.userId, target), eq(userRoles.isActive, true))))[0].role, "commercial");
  } finally {
    await pool.end();
  }
});
