import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { activityLogs, platformRoles, platformRoleModules, userRoles } from "@shared/schema";
import { PLATFORM_ROLE_PERMISSIONS, PLATFORM_ADMIN_ALL_MODULES } from "@shared/platformAdmin";
import { getPlatformAdminAccess } from "./authMiddleware";

const knownPolicies: Record<string, string[]> = {
  ...PLATFORM_ROLE_PERMISSIONS,
  legacy_admin: PLATFORM_ADMIN_ALL_MODULES,
};

type Snapshot = {
  definitions: { id: string; slug: string; isActive: boolean; isSystem: boolean }[];
  modules: { roleId: string; moduleKey: string }[];
  assignments: { role: string; isActive: boolean | null }[];
};

export function planPlatformRoleReconciliation(snapshot: Snapshot) {
  const assigned = [...new Set(snapshot.assignments.map(row => row.role))]
    .filter(slug => !["admin", "client", "mover"].includes(slug)).sort();
  const changes: { slug: string; modules: string[] }[] = [];
  const review: { slug: string; reason: string }[] = [];
  for (const slug of assigned) {
    const definition = snapshot.definitions.find(row => row.slug === slug);
    const expected = Object.prototype.hasOwnProperty.call(knownPolicies, slug) ? knownPolicies[slug] : undefined;
    if (!expected) {
      review.push({ slug, reason: "Custom policy: no inferred repair" });
    } else if (!definition) {
      changes.push({ slug, modules: [...expected].sort() });
    } else {
      const actual = snapshot.modules.filter(row => row.roleId === definition.id).map(row => row.moduleKey).sort();
      if (!definition.isActive || !definition.isSystem || JSON.stringify(actual) !== JSON.stringify([...expected].sort())) {
        review.push({ slug, reason: "Existing inactive, custom or differing policy: preserved for review" });
      }
    }
  }
  const diff = { changes, review };
  return { ...diff, digest: createHash("sha256").update(JSON.stringify(diff)).digest("hex") };
}

async function snapshot(client: Pick<typeof db, "select">) {
  return {
    definitions: await client.select({ id: platformRoles.id, slug: platformRoles.slug, isActive: platformRoles.isActive, isSystem: platformRoles.isSystem }).from(platformRoles),
    modules: await client.select({ roleId: platformRoleModules.roleId, moduleKey: platformRoleModules.moduleKey }).from(platformRoleModules),
    assignments: await client.select({ role: userRoles.role, isActive: userRoles.isActive }).from(userRoles),
  };
}

export async function previewPlatformRoleReconciliation() {
  return db.transaction(async tx => {
    await tx.execute(sql`set transaction isolation level repeatable read, read only`);
    return planPlatformRoleReconciliation(await snapshot(tx));
  });
}

// Deliberately not called at startup or from a public route. This requires an
// operator-reviewed digest and an explicitly authorized actor.
export async function applyPlatformRoleReconciliation(actorId: string, approvedDigest: string) {
  return db.transaction(async tx => {
    await tx.execute(sql`lock table platform_roles, platform_role_modules, user_roles, admin_permissions in share row exclusive mode`);
    if (!(await getPlatformAdminAccess(actorId)).effectivePermissions.includes("*")) {
      throw new Error("A currently authorized super admin must approve reconciliation");
    }
    const plan = planPlatformRoleReconciliation(await snapshot(tx));
    if (plan.digest !== approvedDigest) throw new Error("Role policy diff changed; review a fresh dry run");
    for (const change of plan.changes) {
      const [definition] = await tx.insert(platformRoles).values({
        slug: change.slug, name: change.slug === "legacy_admin" ? "Admin" : change.slug,
        isSystem: true, createdBy: actorId, updatedBy: actorId,
      }).returning();
      await tx.insert(platformRoleModules).values(change.modules.map(moduleKey => ({ roleId: definition.id, moduleKey })));
      await tx.insert(activityLogs).values({
        userId: actorId, actorRole: "admin", action: "platform_role.reconciled",
        entityType: "platform_role", entityId: definition.id,
        details: { slug: change.slug, before: null, after: change.modules, approvedDigest },
      });
    }
    return plan;
  });
}
