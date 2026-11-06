import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { Router } from "express";
import { getAccountDatabase } from "./db";
import { users, userRoles, adminPermissions, platformRoles, platformRoleModules, activityLogs } from "@shared/schema";
import { applicant, canReviewStaff, lockReviewer, type StaffActor } from "./staffAccess";
import { getCallerUserId, getPlatformAdminAccess, isAdminImpersonating, requireAuth } from "./authMiddleware";
import { isRetiredPlatformRole } from "./platformRoleRetirement";
import { validatePlatformRoleModules, PLATFORM_MANAGEMENT_PERMISSIONS, PLATFORM_MANAGEMENT_MODULES } from "@shared/platformAdmin";
import { isStaffEmail } from "@shared/staffAccess";

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fail = (message: string, status = 409): never => { throw Object.assign(new Error(message), { status }); };

/** Inspection only. Historical flags are evidence of discrepancies, never grant
 * sources. No missing policy or assignment is invented from a display name. */
export async function platformAuthorityReport(database: any) {
  const definitions = await database.select().from(platformRoles).orderBy(platformRoles.id);
  const modules = await database.select().from(platformRoleModules).orderBy(platformRoleModules.id);
  const assignments = await database.select().from(userRoles).orderBy(userRoles.id);
  const legacy = await database.select().from(adminPermissions).orderBy(adminPermissions.userId);
  const accounts = await database.select({ id: users.id, isActive: users.isActive,
    fullName: users.fullName, email: users.email }).from(users).orderBy(users.id);
  const definitionsWithPolicy: { id: string; slug: string; name: string; isActive: boolean; retired: boolean; permissions: string[] }[] = [];
  for (const role of definitions) definitionsWithPolicy.push({ id: role.id, slug: role.slug, name: role.name,
    isActive: role.isActive, retired: await isRetiredPlatformRole(database, role.id),
    permissions: modules.filter((m: any) => m.roleId === role.id).map((m: any) => m.moduleKey).sort() });
  const rows = accounts.map((account: any) => {
    const assigned = assignments.filter((a: any) => a.userId === account.id && a.isActive);
    const policies = assigned.filter((a: any) => !["client", "mover", "admin"].includes(a.role))
      .map((a: any) => ({ assignmentId: a.id, slug: a.role,
        definition: definitionsWithPolicy.find(d => d.slug === a.role) || null }));
    const flags = legacy.find((p: any) => p.userId === account.id);
    const flagged = flags ? Object.keys(PLATFORM_MANAGEMENT_PERMISSIONS).filter(key => flags[key] === true) : [];
    const conflicts = policies.flatMap((p: any) => Object.entries(PLATFORM_MANAGEMENT_PERMISSIONS)
      .filter(([key, permission]) => flags && Object.prototype.hasOwnProperty.call(flags, key) && !!flags[key] !==
        (p.definition?.permissions.includes("*") || p.definition?.permissions.includes(permission)))
      .map(([key, permission]) => ({ roleSlug: p.slug, historicalFlag: key,
        historicalValue: !!flags[key], roleGrant: permission, storedRoleValue:
          !!(p.definition?.permissions.includes("*") || p.definition?.permissions.includes(permission)) })));
    return { ...account, assignments: policies, legacyOnly: !policies.some((p: any) =>
      p.active && p.definition?.isActive && !p.definition?.retired) &&
      (assigned.some((a: any) => a.role === "admin") || !!flags),
      historicalRoot: flags?.isSuperAdmin === true, historicalTrueFlags: flagged, conflicts,
      proposedChange: "None. Select an exact account and retained role identity for a separately approved preview." };
  }).filter((row: any) => row.assignments.length || row.legacyOnly);
  const duplicateNames = definitionsWithPolicy.filter((role, index, all) =>
    all.some((other, otherIndex) => index !== otherIndex && other.name === role.name));
  const report = { accounts: rows, definitions: definitionsWithPolicy,
    captureReview: definitionsWithPolicy.filter(role => role.permissions.includes("module:quotes") &&
      !role.permissions.includes("*") && !role.permissions.includes("capability:quotes:assisted"))
      .map(role => ({ roleId: role.id, slug: role.slug, name: role.name, currentPolicy: role.permissions,
        impact: "Sales viewing remains; creating/continuing intake requires explicit Capture requests approval.",
        choices: { keepReadOnly: [], enableCapture: ["capability:quotes:assisted"] },
        proposedChange: "None. Owner must choose the exact intended role policy; do not infer from its name or historical flags." })),
    managementMapping: Object.entries(PLATFORM_MANAGEMENT_PERMISSIONS).map(([historicalKey, action]) =>
      ({ historicalKey, action, module: PLATFORM_MANAGEMENT_MODULES[action] || null,
        rule: action === "action:staff:manage" ? "Canonical Super Admin only; never a standalone grant"
          : "Explicit role module plus action; historical flags do not grant or veto either" })),
    duplicateNames: duplicateNames.map(({ id, slug, name }) => ({ id, slug, name })),
    missingDefinitions: rows.flatMap((row: any) => row.assignments.filter((a: any) => !a.definition)
      .map((a: any) => ({ userId: row.id, assignmentId: a.assignmentId, slug: a.slug }))),
    policy: "No flag-to-role inference, display-name merge, assignment reset, or automatic production application." };
  return { ...report, digest: digest(report) };
}

async function assignmentPreview(tx: any, targetUserId: string, roleId: string) {
  const [target] = await tx.select({ id: users.id, isActive: users.isActive }).from(users).where(eq(users.id, targetUserId));
  const [role] = await tx.select().from(platformRoles).where(eq(platformRoles.id, roleId));
  if (!target?.isActive || !role?.isActive || await isRetiredPlatformRole(tx, role.id))
    return fail("Active target and retained active role identity required");
  const modules = (await tx.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, roleId)))
    .map((m: any) => m.moduleKey).sort();
  const effectivePolicy = role.slug === "super_admin" && modules.includes("*") ? ["*"] : modules;
  if (!validatePlatformRoleModules(effectivePolicy, { superAdmin: role.slug === "super_admin",
    existingRole: { slug: role.slug, modules } }).valid) return fail("Role policy requires review");
  const before = await tx.select().from(userRoles).where(eq(userRoles.userId, targetUserId)).orderBy(userRoles.id);
  if (before.some((r: any) => r.role === role.slug && r.isActive === false))
    return fail("Revoked assignments cannot be restored by reconciliation");
  const plan = { target, role: { id: role.id, slug: role.slug, permissions: modules }, before,
    changes: before.some((r: any) => r.role === role.slug && r.isActive) ? [] :
      [{ operation: "add_active_assignment", userId: targetUserId, roleId, slug: role.slug }],
    preserves: ["all other assignments", "selected session roles", "historical flags", "invitations", "commercial evidence"] };
  return { ...plan, digest: digest(plan) };
}

export async function reconcileAuthorityAssignment(actor: StaffActor,
  input: { targetUserId: string; roleId: string; approvedDigest?: string }, apply = false) {
  if (!actor.id || actor.impersonating) return fail("Non-impersonating authenticated reviewer required", 403);
  const root = await canReviewStaff(actor);
  if (!root) return fail("Canonical Super Admin review required", 403);
  // Conversion is an explicit role allocation by a current authorized reviewer,
  // never a privilege a historical flag lets its holder approve for themselves.
  const target = await applicant(input.targetUserId);
  if (!isStaffEmail(target.email)) return fail("Verified corporate email required for staff allocation", 403);
  return getAccountDatabase().transaction(async tx => {
    await tx.execute(sql`lock table users, user_roles, admin_permissions, platform_roles,
      platform_role_modules, platform_invitations, sessions, activity_logs in share row exclusive mode`);
    await lockReviewer(tx, actor);
    const plan = await assignmentPreview(tx, input.targetUserId, input.roleId);
    if (!apply) return plan;
    if (!plan.changes.length && input.approvedDigest) {
      const previous = await tx.select().from(activityLogs).where(and(
        eq(activityLogs.action, "platform_role.authority_reconciled"), eq(activityLogs.entityId, input.targetUserId)));
      if (previous.some((event: any) => event.details?.approvedDigest === input.approvedDigest &&
          event.details?.plan?.role?.id === input.roleId)) return { ...plan, applied: true, alreadyApplied: true };
    }
    if (input.approvedDigest !== plan.digest) return fail("Review a fresh target-specific reconciliation preview");
    for (const change of plan.changes) await tx.insert(userRoles).values({
      userId: change.userId, role: change.slug, isActive: true, grantedBy: actor.id,
    });
    if (plan.changes.length) await tx.insert(activityLogs).values({
      userId: actor.id, actorRole: "super_admin",
      action: "platform_role.authority_reconciled", entityType: "user", entityId: input.targetUserId,
      details: { approvedDigest: input.approvedDigest, plan, mode: "reviewed_assignment" },
    });
    return { ...plan, applied: true };
  });
}

export function platformAuthorityReconciliationRouter() {
  const router = Router();
  router.use(requireAuth, (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  const actor = (req: any): StaffActor => ({ id: getCallerUserId(req) || "",
    activeRole: req.session?.activePlatformRole, impersonating: isAdminImpersonating(req) });
  router.get("/self", async (req, res) => {
    try {
      const who = actor(req);
      const root = who.impersonating ? null : await getPlatformAdminAccess(who.id, "super_admin");
      res.json({ eligible: false, availableRoot: root?.effectivePermissions.includes("*") === true,
        requiresCanonicalReview: true });
    } catch { res.status(503).json({ message: "Recovery eligibility could not be verified" }); }
  });
  router.get("/report", async (req, res) => {
    if (!await canReviewStaff(actor(req))) return res.sendStatus(403);
    res.json(await getAccountDatabase().transaction(tx => platformAuthorityReport(tx),
      { isolationLevel: "repeatable read", accessMode: "read only" }));
  });
  for (const operation of ["preview", "apply"]) router.post(`/${operation}`, async (req, res) => {
    try {
      const { targetUserId, roleId, approvedDigest } = req.body || {};
      if (typeof targetUserId !== "string" || typeof roleId !== "string" ||
          (operation === "apply" && typeof approvedDigest !== "string")) return res.sendStatus(400);
      res.json(await reconcileAuthorityAssignment(actor(req), { targetUserId, roleId, approvedDigest }, operation === "apply"));
    } catch (error: any) {
      res.status(error.status || 503).json({ message: error.status ? error.message : "Reconciliation could not be verified; no changes were approved." });
    }
  });
  return router;
}
