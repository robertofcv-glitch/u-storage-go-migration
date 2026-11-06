import test from "node:test";
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { assignPlatformAdminRole } from "./adminAccess";
import { activityLogs, adminPermissions, userRoles, users, platformRoles, platformRoleModules } from "@shared/schema";

test("existing-platform role updates use the account connection without unlocking application writes", async () => {
  const previousMode = process.env.CLERK_ACCOUNT_MODE;
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  const [actor, target] = await db.insert(users).values([
    { email: "role-operator@example.test" },
    { email: "role-target@example.test" },
  ]).returning();
  await db.insert(userRoles).values([
    { userId: actor.id, role: "admin" },
    { userId: actor.id, role: "super_admin" },
    { userId: target.id, role: "client" },
    { userId: target.id, role: "mover" },
    { userId: target.id, role: "admin" },
    { userId: target.id, role: "super_admin" },
  ]);
  await db.insert(adminPermissions).values([{ userId: target.id, isSuperAdmin: true }, { userId: actor.id, isSuperAdmin: false }]);
  const [rootDefinition] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  await db.insert(platformRoleModules).values(["module:quotes", "module:users"].map(moduleKey =>
    ({ roleId: rootDefinition.id, moduleKey }))).onConflictDoNothing();

  // Reproduce the production pool option on every application connection,
  // including clients opened after this test starts. The account pool is separate.
  pool.options.options = "-c default_transaction_read_only=on";
  await pool.query("set default_transaction_read_only = on");
  try {
    await assert.rejects(db.transaction(async tx => {
      await tx.execute(sql`select id from ${users} where ${users.id} = ${target.id} for update`);
    }), (error: any) => error.cause?.code === "25006");

    const result = await assignPlatformAdminRole({
      targetUserId: target.id, actorId: actor.id, newRole: "operations",
    });
    assert.ok(result.previousRoles.includes("super_admin"));
    const activeRoles = await db.select().from(userRoles).where(and(
      eq(userRoles.userId, target.id), eq(userRoles.isActive, true),
    ));
    assert.deepEqual(activeRoles.map(r => r.role).sort(), ["admin", "client", "mover", "operations"]);
    const [permissions] = await db.select().from(adminPermissions)
      .where(eq(adminPermissions.userId, target.id));
    assert.equal(permissions.isSuperAdmin, true, "historical flags are preserved, not effective authority or maintenance targets");
    const [user] = await db.select().from(users).where(eq(users.id, target.id));
    assert.equal(user.userType, "admin");
    const logs = await db.select().from(activityLogs).where(eq(activityLogs.entityId, target.id));
    assert.equal(logs.length, 1);
    assert.equal(logs[0].action, "admin.platform_role.updated");
    assert.equal(logs[0].userId, actor.id);

    await assert.rejects(assignPlatformAdminRole({
      targetUserId: target.id, actorId: actor.id, newRole: "nonexistent-role",
    }), /active platform role definition/);
    // A failed audit FK must roll back roles, flags and user changes together.
    await assert.rejects(assignPlatformAdminRole({
      targetUserId: target.id, actorId: "nonexistent-actor", newRole: "super_admin",
    }));
    const afterFailure = await db.select().from(userRoles).where(and(
      eq(userRoles.userId, target.id), eq(userRoles.isActive, true),
    ));
    assert.deepEqual(afterFailure.map(r => r.role).sort(), activeRoles.map(r => r.role).sort());
    const [afterPermissions] = await db.select().from(adminPermissions)
      .where(eq(adminPermissions.userId, target.id));
    assert.equal(afterPermissions.isSuperAdmin, true, "a rejected change must also preserve historical flags");
    assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.entityId, target.id))).length, 1);
    await assert.rejects(assignPlatformAdminRole({
      targetUserId: actor.id, actorId: actor.id, newRole: "operations",
    }), (error: any) => error.code === "LAST_SUPERADMIN",
    "a retained legacy root flag on the demoted user cannot replace the last current root");
    await assert.rejects(db.update(users).set({ userType: "client" }).where(eq(users.id, target.id)),
      (error: any) => error.cause?.code === "25006");
  } finally {
    if (previousMode === undefined) delete process.env.CLERK_ACCOUNT_MODE;
    else process.env.CLERK_ACCOUNT_MODE = previousMode;
    await closeAccountDatabase();
    await pool.end();
  }
});
