import { and, eq, inArray, sql } from "drizzle-orm";
import { db, getAccountDatabase, PLATFORM_AUTHORITY_INSTALLED_SQL } from "./db";
import { AsyncLocalStorage } from "node:async_hooks";
import { users, userRoles, platformRoles, platformRoleModules } from "@shared/schema";
import { PLATFORM_ADMIN_ALL_PERMISSIONS, PLATFORM_ADMIN_ROLE_VALUES, PLATFORM_CAPABILITIES, isAssistedQuotesRole, hasPlatformManagement } from "@shared/platformAdmin";
import { isRetiredPlatformRole } from "./platformRoleRetirement";
import { quoteAuditContext } from "./quoteAuditContext";

/** One role-selection and permission contract. Locked callers must supply their
 * transaction; no middleware result is accepted as command authority. */
export async function resolvePlatformContext(userId: string, requestedRole?: string | null, tx?: any) {
  const request = quoteAuditContext.getStore();
  if (requestedRole === undefined && request?.actorId === userId) requestedRole = request.platformRole;
  const executor = tx || db;
  if (tx) await tx.execute(sql`lock table users, user_roles, admin_permissions, platform_roles,
    platform_role_modules, platform_invitations, sessions, activity_logs in row exclusive mode`);
  const userQuery = executor.select({ active: users.isActive }).from(users).where(eq(users.id, userId));
  const [user] = await (tx ? userQuery.for("share") : userQuery);
  // Retained inactive choices still prevent a silent default to another role.
  // The active-only storage helper loses that evidence for ordinary reads.
  const roleQuery = executor.select().from(userRoles).where(eq(userRoles.userId, userId));
  const roles: (typeof userRoles.$inferSelect)[] = await (tx ? roleQuery.for("share") : roleQuery);
  const activeRoles = user?.active === true
    ? roles.filter((role: any) => role.isActive === true).map((role: any) => role.role) : [];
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
  const retainedChoices = new Set(roles.filter(role => !["client", "mover", "admin"].includes(role.role)).map(role => role.role));
  const selected = requestedRole != null ? slugs.includes(requestedRole) ? requestedRole : null
    : slugs.length === 1 && retainedChoices.size === 1 ? slugs[0] : null;
  const definition = definitions.find(role => role.slug === selected);
  const moduleQuery = definition ? executor.select().from(platformRoleModules)
    .where(eq(platformRoleModules.roleId, definition.id)) : null;
  const modules: string[] = moduleQuery
    ? (await (tx ? moduleQuery.for("share") : moduleQuery)).map((row: any) => row.moduleKey) : [];
  const valid = !modules.includes("action:staff:manage") &&
    modules.every(module => PLATFORM_ADMIN_ALL_PERMISSIONS.includes(module) ||
      module === PLATFORM_CAPABILITIES.ASSISTED_QUOTES);
  const permissions = selected === "super_admin"
    ? modules.includes("*") ? ["*"] : []
    : valid && (selected === "legacy_admin" || !modules.includes("module:role_management")) ? modules : [];
  return { roles: roles.filter(role => role.isActive === true), modules, definedSuperadmin: selected === "super_admin" && !!definition &&
      modules.includes("*"),
    access: { platformRoles: slugs, availablePlatformRoles: available,
    activePlatformRole: selected, effectivePermissions: permissions } };
}

/**
 * A session with NO selected role adopts the account's single active, current
 * platform role (e.g. Commercial), so retained inactive/legacy allocations
 * cannot block the authoritative role (owner request, 2026-11-06). The choice
 * is stored in the session, so the application and the installed SQL guards
 * (which receive the selected role) evaluate the same role.
 * - A session that already selected a role keeps it, including a revoked one:
 *   a live revocation is never silently replaced by a different role.
 * - Several active roles still require an explicit choice (no union).
 * Negative results are briefly cached per account to keep requests cheap.
 */
const noDefaultRole = new Map<string, number>();
const NO_DEFAULT_ROLE_TTL_MS = 30_000;
export async function adoptSoleActivePlatformRole(req: any, userId: string | undefined) {
  const session = req.session;
  if (!userId || !session || session.impersonatedUser || (session.activePlatformRole ?? "") !== "") return;
  const missed = noDefaultRole.get(userId);
  if (missed && Date.now() - missed < NO_DEFAULT_ROLE_TTL_MS) return;
  const { access } = await resolvePlatformContext(userId, null);
  if (access.platformRoles.length === 1) {
    noDefaultRole.delete(userId);
    session.activePlatformRole = access.platformRoles[0];
    return;
  }
  if (noDefaultRole.size > 5_000) noDefaultRole.clear();
  noDefaultRole.set(userId, Date.now());
}

const policyLease = new AsyncLocalStorage<boolean>();
/** A separate, narrowly scoped writer (including a remote inbox) cannot join
 * the business transaction. Hold its source-policy locks until its own commit.
 * No business writes or remote policy copies are performed by this lease. */
export async function withCurrentPlatformPolicyLease<T>(command: () => Promise<T>): Promise<T> {
  const context = quoteAuditContext.getStore();
  if (policyLease.getStore() || !context?.actorId || !context.platformRequirements?.size) return command();
  const requirements = [...context.platformRequirements];
  return getAccountDatabase().transaction(async tx => {
    // Without the installed helper the application's route check stands alone.
    const installed = await tx.execute(sql.raw(PLATFORM_AUTHORITY_INSTALLED_SQL));
    if (installed.rows[0]?.installed === true) await tx.execute(sql`select platform_lock_authority(${context.actorId},
      ${context.platformRole ?? null}, ARRAY[${sql.join(requirements.map(permission => sql`${permission}`), sql`, `)}]::text[])`);
    return policyLease.run(true, command);
  });
}

export type MoverAuthorityActor = { userId: string; role?: string | null; impersonating?: boolean };
export type MoverAuthorityAction = "activation" | "lifecycle" | "document_waiver";
export async function moverAuthority(tx: any, actor: MoverAuthorityActor, action: MoverAuthorityAction) {
  if (actor.impersonating) return { allowed: false, code: "ACTIVATION_IMPERSONATION_DENIED" };
  const [user] = await tx.select().from(users).where(eq(users.id, actor.userId)).for("share");
  if (!user?.isActive) return { allowed: false, code: "ADMIN_ACCOUNT_INACTIVE" };
  const { access, modules, definedSuperadmin } = await resolvePlatformContext(actor.userId, actor.role, tx);
  const permissions = access.effectivePermissions;
  // Activation shares module compatibility. Other lifecycle/waiver commands
  // retain their stricter defined-superadmin boundary; activation is not a waiver.
  const root = action === "activation" ? permissions.includes("*") : definedSuperadmin;
  const permitted = root || (action !== "document_waiver" && !permissions.includes("*") &&
    (action === "activation" || (modules.every(module => PLATFORM_ADMIN_ALL_PERMISSIONS.includes(module)) &&
      !modules.includes("module:role_management"))) &&
    hasPlatformManagement(permissions, "action:companies:manage") &&
    (action === "activation" || permissions.includes(PLATFORM_CAPABILITIES.MOVER_LIFECYCLE_MANAGE)));
  return { allowed: permitted, code: permitted ? "ALLOWED" : "PLATFORM_ROLE_DENIED" };
}
