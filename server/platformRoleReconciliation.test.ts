import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { users, userRoles, adminPermissions, platformRoles, platformRoleModules, activityLogs } from "@shared/schema";
import { PLATFORM_ROLE_PERMISSIONS } from "@shared/platformAdmin";
import { getPlatformAdminAccess } from "./authMiddleware";
import { planPlatformRoleReconciliation, previewPlatformRoleReconciliation, applyPlatformRoleReconciliation } from "./platformRoleReconciliation";

test("dry-run preserves identities and never infers missing definitions from known names", () => {
  const plan = planPlatformRoleReconciliation({
    definitions: [
      { id: "operations", slug: "operations", isActive: false, isSystem: true },
      { id: "commercial", slug: "commercial", isActive: true, isSystem: false },
    ],
    modules: [],
    assignments: [
      { role: "accounting", isActive: true }, { role: "operations", isActive: true },
      { role: "commercial", isActive: true }, { role: "custom-finance", isActive: true },
      { role: "constructor", isActive: true },
      { role: "admin", isActive: true },
    ],
  });
  assert.deepEqual(plan.changes, []);
  assert.deepEqual(plan.review.map(row => row.slug), ["accounting", "commercial", "constructor", "custom-finance", "operations"]);
  assert.ok(plan.review.every(row => /review|inferred/i.test(row.reason)));
});

test("retired repair entry point cannot recreate a missing role or grant default permissions", async () => {
  const actorId = randomUUID();
  const targetId = randomUUID();
  const customSlug = `unknown_${targetId}`;
  try {
    // This file has its own fresh database; no restored policy is deleted.
    await db.delete(platformRoles).where(eq(platformRoles.slug, "accounting"));
    await db.insert(users).values([
      { id: actorId, email: `${actorId}@example.test`, userType: "admin" },
      { id: targetId, email: `${targetId}@example.test`, userType: "admin" },
    ]);
    await db.insert(userRoles).values([
      { userId: actorId, role: "admin" },
      { userId: actorId, role: "super_admin" },
      { userId: targetId, role: "admin" }, { userId: targetId, role: "accounting" },
      { userId: targetId, role: customSlug, isActive: false },
    ]);
    await db.insert(adminPermissions).values({ userId: actorId, isSuperAdmin: false });
    const accountsBefore = await db.select().from(users);
    const assignmentsBefore = await db.select().from(userRoles);
    const definitionsBefore = await db.select().from(platformRoles);
    assert.deepEqual((await getPlatformAdminAccess(targetId)).effectivePermissions, []);
    const plan = await previewPlatformRoleReconciliation();
    assert.deepEqual(plan.changes, []);
    assert.deepEqual(plan.review.map(row => row.slug), ["accounting", customSlug]);
    assert.deepEqual(await db.select().from(platformRoles), definitionsBefore, "dry run writes nothing");
    await assert.rejects(applyPlatformRoleReconciliation(targetId, plan.digest), /SUPERADMIN_REQUIRED/);
    await assert.rejects(applyPlatformRoleReconciliation(actorId, "unreviewed"), /fresh dry run/);
    assert.deepEqual(await db.select().from(platformRoles), definitionsBefore, "rejections write nothing");
    await applyPlatformRoleReconciliation(actorId, plan.digest);
    assert.deepEqual((await getPlatformAdminAccess(targetId)).effectivePermissions, []);
    assert.deepEqual(await db.select().from(platformRoles), definitionsBefore);
    const audit = await db.select().from(activityLogs).where(eq(activityLogs.action, "platform_role.reconciled"));
    assert.equal(audit.length, 0);
    const next = await previewPlatformRoleReconciliation();
    assert.deepEqual(next.changes, []);
    await applyPlatformRoleReconciliation(actorId, next.digest);
    assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.action, "platform_role.reconciled"))).length, 0);
    assert.deepEqual(await db.select().from(users), accountsBefore);
    assert.deepEqual(await db.select().from(userRoles), assignmentsBefore);
    assert.equal((await db.select().from(platformRoles).where(eq(platformRoles.slug, customSlug))).length, 0);
  } finally {
    await db.delete(activityLogs).where(eq(activityLogs.userId, actorId));
    await db.delete(platformRoles).where(eq(platformRoles.createdBy, actorId));
    await db.delete(users).where(eq(users.id, targetId));
    await db.delete(users).where(eq(users.id, actorId));
  }
});
