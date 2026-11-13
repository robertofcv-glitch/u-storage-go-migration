import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { Router } from "express";
import { getAccountDatabase } from "./db";
import { activityLogs, platformRoles, platformRoleModules, platformInvitations, sessions, userRoles, users } from "@shared/schema";
import { PLATFORM_ADMIN_ALL_PERMISSIONS, PLATFORM_ADMIN_ROLE_VALUES, validatePlatformRoleModules } from "@shared/platformAdmin";
import { getCallerUserId, isAdminImpersonating } from "./authMiddleware";
import { canReviewStaff, lockReviewer, type StaffActor } from "./staffAccess";
import { isRetiredPlatformRole, ROLE_RETIRED_ACTION } from "./platformRoleRetirement";
import { previewOperationsConsolidation, applyOperationsConsolidation } from "./operationsRoleConsolidation";
import { SECTION_POLICY_KEYS } from "@shared/sectionPermissions";

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export class RoleManagementError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
async function roleState(tx: any, id: string) {
  const [role] = await tx.select().from(platformRoles).where(eq(platformRoles.id, id));
  if (!role) throw new RoleManagementError("Role not found", 404);
  const modules = (await tx.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, id)))
    .map((r: any) => r.moduleKey as string).sort();
  const retired = await isRetiredPlatformRole(tx, id);
  return { ...role, modules, retired, revision: digest({ role, modules, retired }) };
}
export async function roleImpact(tx: any, id: string) {
  const role = await roleState(tx, id);
  const assignments = await tx.select({ id: userRoles.id, userId: userRoles.userId, isActive: userRoles.isActive,
    fullName: users.fullName, firstName: users.firstName, lastName: users.lastName, email: users.email })
    .from(userRoles).leftJoin(users, eq(users.id, userRoles.userId)).where(eq(userRoles.role, role.slug)).orderBy(userRoles.id);
  const invitations = await tx.select({ id: platformInvitations.id, status: platformInvitations.status,
    deliveryStatus: platformInvitations.deliveryStatus, version: platformInvitations.version,
    fullName: platformInvitations.fullName, email: platformInvitations.email })
    .from(platformInvitations).where(eq(platformInvitations.roleSlug, role.slug)).orderBy(platformInvitations.id);
  const selections = await tx.select({ id: sql<string>`md5(${sessions.sid})`, expire: sessions.expire,
    evidence: sql<string>`md5(${sessions.sess}::text)` })
    .from(sessions).where(sql`${sessions.sess}->>'activePlatformRole' = ${role.slug}`).orderBy(sessions.sid);
  const references = { assignments, invitations, selections };
  return { role, ...references, digest: digest({ role, references }) };
}
async function locked<T>(actor: StaffActor, operation: (tx: any) => Promise<T>) {
  return getAccountDatabase().transaction(async tx => {
    // All role/reference writers acquire conflicting row/table locks. Recheck
    // reviewer authority only after acquiring them, never trust route-time access.
    await tx.execute(sql`lock table users, user_roles, admin_permissions, platform_roles,
      platform_role_modules, platform_invitations, sessions, activity_logs in share row exclusive mode`);
    await lockReviewer(tx, actor);
    return operation(tx);
  });
}
async function assertSectionRegistry(tx: any, modules: readonly string[]) {
  if (!modules.some(key => SECTION_POLICY_KEYS.includes(key))) return;
  const present = await tx.execute(sql`SELECT to_regprocedure('platform_known_permission_keys()') IS NOT NULL AS ready`);
  if (!present.rows[0]?.ready) throw new RoleManagementError("Section permission installation is not ready; no role access was changed.");
  const result = await tx.execute(sql`SELECT platform_known_permission_keys() AS keys`);
  if (!SECTION_POLICY_KEYS.every(key => result.rows[0]?.keys?.includes(key)))
    throw new RoleManagementError("Section permission installation is not ready; no role access was changed.");
}
export async function createManagedRole(actor: StaffActor, input: any) {
  return locked(actor, async tx => {
    const slug = String(input.slug || "").trim().toLowerCase(), name = String(input.name || "").trim();
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(slug) || !name || name.length > 160 ||
      ["admin", "client", "mover", "legacy_admin", ...PLATFORM_ADMIN_ROLE_VALUES].includes(slug))
      throw new RoleManagementError("A valid, non-reserved stable identity and name are required", 400);
    const validation = validatePlatformRoleModules(input.modules ?? []);
    if (!validation.valid) throw new RoleManagementError(validation.message, 400);
    await assertSectionRegistry(tx, validation.modules);
    if (input.isActive !== undefined && typeof input.isActive !== "boolean") throw new RoleManagementError("Active status must be boolean", 400);
    const [historicalAssignment] = await tx.select({ id: userRoles.id }).from(userRoles).where(eq(userRoles.role, slug)).limit(1);
    const [historicalInvitation] = await tx.select({ id: platformInvitations.id }).from(platformInvitations)
      .where(eq(platformInvitations.roleSlug, slug)).limit(1);
    const [historicalIdentity] = await tx.select({ id: activityLogs.id }).from(activityLogs).where(and(
      eq(activityLogs.entityType, "platform_role"),
      sql`jsonb_path_exists(${activityLogs.details}::jsonb, '$.**.slug ? (@ == $slug)',
        jsonb_build_object('slug', ${slug}::text))`)).limit(1);
    if (historicalAssignment || historicalInvitation || historicalIdentity)
      throw new RoleManagementError("This identity has retained allocations or history. Choose a new stable slug; review missing definitions separately.");
    const [role] = await tx.insert(platformRoles).values({ slug, name, description: String(input.description || "").trim() || null,
      isActive: input.isActive ?? true, createdBy: actor.id, updatedBy: actor.id }).returning();
    if (validation.modules.length) await tx.insert(platformRoleModules).values(validation.modules.map(moduleKey => ({ roleId: role.id, moduleKey })));
    const after = await roleState(tx, role.id);
    await tx.insert(activityLogs).values({ userId: actor.id, actorRole: "admin", action: "platform_role.created",
      entityType: "platform_role", entityId: role.id, details: { before: null, after } });
    return after;
  });
}
export async function updateManagedRole(actor: StaffActor, id: string, input: any) {
  return locked(actor, async tx => {
    const before = await roleState(tx, id);
    if (before.retired) throw new RoleManagementError("Retired roles retain history and cannot be restored");
    if (input.revision !== before.revision) throw new RoleManagementError("Role changed. Reload and review before saving");
    if (input.slug !== undefined && input.slug !== before.slug) throw new RoleManagementError("The internal role identity cannot be changed", 400);
    if (input.isActive !== undefined && typeof input.isActive !== "boolean") throw new RoleManagementError("Active status must be boolean", 400);
    if (before.slug === "super_admin" && input.isActive === false)
      throw new RoleManagementError("Super Admin must remain active for recovery", 400);
    const validation = validatePlatformRoleModules(input.modules ?? before.modules,
      { superAdmin: before.slug === "super_admin", existingRole: before });
    if (!validation.valid) throw new RoleManagementError(validation.message, 400);
    await assertSectionRegistry(tx, validation.modules);
    const name = input.name === undefined ? before.name : String(input.name).trim();
    if (!name || name.length > 160) throw new RoleManagementError("A valid role name is required", 400);
    await tx.update(platformRoles).set({ name,
      description: input.description === undefined ? before.description : String(input.description).trim() || null,
      isActive: input.isActive ?? before.isActive, updatedBy: actor.id, updatedAt: new Date() }).where(eq(platformRoles.id, id));
    await tx.delete(platformRoleModules).where(eq(platformRoleModules.roleId, id));
    if (validation.modules.length) await tx.insert(platformRoleModules).values(validation.modules.map(moduleKey => ({ roleId: id, moduleKey })));
    const after = await roleState(tx, id);
    await tx.insert(activityLogs).values({ userId: actor.id, actorRole: "admin", action: "platform_role.updated",
      entityType: "platform_role", entityId: id, details: { before, after } });
    return after;
  });
}
export async function retireManagedRole(actor: StaffActor, id: string, input: any) {
  return locked(actor, async tx => {
    const impact = await roleImpact(tx, id);
    const role = impact.role;
    if (role.slug === "super_admin") throw new RoleManagementError("Super Admin cannot be retired or deleted: recovery access is protected", 400);
    if (role.retired) throw new RoleManagementError("Role already retired");
    if (input.digest !== impact.digest || input.confirmSlug !== role.slug)
      throw new RoleManagementError("Confirm the exact role identity and a fresh impact preview");
    const assigned = impact.assignments.filter((r: any) => r.isActive);
    const pending = impact.invitations.filter((r: any) => ["draft", "pending"].includes(r.status));
    if ((assigned.length || pending.length || impact.selections.length) && input.resolveReferences !== true)
      throw new RoleManagementError("Reassign users and resolve invitations first, or explicitly revoke affected access");
    if (pending.some((r: any) => ["queued", "uncertain"].includes(r.deliveryStatus)))
      throw new RoleManagementError("Resolve queued or uncertain invitation delivery before retirement");
    await tx.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.role, role.slug), eq(userRoles.isActive, true)));
    for (const invitation of pending) await tx.update(platformInvitations).set({
      status: "revoked", tokenHash: null, version: invitation.version + 1, updatedAt: new Date(),
    }).where(eq(platformInvitations.id, invitation.id));
    await tx.update(platformRoles).set({ isActive: false, updatedBy: actor.id, updatedAt: new Date() }).where(eq(platformRoles.id, id));
    // Retain selected slug as a denial sentinel. Clearing it could automatically
    // select a different, more privileged assignment on the next request.
    await tx.insert(activityLogs).values({ userId: actor.id, actorRole: "admin", action: ROLE_RETIRED_ACTION,
      entityType: "platform_role", entityId: id, details: { impact, resolveReferences: input.resolveReferences === true } });
    return { success: true };
  });
}
export function platformRoleManagementRouter() {
  const router = Router();
  const actor = (req: any): StaffActor => ({ id: getCallerUserId(req) || "", activeRole: req.session?.activePlatformRole,
    impersonating: isAdminImpersonating(req) });
  router.use(async (req, res, next) => {
    try {
      if (!await canReviewStaff(actor(req))) return res.status(403).json({ message: "Select Super Admin to manage roles" });
      res.set("Cache-Control", "no-store"); next();
    } catch (error) { next(error); }
  });
  const handle = (fn: (req: any) => Promise<any>, status = 200) => async (req: any, res: any) => {
    try { res.status(status).json(await fn(req)); }
    catch (error: any) {
      res.status(error.status || (error.code === "23505" || error.cause?.code === "23505" ? 409 : 500))
        .json({ message: error.message || "Role management failed" });
    }
  };
  router.get("/", handle(async () => getAccountDatabase().transaction(async tx => {
    const definitions = await tx.select().from(platformRoles).orderBy(platformRoles.name);
    const roles = [];
    for (const definition of definitions) {
      const role = await roleState(tx, definition.id);
      if (!role.retired) roles.push({ ...role, assignedUsers: (await tx.select().from(userRoles)
        .where(and(eq(userRoles.role, role.slug), eq(userRoles.isActive, true)))).length });
    }
    return { roles, availableModules: PLATFORM_ADMIN_ALL_PERMISSIONS.filter(key =>
      !["module:role_management", "action:staff:manage"].includes(key)) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" })));
  router.get("/operations-review", handle(req => previewOperationsConsolidation(req.query.sourceId)));
  router.post("/operations-review", handle(async req => {
    try { return await applyOperationsConsolidation(actor(req), req.body); }
    catch (error: any) {
      if (/fresh dry run|review required/i.test(error.message)) throw new RoleManagementError(error.message);
      throw error;
    }
  }));
  router.get("/:id/impact", handle(req => getAccountDatabase().transaction(async tx => {
    return roleImpact(tx, req.params.id);
  }, { isolationLevel: "repeatable read", accessMode: "read only" })));
  router.post("/", handle(req => createManagedRole(actor(req), req.body), 201));
  router.patch("/:id", handle(req => updateManagedRole(actor(req), req.params.id, req.body)));
  router.delete("/:id", handle(req => retireManagedRole(actor(req), req.params.id, req.body)));
  return router;
}
