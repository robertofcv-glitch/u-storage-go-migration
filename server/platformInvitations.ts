import { createHash, randomBytes, randomUUID } from "node:crypto";
import { platformInvitationPolicyFingerprint } from "./platformInvitationPolicy";
import { Router, type Request } from "express";
import { and, desc, eq, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getAccountDatabase } from "./db";
import { platformInvitations, users, userRoles, authIdentities, adminPermissions, adminAccessRequests,
  activityLogs, platformRoleModules, companyMemberships, companies } from "@shared/schema";
import { isStaffEmail } from "@shared/staffAccess";
import { applicant, assignableRoles, canReviewStaff, lockReviewer, StaffAccessError, type StaffActor } from "./staffAccess";
import { getCallerUserId, isAdminImpersonating, requireAuth } from "./authMiddleware";
import { sendAutomatedSupportEmail } from "./services/supportInboxSend";
import { DefinitiveRejection } from "./services/durableDelivery";
import { mailboxStatus } from "./services/supportMailboxControl";
import { withPlatformInvitationPersistence } from "./services/platformInvitationPersistence";
import type { GmailProvider } from "./services/supportGmailProvider";
import { logEvent, safeErrorMetadata } from "./privateLogging";
import { invitationOnlyEnabled, invitationOnlyReadiness, sendInvitationOnlyEmail } from "./services/platformInvitationEmail";
import { PLATFORM_INVITATION_COMMUNICATION_VERSION, platformInvitationMessage } from "./services/platformInvitationMessage";
import { measureInvitationPhase } from "./services/platformInvitationTiming";

type Invitation = typeof platformInvitations.$inferSelect;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const fields = z.object({ fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
  roleSlug: z.string().min(1).max(80) });
const versionInput = z.object({ version: z.number().int().positive() }).strict();
const actor = (req: Request): StaffActor => ({ id: getCallerUserId(req) || "",
  activeRole: (req as any).session?.activePlatformRole, impersonating: isAdminImpersonating(req) });
const fail = (code: string, status = 409): never => { throw new StaffAccessError(code, status); };
function dto(row: Invitation) {
  const { tokenHash: _secret, roleFingerprint: _policy, ...safe } = row;
  return { ...safe, roleName: row.roleSlug };
}
async function policy(tx: any, slug: string) {
  const role = (await assignableRoles(tx, true)).find((r: any) => r.slug === slug);
  if (!role) return fail("ROLE_NOT_ASSIGNABLE", 400);
  const modules = await tx.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, role.id));
  return { role, fingerprint: platformInvitationPolicyFingerprint(role, modules) };
}
/** Old fingerprints remain audit evidence, not frozen grants. Stable slugs are
 * immutable and retired definitions are retained. Refuse a newer replacement
 * definition even for a pre-change invitation lacking explicit ID evidence. */
async function invitationPolicy(tx: any, row: Invitation) {
  const selected = await policy(tx, row.roleSlug);
  const evidence = await tx.select({ details: activityLogs.details }).from(activityLogs).where(and(
    eq(activityLogs.entityId, row.id), eq(activityLogs.entityType, "platform_invitation"),
    sql`${activityLogs.details} ? 'roleDefinitionId'`)).orderBy(desc(activityLogs.createdAt));
  const boundId = (evidence[0]?.details as any)?.roleDefinitionId;
  if (boundId ? boundId !== selected.role.id : selected.role.createdAt > row.createdAt)
    return fail("ROLE_IDENTITY_REVIEW_REQUIRED");
  return selected;
}
async function audit(tx: any, actorId: string, id: string, action: string, details: object = {}) {
  await tx.insert(activityLogs).values({ userId: actorId, actorRole: "admin", action: `admin.invitation.${action}`,
    entityType: "platform_invitation", entityId: id, details });
}
async function editable(tx: any, id: string, version: number) {
  const [row] = await tx.select().from(platformInvitations).where(eq(platformInvitations.id, id)).for("update");
  if (!row) return fail("INVITATION_NOT_FOUND", 404);
  if (row.version !== version) return fail("INVITATION_CHANGED");
  if (!["draft", "pending"].includes(row.status)) return fail("INVITATION_CLOSED");
  return row as Invitation;
}
export async function savePlatformInvitation(who: StaffActor, input: z.infer<typeof fields>, edit?: { id: string; version: number }) {
  if (!isStaffEmail(input.email)) return fail("STAFF_EMAIL_NOT_ALLOWED", 400);
  return getAccountDatabase().transaction(async tx => {
    await lockReviewer(tx, who);
    // Serialize same-email drafts and unique-index conflicts without creating accounts.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.email}))`);
    const selected = await policy(tx, input.roleSlug);
    const prior = edit ? await editable(tx, edit.id, edit.version) : null;
    if (prior && ["queued", "uncertain"].includes(prior.deliveryStatus)) return fail("DELIVERY_REVIEW_REQUIRED");
    const [duplicate] = await tx.select().from(platformInvitations).where(and(
      eq(platformInvitations.email, input.email), sql`${platformInvitations.status} in ('draft','pending')`));
    if (duplicate && duplicate.id !== prior?.id) return fail("PENDING_INVITATION_EXISTS");
    const values = { ...input, roleFingerprint: selected.fingerprint, issuerId: who.id,
      status: "draft", deliveryStatus: "not_sent", tokenHash: null, expiresAt: null, updatedAt: new Date() };
    const [row] = prior ? await tx.update(platformInvitations).set({ ...values, version: prior.version + 1 })
      .where(eq(platformInvitations.id, prior.id)).returning() : await tx.insert(platformInvitations).values(values).returning();
    await audit(tx, who.id, row.id, prior ? "edited" : "saved", {
      roleSlug: input.roleSlug, roleDefinitionId: selected.role.id, version: row.version });
    return dto(row);
  });
}
// Configured origin only: never trust Host, forwarded headers or client input.
export function invitationOrigin() {
  const raw = process.env.APP_URL;
  if (!raw) return fail("TRUSTED_APPLICATION_ORIGIN_REQUIRED", 423);
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    return fail("TRUSTED_APPLICATION_ORIGIN_REQUIRED", 423);
  return url.origin;
}
export const invitationDelivery = {
  ready: async () => invitationOnlyEnabled()
    ? (await invitationOnlyReadiness()).ready
    : (await mailboxStatus()).sendReady,
  send: async (row: Invitation, token: string, provider?: GmailProvider) => {
    if (invitationOnlyEnabled()) return sendInvitationOnlyEmail(row.id, row.version, token, provider);
    const link = `${invitationOrigin()}/admin-invitation#${row.id}.${token}`;
    const message = platformInvitationMessage(row, link);
    return withPlatformInvitationPersistence(row.id, row.version, () => sendAutomatedSupportEmail(row.email, message.subject,
      message.html, undefined, `platform-invitation:${row.id}:${row.version}`,
      { policy: "transactional", templateKey: "platform-admin-invitation", plainText: message.text }, provider));
  },
};
export async function sendPlatformInvitation(who: StaffActor, id: string, version: number, resend = false) {
  if (!await measureInvitationPhase("invitation-authorization", () => canReviewStaff(who))) return fail("SUPERADMIN_REQUIRED", 403);
  // Preflight cannot authorize dispatch; the existing durable transport rechecks safeguards.
  let ready = false;
  try {
    ready = await measureInvitationPhase("invitation-readiness", async () => {
      invitationOrigin();
      return invitationDelivery.ready();
    });
  } catch { /* Explicit blocked status below. */ }
  const token = randomBytes(32).toString("base64url");
  const row = await measureInvitationPhase("invitation-intent", () => getAccountDatabase().transaction(async tx => {
    await lockReviewer(tx, who);
    const current = await editable(tx, id, version);
    if (["queued", "uncertain"].includes(current.deliveryStatus)) return fail("DELIVERY_REVIEW_REQUIRED");
    if (!resend && current.status !== "draft" && current.deliveryStatus !== "blocked") return fail("EXPLICIT_RESEND_REQUIRED");
    if (resend && current.status !== "pending") return fail("INVITATION_NOT_SENT");
    const selected = await invitationPolicy(tx, current);
    const [updated] = await tx.update(platformInvitations).set({
      issuerId: who.id, status: ready ? "pending" : current.status, deliveryStatus: ready ? "queued" : "blocked",
      version: current.version + 1, tokenHash: ready ? hash(token) : current.tokenHash,
      expiresAt: ready ? new Date(Date.now() + 7 * 86400_000) : current.expiresAt, updatedAt: new Date(),
    }).where(eq(platformInvitations.id, id)).returning();
    await audit(tx, who.id, id, ready ? resend ? "resent_intent" : "send_intent" : "send_blocked",
      { version: updated.version, roleDefinitionId: selected.role.id,
        currentPolicyFingerprint: selected.fingerprint,
        communicationVersion: PLATFORM_INVITATION_COMMUNICATION_VERSION, language: "es" });
    return updated;
  }));
  if (!ready) return dto(row);
  let deliveryStatus = "provider_accepted";
  try { await measureInvitationPhase("invitation-delivery", () => invitationDelivery.send(row, token)); }
  catch (error: any) {
    deliveryStatus = error instanceof DefinitiveRejection ? "failed" :
      error?.status === 423 ? "blocked" : "uncertain";
  }
  // A crash before this write deliberately leaves queued: no automatic resend.
  return measureInvitationPhase("invitation-outcome", () => getAccountDatabase().transaction(async tx => {
    const [updated] = await tx.update(platformInvitations).set({ deliveryStatus, updatedAt: new Date() })
      .where(and(eq(platformInvitations.id, id), eq(platformInvitations.version, row.version))).returning();
    if (updated) await audit(tx, who.id, id, "send_outcome", { deliveryStatus, version: row.version });
    return dto(updated || row);
  }));
}
export async function revokePlatformInvitation(who: StaffActor, id: string, version: number) {
  return getAccountDatabase().transaction(async tx => {
    await lockReviewer(tx, who);
    const row = await editable(tx, id, version);
    const [updated] = await tx.update(platformInvitations).set({
      status: "revoked", tokenHash: null, version: row.version + 1, updatedAt: new Date(),
    }).where(eq(platformInvitations.id, id)).returning();
    await audit(tx, who.id, id, "revoked");
    return dto(updated);
  });
}
export type InvitationContext = { id: string; tokenHash: string };
export function parseInvitationToken(token: string): InvitationContext {
  if (!/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/.test(token)) return fail("INVALID_INVITATION", 400);
  const [id, secret] = token.split(".");
  return { id, tokenHash: hash(secret) };
}
async function contextRow(context?: InvitationContext) {
  if (!context) return fail("INVITATION_CONTEXT_REQUIRED", 404);
  const [row] = await getAccountDatabase().select().from(platformInvitations).where(eq(platformInvitations.id, context.id));
  if (!row || !row.tokenHash || row.tokenHash !== context.tokenHash) return fail("INVITATION_REPLACED_OR_REVOKED", 404);
  return row;
}
function pending(row: Invitation) {
  if (row.status === "accepted") return fail("INVITATION_ALREADY_ACCEPTED");
  if (row.status !== "pending") return fail("INVITATION_INACTIVE");
  if (!row.expiresAt || row.expiresAt.getTime() <= Date.now()) return fail("INVITATION_EXPIRED");
}
export async function acceptPlatformInvitation(who: StaffActor, context?: InvitationContext) {
  if (!who.id || who.impersonating) return fail("IMPERSONATION_NOT_ALLOWED", 403);
  const initial = await contextRow(context);
  // Consumed link visits never run grant logic, including after later revocation.
  pending(initial);
  const proof = await applicant(who.id);
  if (!isStaffEmail(proof.email) || initial.email !== proof.email) return fail("INVITATION_EMAIL_MISMATCH", 403);
  return getAccountDatabase().transaction(async tx => {
    if (!initial.issuerId) return fail("ISSUER_REVIEW_REQUIRED");
    await lockReviewer(tx, { id: initial.issuerId, activeRole: "super_admin" });
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${proof.email}))`);
    const [row] = await tx.select().from(platformInvitations).where(eq(platformInvitations.id, initial.id)).for("update");
    if (!row || row.tokenHash !== context?.tokenHash || row.version !== initial.version) return fail("INVITATION_CHANGED");
    pending(row);
    const selected = await invitationPolicy(tx, row);
    const [target] = await tx.select().from(users).where(eq(users.id, who.id)).for("update");
    const identities = await tx.select().from(authIdentities).where(eq(authIdentities.userId, who.id)).for("share");
    if (!target?.isActive || target.email?.toLowerCase() !== row.email || identities.length !== 1 ||
        identities[0].subject !== proof.identity.subject || row.email !== proof.email) return fail("ACCOUNT_LINK_REVIEW_REQUIRED");
    const staff = await tx.select().from(userRoles).where(and(eq(userRoles.userId, who.id),
      eq(userRoles.isActive, true), notInArray(userRoles.role, ["client"])));
    const [permissions] = await tx.select().from(adminPermissions).where(eq(adminPermissions.userId, who.id));
    const partner = await tx.select({ id: companyMemberships.id }).from(companyMemberships)
      .innerJoin(companies, eq(companies.id, companyMemberships.companyId))
      .where(and(eq(companyMemberships.userId, who.id), eq(companyMemberships.status, "active"),
        sql`${companies.classification} in ('partner','both')`)).for("share");
    if (staff.length || permissions || partner.length || target.userType === "admin") return fail("EXISTING_STAFF_REVIEW_REQUIRED");
    const restricted = { canManageUsers: false, canManageMovers: false, canManageQuotes: false,
      canManageSettings: false, canAccessDatabase: false, canManageAdmins: false, isSuperAdmin: false };
    await tx.insert(adminPermissions).values({ userId: who.id, ...restricted, updatedBy: row.issuerId });
    for (const role of ["client", "admin", selected.role.slug]) {
      const [prior] = await tx.select().from(userRoles).where(and(eq(userRoles.userId, who.id), eq(userRoles.role, role)));
      if (prior) await tx.update(userRoles).set({ isActive: true, grantedBy: row.issuerId, grantedAt: new Date() }).where(eq(userRoles.id, prior.id));
      else await tx.insert(userRoles).values({ userId: who.id, role, isActive: true, grantedBy: row.issuerId });
    }
    await tx.update(users).set({ userType: "admin", updatedAt: new Date() }).where(eq(users.id, who.id));
    // The inviter already collected the recipient's display name. Clerk owns
    // registration fields; do not require a second application name screen when
    // the tenant does not collect names. Descriptive only, never identity proof.
    if (!target.fullName?.trim()) await tx.update(users).set({ fullName: row.fullName })
      .where(eq(users.id, who.id));
    // Reconcile only the bound identity's pending application, never email-link another account.
    await tx.update(adminAccessRequests).set({ status: "approved", reviewedBy: row.issuerId, reviewedAt: new Date(),
      reviewNotes: `Invitation accepted; workspace role: ${row.roleSlug}`, updatedAt: new Date() })
      .where(and(eq(adminAccessRequests.userId, who.id), eq(adminAccessRequests.status, "pending")));
    const [accepted] = await tx.update(platformInvitations).set({ status: "accepted", acceptedAt: new Date(),
      acceptedUserId: who.id, updatedAt: new Date() }).where(eq(platformInvitations.id, row.id)).returning();
    await audit(tx, who.id, row.id, "accepted", { roleSlug: row.roleSlug, roleDefinitionId: selected.role.id,
      currentPolicyFingerprint: selected.fingerprint, issuerId: row.issuerId });
    return dto(accepted);
  });
}
export function registerPlatformInvitationRouter() {
  const router = Router();
  router.use(["/admin/platform-invitations", "/platform-invitation"], (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }); next();
  });
  const errorResponse = (res: any, error: unknown, stage = "invitation-operation") => {
    const known = error instanceof StaffAccessError;
    const databaseCode = safeErrorMetadata(error).code;
    const setup = ["42P01", "42703", "42501", "25006"].includes(String(databaseCode));
    const code = known ? error.code : setup ? "INVITATION_SETUP_REQUIRED" : "INVITATION_UNAVAILABLE";
    const supportReference = randomUUID();
    logEvent("admin.invitation_failed", { error, stage, supportReference,
      result: "failed", accountMode: process.env.CLERK_ACCOUNT_MODE }, "warn");
    // Reference is server-generated, never derived from request headers or exception text.
    // Keep it in its own field in logs even when request logging has an active context.
    res.status(known ? error.status : 503).json({ code, supportReference,
      message: "Invitation operation could not be completed." });
  };
  router.use("/admin/platform-invitations", requireAuth, async (req, res, next) => {
    try { if (!await canReviewStaff(actor(req))) return fail("SUPERADMIN_REQUIRED", 403); next(); }
    catch (error) { errorResponse(res, error, "invitation-authorization"); }
  });
  router.get("/admin/platform-invitations", async (_req, res) => {
    let stage = "invitation-roles";
    try {
      const database = getAccountDatabase();
      const roles = (await assignableRoles(database)).map((r: any) => ({ slug: r.slug, name: r.name }));
      stage = "invitation-history";
      const delivery = invitationOnlyEnabled()
        ? await invitationOnlyReadiness()
        : { ready: false, reason: "INVITATION_EMAIL_NOT_CONFIGURED" };
      const superseded = await database.select({ id: activityLogs.entityId }).from(activityLogs)
        .where(eq(activityLogs.action, "admin.invitation.superseded_by_direct_grant"));
      res.json({ invitations: (await database.select().from(platformInvitations).orderBy(desc(platformInvitations.createdAt)))
        .map(row => ({ ...dto(row), supersededByDirectGrant: superseded.some(item => item.id === row.id),
          roleName: roles.find((r: any) => r.slug === row.roleSlug)?.name || row.roleSlug })), roles, delivery });
    }
    catch (error) { errorResponse(res, error, stage); }
  });
  router.post("/admin/platform-invitations", async (req, res) => {
    try {
      const input = fields.strict().safeParse(req.body);
      if (!input.success) return fail("INVALID_INVITATION", 400);
      res.status(201).json({ invitation: await savePlatformInvitation(actor(req), input.data) });
    } catch (error) { errorResponse(res, error); }
  });
  router.patch("/admin/platform-invitations/:id", async (req, res) => {
    try {
      const input = fields.extend({ version: z.number().int().positive() }).strict().safeParse(req.body);
      if (!input.success) return fail("INVALID_INVITATION", 400);
      const { version, ...values } = input.data;
      res.json({ invitation: await savePlatformInvitation(actor(req), values, { id: String(req.params.id), version }) });
    } catch (error) { errorResponse(res, error); }
  });
  for (const action of ["send", "resend", "revoke"]) router.post(`/admin/platform-invitations/:id/${action}`, async (req, res) => {
    try {
      const input = versionInput.safeParse(req.body);
      if (!input.success) return fail("INVALID_INVITATION", 400);
      const args = [actor(req), String(req.params.id), input.data.version] as const;
      res.json({ invitation: action === "revoke" ? await revokePlatformInvitation(...args) :
        await sendPlatformInvitation(...args, action === "resend") });
    } catch (error) { errorResponse(res, error); }
  });
  router.post("/platform-invitation/context", async (req, res) => {
    try {
      const input = z.object({ token: z.string().max(100) }).strict().safeParse(req.body);
      if (!input.success) return fail("INVALID_INVITATION", 400);
      const context = parseInvitationToken(input.data.token);
      await contextRow(context);
      if (!req.session) return fail("INVITATION_CONTEXT_UNAVAILABLE", 503);
      (req.session as any).platformInvitation = context;
      req.session.save(error => error ? errorResponse(res, error) : res.json({ status: "ready" }));
    } catch (error) { errorResponse(res, error); }
  });
  router.get("/platform-invitation/status", async (req, res) => {
    try {
      const row = await contextRow((req.session as any)?.platformInvitation);
      const expired = row.status === "pending" && (!row.expiresAt || row.expiresAt.getTime() <= Date.now());
      const userId = getCallerUserId(req);
      const proof = userId ? await applicant(userId, (req as any).clerkStaffSignInEvidence) : null;
      const mismatched = proof && proof.email !== row.email;
      res.json({ status: expired ? "expired" : mismatched ? "wrong_email" : row.status, roleName: row.roleSlug,
        ...(proof ? { email: proof.email } : {}),
        canContinue: row.status === "accepted" && !!proof && !mismatched &&
          row.acceptedUserId === userId && !isAdminImpersonating(req),
        canAccept: row.status === "pending" && !expired && !!proof && !mismatched && !isAdminImpersonating(req) });
    } catch (error) { errorResponse(res, error); }
  });
  router.post("/platform-invitation/accept", requireAuth, async (req, res) => {
    try { res.json({ invitation: await acceptPlatformInvitation(actor(req), (req.session as any)?.platformInvitation) }); }
    catch (error) { errorResponse(res, error); }
  });
  return router;
}
