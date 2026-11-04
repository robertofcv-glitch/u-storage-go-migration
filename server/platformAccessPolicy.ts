import { and, eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { users, userRoles, adminPermissions, platformRoles, platformRoleModules } from "@shared/schema";
import { PLATFORM_ADMIN_ALL_PERMISSIONS, PLATFORM_ADMIN_ROLE_VALUES, PLATFORM_CAPABILITIES, isAssistedQuotesRole } from "@shared/platformAdmin";
import { isRetiredPlatformRole } from "./platformRoleRetirement";

/** One role-selection and permission contract. Locked callers must supply their
 * transaction; no middleware result is accepted as command authority. */
export async function resolvePlatformContext(userId: string, requestedRole?: string | null, tx?: any) {
  const executor = tx || db;
  const roles: (typeof userRoles.$inferSelect)[] = tx
    ? await tx.select().from(userRoles).where(eq(userRoles.userId, userId)).for("share")
    : await storage.getUserRoles(userId);
  const legacy = tx
    ? (await tx.select().from(adminPermissions).where(eq(adminPermissions.userId, userId)).for("share"))[0]
    : await storage.getAdminPermissions(userId);
  const activeRoles = roles.filter((role: any) => role.isActive === true).map((role: any) => role.role);
  const candidates = activeRoles.filter((role: string) => !["client", "mover", "admin"].includes(role));
  const query = candidates.length ? executor.select().from(platformRoles).where(and(
    inArray(platformRoles.slug, candidates), eq(platformRoles.isActive, true))) : null;
  const stored = query ? await (tx ? query.for("share") : query) : [];
  const definitions = [];
  for (const definition of stored) {
    if (!await isRetiredPlatformRole(executor, definition.id, !!tx)) definitions.push(definition);
  }
  definitions.sort((a, b) => a.slug.localeCompare(b.slug));
  const available = definitions.map(({ slug, name }) => ({ slug, name }));
  const slugs = definitions.map(role => role.slug);
  const legacySuperAdmin = legacy?.isSuperAdmin === true && activeRoles.includes("admin");
  if (legacySuperAdmin && !slugs.includes("super_admin")) {
    slugs.push("super_admin");
    available.unshift({ slug: "super_admin", name: "Super Admin" });
  }
  const selected = requestedRole != null ? slugs.includes(requestedRole) ? requestedRole : null
    : slugs.includes("super_admin") ? "super_admin" : slugs[0] || null;
  const definition = definitions.find(role => role.slug === selected);
  const moduleQuery = definition ? executor.select().from(platformRoleModules)
    .where(eq(platformRoleModules.roleId, definition.id)) : null;
  const modules: string[] = moduleQuery
    ? (await (tx ? moduleQuery.for("share") : moduleQuery)).map((row: any) => row.moduleKey) : [];
  const valid = modules.every(module => PLATFORM_ADMIN_ALL_PERMISSIONS.includes(module) ||
    (module === PLATFORM_CAPABILITIES.ASSISTED_QUOTES && isAssistedQuotesRole(selected)));
  const permissions = selected === "super_admin"
    ? legacySuperAdmin || (modules.length === 1 && modules[0] === "*") ? ["*"] : []
    : valid && (selected === "legacy_admin" || !modules.includes("module:role_management")) ? modules : [];
  return { roles, modules, definedSuperadmin: selected === "super_admin" && !!definition &&
      modules.length === 1 && modules[0] === "*",
    access: { platformRoles: slugs, availablePlatformRoles: available,
    activePlatformRole: selected, effectivePermissions: permissions } };
}

export type MoverAuthorityActor = { userId: string; role?: string | null; impersonating?: boolean };
export type MoverAuthorityAction = "activation" | "lifecycle" | "document_waiver";
export async function moverAuthority(tx: any, actor: MoverAuthorityActor, action: MoverAuthorityAction) {
  if (actor.impersonating) return { allowed: false, code: "ACTIVATION_IMPERSONATION_DENIED" };
  const [user] = await tx.select().from(users).where(eq(users.id, actor.userId)).for("share");
  if (!user?.isActive) return { allowed: false, code: "ADMIN_ACCOUNT_INACTIVE" };
  const { roles, access, modules, definedSuperadmin } = await resolvePlatformContext(actor.userId, actor.role, tx);
  // Match the route's administrator-membership guard as well as its selected
  // policy. A custom company role alone never manufactures platform identity.
  if (!roles.some(role => role.isActive === true && (role.role === "admin" ||
      (PLATFORM_ADMIN_ROLE_VALUES as string[]).includes(role.role))))
    return { allowed: false, code: "PLATFORM_ROLE_DENIED" };
  const permissions = access.effectivePermissions;
  // Activation shares module compatibility. Other lifecycle/waiver commands
  // retain their stricter defined-superadmin boundary; activation is not a waiver.
  const root = action === "activation" ? permissions.includes("*") : definedSuperadmin;
  const permitted = root || (action !== "document_waiver" && !permissions.includes("*") &&
    (action === "activation" || (modules.every(module => PLATFORM_ADMIN_ALL_PERMISSIONS.includes(module)) &&
      !modules.includes("module:role_management"))) &&
    permissions.includes(action === "activation" ? "module:companies" : PLATFORM_CAPABILITIES.MOVER_LIFECYCLE_MANAGE));
  return { allowed: permitted, code: permitted ? "ALLOWED" : "PLATFORM_ROLE_DENIED" };
}
