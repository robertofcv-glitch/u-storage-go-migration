import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { users, userRoles, adminPermissions, platformRoles, platformRoleModules, activityLogs } from "@shared/schema";
import { PLATFORM_ROLE_PERMISSIONS } from "@shared/platformAdmin";
import { getPlatformAdminAccess } from "./authMiddleware";
import { planPlatformRoleReconciliation, previewPlatformRoleReconciliation, applyPlatformRoleReconciliation } from "./platformRoleReconciliation";

test("dry-run only proposes missing known definitions, preserving custom and disabled policies", () => {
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
  assert.deepEqual(plan.changes, [{ slug: "accounting", modules: [...PLATFORM_ROLE_PERMISSIONS.accounting].sort() }]);
  assert.deepEqual(plan.review.map(row => row.slug), ["commercial", "constructor", "custom-finance", "operations"]);
  assert.ok(plan.review.every(row => row.reason.includes("review") || row.reason.includes("inferred")));
});

test("selective reconciliation is reviewed, attributable and idempotent without modifying accounts", async () => {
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
      { userId: targetId, role: "admin" }, { userId: targetId, role: "accounting" },
      { userId: targetId, role: customSlug, isActive: false },
    ]);
    await db.insert(adminPermissions).values({ userId: actorId, isSuperAdmin: true });
    const accountsBefore = await db.select().from(users);
    const assignmentsBefore = await db.select().from(userRoles);
    const definitionsBefore = await db.select().from(platformRoles);
    assert.deepEqual((await getPlatformAdminAccess(targetId)).effectivePermissions, []);
    const plan = await previewPlatformRoleReconciliation();
    assert.deepEqual(plan.changes.map(row => row.slug), ["accounting"]);
    assert.deepEqual(plan.review.map(row => row.slug), [customSlug]);
    assert.deepEqual(await db.select().from(platformRoles), definitionsBefore, "dry run writes nothing");
    await assert.rejects(applyPlatformRoleReconciliation(targetId, plan.digest), /super admin/);
    await assert.rejects(applyPlatformRoleReconciliation(actorId, "unreviewed"), /fresh dry run/);
    assert.deepEqual(await db.select().from(platformRoles), definitionsBefore, "rejections write nothing");
    await applyPlatformRoleReconciliation(actorId, plan.digest);
    assert.deepEqual(new Set((await getPlatformAdminAccess(targetId)).effectivePermissions), new Set(PLATFORM_ROLE_PERMISSIONS.accounting));
    const [definition] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "accounting"));
    const modules = await db.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, definition.id));
    assert.equal(modules.length, PLATFORM_ROLE_PERMISSIONS.accounting.length);
    const audit = await db.select().from(activityLogs).where(eq(activityLogs.action, "platform_role.reconciled"));
    assert.equal(audit.length, 1);
    assert.equal(audit[0].userId, actorId);
    assert.deepEqual(audit[0].details, { slug: "accounting", before: null, after: plan.changes[0].modules, approvedDigest: plan.digest });
    const next = await previewPlatformRoleReconciliation();
    assert.deepEqual(next.changes, []);
    await applyPlatformRoleReconciliation(actorId, next.digest);
    assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.action, "platform_role.reconciled"))).length, 1);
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
