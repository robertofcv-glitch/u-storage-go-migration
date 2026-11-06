import { createHash } from "node:crypto";
import { db } from "./db";
import { platformRoles, platformRoleModules, userRoles } from "@shared/schema";
import { PLATFORM_ROLE_PERMISSIONS, PLATFORM_ADMIN_ALL_MODULES } from "@shared/platformAdmin";
import { lockReviewer } from "./staffAccess";
import { quoteAuditContext } from "./quoteAuditContext";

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
      review.push({ slug, reason: "Missing retained definition: do not reconstruct an identity or infer policy from its slug. Review an exact new role and target-specific allocation." });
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
    return planPlatformRoleReconciliation(await snapshot(tx));
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

// Deliberately not called at startup or from a public route. This requires an
// operator-reviewed digest and an explicitly authorized actor.
export async function applyPlatformRoleReconciliation(actorId: string, approvedDigest: string) {
  return db.transaction(async tx => {
    await lockReviewer(tx, { id: actorId, activeRole: quoteAuditContext.getStore()?.platformRole ?? undefined });
    const plan = planPlatformRoleReconciliation(await snapshot(tx));
    if (plan.digest !== approvedDigest) throw new Error("Role policy diff changed; review a fresh dry run");
    // Kept as a read-only compatibility entry point. Definition creation inferred
    // from old slugs is retired; use the explicit current-identity review path.
    return plan;
  });
}
