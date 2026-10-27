import { Router, type Request } from "express";
import { and, eq, ilike, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getAccountDatabase } from "./db";
import { activityLogs, adminAccessRequests, adminPermissions, authIdentities, platformInvitations, platformRoles, platformRoleModules, userRoles, users } from "@shared/schema";
import { isStaffEmail } from "@shared/staffAccess";
import { validatePlatformRoleModules, PLATFORM_CAPABILITIES } from "@shared/platformAdmin";
import { applicant, assignableRoles, canReviewStaff, lockReviewer, StaffAccessError, type StaffActor } from "./staffAccess";
import { getCallerUserId, isAdminImpersonating, requireAuth } from "./authMiddleware";
import { logEvent } from "./privateLogging";
import { isRetiredPlatformRole } from "./platformRoleRetirement";

const fail = (code: string, status = 409): never => { throw new StaffAccessError(code, status); };
const normalized = (value: string | null) => value?.trim().toLowerCase();
const accountDto = (row: typeof users.$inferSelect) => ({ id: row.id, fullName: row.fullName, email: row.email });

async function assertNotDeleted(database: any, id: string, subject: string) {
  // Match the retained-subject guard used by normal Clerk provisioning.
  const ledger = await database.execute(sql`SELECT to_regclass('public.admin_deletion_operations') IS NOT NULL AS ready`);
  if (!ledger.rows[0]?.ready) return;
  const deleted = await database.execute(sql`SELECT 1 FROM admin_deletion_operations
    WHERE kind='users' AND (target_id=${id} OR details->'subjects' ? ${subject}) LIMIT 1`);
  if (deleted.rows.length) fail("ACCOUNT_INACTIVE");
}

async function accessState(database: any, user: typeof users.$inferSelect) {
  const roles = await database.select().from(userRoles).where(and(eq(userRoles.userId, user.id), eq(userRoles.isActive, true)));
  const [policy] = await database.select().from(adminPermissions).where(eq(adminPermissions.userId, user.id));
  const assignedRoles = roles.filter((r: any) => !["admin", "client", "mover"].includes(r.role)).map((r: any) => r.role);
  let staff = assignedRoles.length > 0;
  for (const slug of assignedRoles) {
    const [definition] = await database.select().from(platformRoles).where(and(eq(platformRoles.slug, slug), eq(platformRoles.isActive, true)));
    if (!definition || await isRetiredPlatformRole(database, definition.id)) { staff = false; break; }
    const modules = (await database.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, definition.id)))
      .map((row: any) => row.moduleKey);
    const validation = validatePlatformRoleModules(slug === "ventas" ? modules.filter((key: string) => key !== PLATFORM_CAPABILITIES.ASSISTED_QUOTES) : modules,
      { superAdmin: slug === "super_admin", existingRole: { slug, modules } });
    if (!modules.length || !validation.valid) { staff = false; break; }
  }
  if (policy?.isSuperAdmin && roles.some((r: any) => r.role === "admin")) staff = true;
  return { state: staff ? "staff" : assignedRoles.length || policy || user.userType === "admin" || roles.some((r: any) => r.role === "admin") ? "legacy" : "nonstaff",
    assignedRoles };
}

/** The search is minimal and bounded; provider verification happens only for a selected account. */
export async function searchInternalAccounts(who: StaffActor, query: string) {
  if (!await canReviewStaff(who)) return fail("SUPERADMIN_REQUIRED", 403);
  const text = query.trim();
  if (text.length < 2 || text.length > 120) return fail("INVALID_ACCOUNT_SEARCH", 400);
  const pattern = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await getAccountDatabase().select({ id: users.id, fullName: users.fullName, email: users.email })
    .from(users).innerJoin(authIdentities, eq(authIdentities.userId, users.id))
    .where(and(eq(users.isActive, true), or(ilike(users.fullName, pattern), ilike(users.email, pattern))))
    .orderBy(users.id).limit(12);
  return { accounts: rows };
}

async function verifiedTarget(id: string) {
  const proof = await applicant(id);
  if (!isStaffEmail(proof.email)) return fail("STAFF_EMAIL_NOT_ALLOWED", 403);
  // Exact identity linkage, never a prospect contact or an email-only lookup.
  const identities = await getAccountDatabase().select().from(authIdentities).where(eq(authIdentities.userId, id));
  if (identities.length !== 1 || identities[0].subject !== proof.identity.subject ||
      normalized(identities[0].initialVerifiedEmail) !== proof.email) return fail("ACCOUNT_LINK_REVIEW_REQUIRED");
  await assertNotDeleted(getAccountDatabase(), id, proof.identity.subject);
  const other = await getAccountDatabase().select({ id: users.id }).from(users)
    .where(and(sql`lower(trim(${users.email}))=${proof.email}`, ne(users.id, id))).limit(1);
  if (other.length) return fail("ACCOUNT_LINK_REVIEW_REQUIRED");
  return proof;
}

export async function internalAccountEligibility(who: StaffActor, id: string) {
  if (!await canReviewStaff(who)) return fail("SUPERADMIN_REQUIRED", 403);
  const database = getAccountDatabase();
  const [user] = await database.select().from(users).where(eq(users.id, id));
  if (!user) return fail("ACCOUNT_NOT_FOUND", 404);
  const state = await accessState(database, user);
  let reason: string | null = null;
  try {
    if (user.isActive !== true) fail("ACCOUNT_INACTIVE");
    await verifiedTarget(id);
    if (state.state !== "nonstaff") reason = "EXISTING_STAFF_REVIEW_REQUIRED";
  } catch (error) {
    if (!(error instanceof StaffAccessError)) throw error;
    reason = error.code;
  }
  return { account: accountDto(user), ...state, eligible: reason === null, reason,
    roles: (await assignableRoles(database)).map((r: any) => ({ slug: r.slug, name: r.name })) };
}

export async function grantInternalAccess(who: StaffActor, input: { targetUserId: string; roleSlug: string; expectedEmail: string }) {
  if (!await canReviewStaff(who)) return fail("SUPERADMIN_REQUIRED", 403);
  const proof = await verifiedTarget(input.targetUserId);
  if (proof.email !== input.expectedEmail) return fail("ACCOUNT_LINK_REVIEW_REQUIRED");
  return getAccountDatabase().transaction(async tx => {
    await lockReviewer(tx, who);
    // Shared with invitation creation and staff submission: no new pending approval
    // may appear between supersession and commit.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${proof.email}))`);
    const invitations = await tx.select().from(platformInvitations).where(and(
      sql`lower(${platformInvitations.email})=${proof.email}`,
      sql`${platformInvitations.status} in ('draft','pending')`)).for("update");
    if (invitations.some(row => ["queued", "uncertain"].includes(row.deliveryStatus))) return fail("DELIVERY_REVIEW_REQUIRED");
    const applications = await tx.select().from(adminAccessRequests).where(and(
      eq(adminAccessRequests.status, "pending"),
      or(eq(adminAccessRequests.userId, input.targetUserId), sql`lower(${adminAccessRequests.email})=${proof.email}`))).for("update");
    if (applications.some(row => row.userId && row.userId !== input.targetUserId)) return fail("ACCOUNT_LINK_REVIEW_REQUIRED");
    const [target] = await tx.select().from(users).where(eq(users.id, input.targetUserId)).for("update");
    const identities = await tx.select().from(authIdentities).where(eq(authIdentities.userId, input.targetUserId)).for("share");
    if (!target || target.isActive !== true) return fail("ACCOUNT_INACTIVE");
    if (normalized(target.email) !== proof.email || identities.length !== 1 ||
        identities[0].subject !== proof.identity.subject || normalized(identities[0].initialVerifiedEmail) !== proof.email)
      return fail("ACCOUNT_LINK_REVIEW_REQUIRED");
    await assertNotDeleted(tx, target.id, proof.identity.subject);
    const linkedAccounts = await tx.select({ id: users.id }).from(users)
      .where(sql`lower(trim(${users.email}))=${proof.email}`).for("share");
    if (linkedAccounts.length !== 1 || linkedAccounts[0].id !== target.id) return fail("ACCOUNT_LINK_REVIEW_REQUIRED");
    const before = await accessState(tx, target);
    if (before.state !== "nonstaff") return fail("EXISTING_STAFF_REVIEW_REQUIRED");
    const previousProfiles = (await tx.select().from(userRoles).where(and(eq(userRoles.userId, target.id), eq(userRoles.isActive, true))))
      .map(row => row.role);
    const selected = (await assignableRoles(tx)).find((role: any) => role.slug === input.roleSlug);
    if (!selected) return fail("ROLE_NOT_ASSIGNABLE", 400);
    const restricted = { canManageUsers: false, canManageMovers: false, canManageQuotes: false,
      canManageSettings: false, canAccessDatabase: false, canManageAdmins: false, isSuperAdmin: false };
    await tx.insert(adminPermissions).values({ userId: target.id, ...restricted, updatedBy: who.id });
    for (const role of ["client", "admin", selected.slug]) {
      const existing = await tx.select().from(userRoles).where(and(eq(userRoles.userId, target.id), eq(userRoles.role, role)));
      if (existing.length) await tx.update(userRoles).set({ isActive: true, grantedBy: who.id, grantedAt: new Date() })
        .where(and(eq(userRoles.userId, target.id), eq(userRoles.role, role)));
      else await tx.insert(userRoles).values({ userId: target.id, role, grantedBy: who.id });
    }
    await tx.update(users).set({ userType: "admin", updatedAt: new Date() }).where(eq(users.id, target.id));
    for (const row of invitations) {
      await tx.update(platformInvitations).set({ status: "revoked", tokenHash: null, version: row.version + 1, updatedAt: new Date() })
        .where(eq(platformInvitations.id, row.id));
      await tx.insert(activityLogs).values({ userId: who.id, actorRole: "admin", action: "admin.invitation.superseded_by_direct_grant",
        entityType: "platform_invitation", entityId: row.id, details: { targetUserId: target.id, roleSlug: selected.slug } });
    }
    for (const row of applications) {
      await tx.update(adminAccessRequests).set({ status: "superseded", reviewedBy: who.id, reviewedAt: new Date(),
        reviewNotes: `Superseded by direct administrative grant; workspace role: ${selected.slug}`, updatedAt: new Date() })
        .where(eq(adminAccessRequests.id, row.id));
    }
    await tx.insert(activityLogs).values({ userId: who.id, actorRole: "admin", action: "admin.access_directly_granted",
      entityType: "user", entityId: target.id, details: { targetUserId: target.id,
        before: { ...before, profiles: previousProfiles, userType: target.userType, compatibilityPermissions: null },
        after: { platformRoles: [selected.slug], roleDefinitionId: selected.id,
          permissions: (await tx.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, selected.id))).map(row => row.moduleKey).sort(),
          profiles: [...new Set([...previousProfiles, "admin", "client", selected.slug])], userType: "admin", compatibilityPermissions: restricted },
        supersededInvitations: invitations.map(row => row.id), supersededApplications: applications.map(row => row.id) } });
    return { granted: true, roleSlug: selected.slug };
  });
}

export function registerInternalAccessRouter() {
  const router = Router();
  router.use("/admin/internal-access", requireAuth, (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  const actor = (req: Request): StaffActor => ({ id: getCallerUserId(req) || "",
    activeRole: (req as any).session?.activePlatformRole, impersonating: isAdminImpersonating(req) });
  const errorResponse = (res: any, error: unknown) => {
    logEvent("staff.access_failed", { error }, "warn");
    res.status(error instanceof StaffAccessError ? error.status : 503).json({
      code: error instanceof StaffAccessError ? error.code : "INTERNAL_ACCESS_UNAVAILABLE",
      message: "Access was not changed. Refresh eligibility and review the account before retrying.",
    });
  };
  router.get("/admin/internal-access/accounts", async (req, res) => {
    try { res.json(await searchInternalAccounts(actor(req), typeof req.query.q === "string" ? req.query.q : "")); }
    catch (error) { errorResponse(res, error); }
  });
  router.get("/admin/internal-access/accounts/:id", async (req, res) => {
    try { res.json(await internalAccountEligibility(actor(req), String(req.params.id))); }
    catch (error) { errorResponse(res, error); }
  });
  router.post("/admin/internal-access/grants", async (req, res) => {
    try {
      const input = z.object({ targetUserId: z.string().min(1).max(100), roleSlug: z.string().min(1).max(80),
        expectedEmail: z.string().email().max(254) }).strict().safeParse(req.body);
      if (!input.success) return res.status(400).json({ code: "INVALID_DIRECT_GRANT" });
      res.json(await grantInternalAccess(actor(req), input.data));
    } catch (error) { errorResponse(res, error); }
  });
  return router;
}
