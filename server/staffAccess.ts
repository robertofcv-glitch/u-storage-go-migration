import { Router, type Request } from "express";
import { clerkClient } from "@clerk/express";
import { and, desc, eq, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, getAccountDatabase } from "./db";
import { users, userRoles, authIdentities, adminAccessRequests, adminPermissions, platformRoles, platformRoleModules, activityLogs } from "@shared/schema";
import { isStaffEmail, STAFF_RESERVED_EN, STAFF_RESERVED_ES } from "@shared/staffAccess";
import { validatePlatformRoleModules, PLATFORM_CAPABILITIES } from "@shared/platformAdmin";
import { hasStaffSignInCredential, type StaffSignInEvidence } from "./staffSignup";
import { getCallerUserId, getPlatformAdminAccess, isAdminImpersonating, requireAuth } from "./authMiddleware";
import { logEvent } from "./privateLogging";
import { isRetiredPlatformRole } from "./platformRoleRetirement";
import { resolvePlatformContext } from "./platformAccessPolicy";

export class StaffAccessError extends Error {
  constructor(public code: string, public status = 409) { super(code); }
}
export type StaffActor = { id: string; activeRole?: string; impersonating?: boolean };
type Actor = StaffActor;
const sameEmail = (a: string | null | undefined, b: string) => a?.trim().toLowerCase() === b;
const staffRoles = async (database: any, id: string) => database.select({ id: userRoles.id }).from(userRoles)
  .where(and(eq(userRoles.userId, id), eq(userRoles.isActive, true), notInArray(userRoles.role, ["client", "mover"])));

export async function applicant(userId: string, supplied?: StaffSignInEvidence) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  const [identity] = await db.select().from(authIdentities).where(eq(authIdentities.userId, userId));
  if (!user?.isActive || !identity) throw new StaffAccessError("VERIFIED_SIGNIN_REQUIRED", 401);
  const provider = supplied ?? await clerkClient.users.getUser(identity.subject);
  const primary = provider.emailAddresses.find(email => email.id === provider.primaryEmailAddressId);
  if (provider.id !== identity.subject || primary?.verification?.status !== "verified")
    throw new StaffAccessError("VERIFIED_SIGNIN_REQUIRED", 403);
  const email = primary.emailAddress.trim().toLowerCase();
  if (!sameEmail(user.email, email)) throw new StaffAccessError("ACCOUNT_LINK_REVIEW_REQUIRED");
  return { user, identity, email, credentialReady: hasStaffSignInCredential(provider) };
}
export async function canReviewStaff(actor: Actor, tx?: any) {
  if (!actor.id || actor.impersonating) return false;
  const { access } = await resolvePlatformContext(actor.id, actor.activeRole, tx);
  return access.activePlatformRole === "super_admin" && access.effectivePermissions.includes("*");
}
export async function assignableRoles(database: any = db, lock = false) {
  const query = database.select().from(platformRoles)
    .where(and(eq(platformRoles.isActive, true), notInArray(platformRoles.slug, ["super_admin", "legacy_admin", "admin", "client", "mover"])));
  const definitions = await (lock ? query.for("share") : query);
  const modules = await database.select().from(platformRoleModules);
  const current = [];
  for (const role of definitions) {
    if (!await isRetiredPlatformRole(database, role.id)) current.push(role);
  }
  return current.filter((role: any) => {
    const selected = modules.filter((item: any) => item.roleId === role.id).map((item: any) => item.moduleKey);
    return selected.length > 0 && validatePlatformRoleModules(selected, {
      existingRole: { slug: role.slug, modules: selected },
    }).valid;
  });
}
export async function staffAccessStatus(userId: string, evidence?: StaffSignInEvidence) {
  const current = await applicant(userId, evidence);
  const [application] = await db.select().from(adminAccessRequests)
    .where(or(eq(adminAccessRequests.userId, userId), sql`lower(${adminAccessRequests.email})=${current.email}`))
    .orderBy(desc(adminAccessRequests.createdAt), desc(adminAccessRequests.id)).limit(1);
  return { eligible: isStaffEmail(current.email), email: current.email, credentialReady: current.credentialReady,
    alreadyStaff: (await staffRoles(db, userId)).length > 0, application: application || null,
    reservedMessage: STAFF_RESERVED_ES };
}
export async function submitStaffApplication(userId: string, fields: {
  fullName: string; phone?: string; company?: string; justification?: string;
}, evidence?: StaffSignInEvidence) {
  const current = await applicant(userId, evidence);
  if (!isStaffEmail(current.email)) throw new StaffAccessError("STAFF_EMAIL_NOT_ALLOWED", 403);
  return getAccountDatabase().transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${current.email}))`);
    const [locked] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
    const [identity] = await tx.select().from(authIdentities).where(eq(authIdentities.userId, userId)).for("share");
    if (!locked?.isActive || !sameEmail(locked.email, current.email) || identity?.subject !== current.identity.subject)
      throw new StaffAccessError("ACCOUNT_LINK_REVIEW_REQUIRED");
    if ((await staffRoles(tx, userId)).length) throw new StaffAccessError("ALREADY_STAFF");
    const [pending] = await tx.select().from(adminAccessRequests).where(and(
      eq(adminAccessRequests.status, "pending"),
      or(eq(adminAccessRequests.userId, userId), sql`lower(${adminAccessRequests.email})=${current.email}`),
    ));
    if (pending) return pending;
    const [request] = await tx.insert(adminAccessRequests).values({
      ...fields, email: current.email, userId, status: "pending",
    }).returning();
    await tx.insert(activityLogs).values({ userId, actorRole: "client", action: "admin.access_requested",
      entityType: "admin_access_request", entityId: request.id, details: {} });
    return request;
  });
}

export async function lockReviewer(tx: any, actor: Actor) {
  await tx.execute(sql`lock table users, user_roles, admin_permissions, platform_roles,
    platform_role_modules, platform_invitations, sessions, activity_logs in row exclusive mode`);
  await tx.select({ id: users.id }).from(users).where(eq(users.id, actor.id)).for("share");
  await tx.select({ id: userRoles.id }).from(userRoles).where(eq(userRoles.userId, actor.id)).for("share");
  await tx.select({ id: adminPermissions.id }).from(adminPermissions).where(eq(adminPermissions.userId, actor.id)).for("share");
  await tx.select({ id: platformRoles.id }).from(platformRoles).for("share");
  await tx.select({ id: platformRoleModules.roleId }).from(platformRoleModules).for("share");
  if (!await canReviewStaff(actor, tx)) throw new StaffAccessError("SUPERADMIN_REQUIRED", 403);
}
export async function reviewStaffApplication(actor: Actor, requestId: string,
  decision: { roleSlug: string } | { reason: string }) {
  if (!await canReviewStaff(actor)) throw new StaffAccessError("SUPERADMIN_REQUIRED", 403);
  // Provider calls remain outside the transaction, and only approval needs one.
  let proof: Awaited<ReturnType<typeof applicant>> | undefined;
  if ("roleSlug" in decision) {
    const [request] = await db.select().from(adminAccessRequests).where(eq(adminAccessRequests.id, requestId));
    if (!request || request.status !== "pending") throw new StaffAccessError("REQUEST_NOT_PENDING");
    if (!isStaffEmail(request.email)) throw new StaffAccessError("STAFF_EMAIL_NOT_ALLOWED", 403);
    if (!request.userId) throw new StaffAccessError("ACCOUNT_LINK_REVIEW_REQUIRED");
    const [target] = await db.select().from(users).where(eq(users.id, request.userId));
    if (!target) throw new StaffAccessError("VERIFIED_SIGNIN_REQUIRED");
    proof = await applicant(target.id);
    if (!isStaffEmail(proof.email) || !sameEmail(request.email, proof.email)) throw new StaffAccessError("STAFF_EMAIL_NOT_ALLOWED", 403);
  }
  return getAccountDatabase().transaction(async tx => {
    await lockReviewer(tx, actor);
    if (proof) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${proof.email}))`);
    const [request] = await tx.select().from(adminAccessRequests).where(eq(adminAccessRequests.id, requestId)).for("update");
    if (!request || request.status !== "pending") throw new StaffAccessError("REQUEST_NOT_PENDING");
    let targetId = request.userId;
    if ("roleSlug" in decision) {
      if (!proof || !isStaffEmail(request.email) || !sameEmail(request.email, proof.email) ||
          (request.userId && request.userId !== proof.user.id)) throw new StaffAccessError("ACCOUNT_LINK_REVIEW_REQUIRED");
      const [target] = await tx.select().from(users).where(eq(users.id, proof.user.id)).for("update");
      const [identity] = await tx.select().from(authIdentities).where(eq(authIdentities.userId, proof.user.id)).for("share");
      if (!target?.isActive || !sameEmail(target.email, proof.email) || identity?.subject !== proof.identity.subject)
        throw new StaffAccessError("ACCOUNT_LINK_REVIEW_REQUIRED");
      if ((await staffRoles(tx, target.id)).length) throw new StaffAccessError("ALREADY_STAFF");
      const [existingPolicy] = await tx.select().from(adminPermissions).where(eq(adminPermissions.userId, target.id));
      if (existingPolicy) throw new StaffAccessError("EXISTING_STAFF_REVIEW_REQUIRED");
      const selected = (await assignableRoles(tx)).find((role: any) => role.slug === decision.roleSlug);
      if (!selected) throw new StaffAccessError("ROLE_NOT_ASSIGNABLE", 400);
      const restricted = { canManageUsers: false, canManageMovers: false, canManageQuotes: false,
        canManageSettings: false, canAccessDatabase: false, canManageAdmins: false, isSuperAdmin: false };
      await tx.insert(adminPermissions).values({ userId: target.id, ...restricted, updatedBy: actor.id })
        .onConflictDoUpdate({ target: adminPermissions.userId, set: { ...restricted, updatedBy: actor.id, updatedAt: new Date() } });
      for (const role of ["client", "admin", selected.slug]) {
        const [existing] = await tx.select().from(userRoles).where(and(eq(userRoles.userId, target.id), eq(userRoles.role, role)));
        if (existing) await tx.update(userRoles).set({ isActive: true, grantedBy: actor.id, grantedAt: new Date() }).where(eq(userRoles.id, existing.id));
        else await tx.insert(userRoles).values({ userId: target.id, role, isActive: true, grantedBy: actor.id });
      }
      targetId = target.id;
    }
    const approved = "roleSlug" in decision;
    const [result] = await tx.update(adminAccessRequests).set({
      status: approved ? "approved" : "denied", reviewedBy: actor.id, reviewedAt: new Date(),
      reviewNotes: approved ? `Workspace role: ${decision.roleSlug}` : decision.reason,
      userId: targetId, updatedAt: new Date(),
    }).where(eq(adminAccessRequests.id, requestId)).returning();
    await tx.insert(activityLogs).values({ userId: actor.id, actorRole: "admin",
      action: approved ? "admin.access_approved" : "admin.access_denied", entityType: "admin_access_request",
      entityId: requestId, details: approved ? { roleSlug: decision.roleSlug } : {} });
    return result;
  });
}

const submission = z.object({
  fullName: z.string().trim().min(2).max(120), phone: z.string().trim().max(40).optional(),
  company: z.string().trim().max(120).optional(), justification: z.string().trim().max(1000).optional(),
}).strict();
export function registerStaffAccessRouter() {
  const router = Router();
  router.use(["/staff-access", "/admin/access-requests"], requireAuth);
  const actor = (req: Request): Actor => ({ id: getCallerUserId(req) || "",
    activeRole: (req as any).session?.activePlatformRole, impersonating: isAdminImpersonating(req) });
  const fail = (req: Request, res: any, error: unknown) => {
    logEvent("staff.access_failed", { error }, "warn");
    const code = error instanceof StaffAccessError ? error.code : "STAFF_ACCESS_UNAVAILABLE";
    res.status(error instanceof StaffAccessError ? error.status : 503).json({
      code, message: code === "STAFF_EMAIL_NOT_ALLOWED"
        ? req.get("accept-language")?.startsWith("en") ? STAFF_RESERVED_EN : STAFF_RESERVED_ES
        : "The staff access request could not be completed. Refresh and review its current status.",
    });
  };
  router.use(["/staff-access", "/admin/access-requests"], (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  router.get("/staff-access/status", async (req, res) => {
    try { res.json(await staffAccessStatus(getCallerUserId(req)!, (req as any).clerkStaffSignInEvidence)); }
    catch (error) { fail(req, res, error); }
  });
  router.get("/staff-access/reviewer", async (req, res) => {
    try {
      const allowed = await canReviewStaff(actor(req));
      res.json({ canReview: allowed, roles: allowed ? (await assignableRoles()).map((role: any) => ({ slug: role.slug, name: role.name })) : [] });
    } catch (error) { fail(req, res, error); }
  });
  router.post("/admin/access-requests", async (req, res) => {
    try {
      const fields = submission.safeParse(req.body);
      if (!fields.success) return res.status(400).json({ code: "INVALID_STAFF_APPLICATION" });
      if (isAdminImpersonating(req)) throw new StaffAccessError("IMPERSONATION_NOT_ALLOWED", 403);
      const application = await submitStaffApplication(getCallerUserId(req)!, fields.data, (req as any).clerkStaffSignInEvidence);
      res.status(201).json({ application });
    } catch (error) { fail(req, res, error); }
  });
  router.get("/admin/access-requests", async (req, res) => {
    try {
      if (!await canReviewStaff(actor(req))) throw new StaffAccessError("SUPERADMIN_REQUIRED", 403);
      const requests = await db.select().from(adminAccessRequests).orderBy(desc(adminAccessRequests.createdAt));
      res.json({ requests: req.query.status ? requests.filter(row => row.status === req.query.status) : requests });
    } catch (error) { fail(req, res, error); }
  });
  for (const action of ["approve", "deny"] as const) router.post(`/admin/access-requests/:id/${action}`, async (req, res) => {
    try {
      const data = (action === "approve"
        ? z.object({ roleSlug: z.string().min(1).max(80) }).strict()
        : z.object({ reason: z.string().trim().min(3).max(1000) }).strict()).safeParse(req.body);
      if (!data.success) return res.status(400).json({ code: "INVALID_STAFF_REVIEW" });
      const application = await reviewStaffApplication(actor(req), String(req.params.id), data.data);
      res.json({ application });
    } catch (error) { fail(req, res, error); }
  });
  return router;
}
