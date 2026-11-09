import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getAccountDatabase } from "../db";
import { activityLogs, companies, moverProfiles, moverLifecycleEvents, partnerStatusHistory } from "@shared/schema";
import { readMoverWorkspaceProfile, MoverWorkspaceError } from "./moverWorkspace";
import { lifecycleHistory, lockMoverLifecycle, requireMoverAuthority, type MoverActor } from "./moverLifecycle";
import { moverLifecycle } from "@shared/moverLifecycle";
import { moverAuthority } from "../platformAccessPolicy";
import { initializeActivationParticipation, partnerParticipationSchemaReady } from "./partnerParticipation";
import { createHash } from "node:crypto";
import { and } from "drizzle-orm";
import { partnerParticipation } from "@shared/schema";
import { companyOperationalAccess } from "@shared/companyOperationalAccess";
import { participationView } from "@shared/partnerParticipation";

export async function activationCapabilities(id: string, actor: MoverActor, available: boolean, participationAvailable = true) {
  return getAccountDatabase().transaction(async tx => {
    const authority = await moverAuthority(tx, actor, "activation");
    const [company] = await tx.select().from(companies).where(eq(companies.moverProfileId, id)).for("share");
    const relationship = company?.isActive === true && ["partner", "both"].includes(company.classification);
    const allowed = authority.allowed && available && relationship;
    return { canActivate: allowed && participationAvailable, canDeactivate: allowed,
      code: !authority.allowed ? authority.code : !available || !participationAvailable ? "ACTIVATION_SETUP_REQUIRED" :
        !relationship ? "COMPANY_RELATIONSHIP_REQUIRED" : "ALLOWED" };
  });
}

export const operatingAccessInput = z.object({
  action: z.enum(["activate", "deactivate"]),
  bypassRequirements: z.literal(true),
  expectedVersion: z.number().int().nonnegative(),
  expectedUpdatedAt: z.string().datetime(),
  reason: z.string().trim().min(1).max(2000),
}).strict();

export async function readMoverOperatingAccess(id: string) {
  const result = await readMoverWorkspaceProfile(id);
  const history = await lifecycleHistory(id);
  return {
    enabled: result.profile.partnerStatus === "active",
    bypassed: result.profile.operatingToolsOverride === true,
    available: !result.unavailableFields.includes("operatingToolsOverride") && (!history.available || history.commandsAvailable),
    participationAvailable: await partnerParticipationSchemaReady(),
    updatedAt: result.profile.updatedAt,
    participation: await activationParticipationReview(id),
  };
}

/** Read-only, target-specific review. Existing rows are deliberate restrictions,
 * not missing initialization. No startup/read/profile-save backfill is allowed. */
export async function activationParticipationReview(id: string, tx: any = getAccountDatabase()) {
  if (!await partnerParticipationSchemaReady(tx)) return { available: false, code: "PARTICIPATION_SETUP_REQUIRED" };
  const column = await tx.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='mover_profiles' AND column_name='operating_tools_override'`);
  if (!column.rows.length) return { available: false, code: "ACTIVATION_SETUP_REQUIRED" };
  const [profile] = await tx.select({ id: moverProfiles.id, partnerStatus: moverProfiles.partnerStatus,
    companyName: moverProfiles.companyName, onboardingComplete: moverProfiles.onboardingComplete,
    operatingToolsOverride: moverProfiles.operatingToolsOverride, updatedAt: moverProfiles.updatedAt })
    .from(moverProfiles).where(eq(moverProfiles.id, id));
  const [company] = await tx.select().from(companies).where(eq(companies.moverProfileId, id));
  const [settings] = await tx.select().from(partnerParticipation).where(eq(partnerParticipation.moverProfileId, id));
  const access = profile && company && companyOperationalAccess(profile, company.isActive &&
    ["partner", "both"].includes(company.classification));
  const eligible = !!access?.allowed && access.exception;
  const fingerprint = createHash("sha256").update(JSON.stringify({ id, updatedAt: profile?.updatedAt,
    company: company && [company.id, company.isActive, company.classification],
    settings: settings || null })).digest("hex");
  return { available: true, companyId: id, fingerprint, settings: participationView(settings),
    code: settings ? "EXPLICIT_SETTINGS_PRESERVED" : eligible ? "REVIEW_REQUIRED" : "NOT_ACTIVE_EXCEPTION",
    proposed: !settings && eligible ? { enabled: true, directAllocation: true, bidding: true } : null };
}

export const activationParticipationReconciliationInput = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/), confirmed: z.literal(true),
  reason: z.string().trim().min(1).max(2000),
}).strict();

export async function reconcileActivationParticipation(id: string, actor: MoverActor, raw: unknown) {
  const input = activationParticipationReconciliationInput.parse(raw);
  return getAccountDatabase().transaction(async tx => {
    await requireMoverAuthority(tx, actor, false, true);
    await lockMoverLifecycle(tx, id);
    await tx.select().from(companies).where(eq(companies.moverProfileId, id)).for("update");
    // Search the exact reviewed command, not just the latest decision.
    const receipts = await tx.select().from(activityLogs).where(and(eq(activityLogs.entityId, id),
      eq(activityLogs.action, "company.activation_participation_reconciled"), eq(activityLogs.userId, actor.userId)));
    if (receipts.some(r => (r.details as any)?.fingerprint === input.fingerprint))
      return { replayed: true, review: await activationParticipationReview(id, tx) };
    const review = await activationParticipationReview(id, tx);
    if (review.fingerprint !== input.fingerprint || review.code !== "REVIEW_REQUIRED")
      throw new MoverWorkspaceError("Activation participation changed or is not eligible. Review again.", 409);
    const result = await initializeActivationParticipation(tx, id, actor.userId);
    await tx.insert(activityLogs).values({ userId: actor.userId, action: "company.activation_participation_reconciled",
      entityType: "partner_company", entityId: id, companyId: id,
      details: { fingerprint: input.fingerprint, reason: input.reason, result } });
    return { replayed: false, review: await activationParticipationReview(id, tx) };
  });
}

/** Explicit administrative activation in the existing lifecycle flow. Older
 * schemas use the retained status history and activity audit, not invented
 * document approvals or a new operating-tools activation state. */
export async function setMoverOperatingAccess(id: string, actor: MoverActor, raw: unknown) {
  const input = operatingAccessInput.parse(raw);
  const enabled = input.action === "activate";
  const readiness = await readMoverOperatingAccess(id);
  if (!readiness.available || enabled && !readiness.participationAvailable)
    throw new MoverWorkspaceError("Operating access database setup is required", 503);
  await getAccountDatabase().transaction(async tx => {
    await requireMoverAuthority(tx, actor, false, true);
    const profile = await lockMoverLifecycle(tx, id);
    const [company] = await tx.select({ id: companies.id, isActive: companies.isActive, classification: companies.classification })
      .from(companies).where(eq(companies.moverProfileId, id)).for("update");
    if (!company?.isActive || !["partner", "both"].includes(company.classification))
      throw new MoverWorkspaceError("An active partner company relationship is required", 409, "COMPANY_RELATIONSHIP_REQUIRED");
    if (profile.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime())
      throw new MoverWorkspaceError("Company changed. Refresh before changing operating access.", 409);
    const history = await lifecycleHistory(id, tx);
    if (history.available && !history.commandsAvailable)
      throw new MoverWorkspaceError("Lifecycle audit guards require technical review", 503);
    if (history.version !== input.expectedVersion)
      throw new MoverWorkspaceError("Partner activation changed. Refresh before saving.", 409);
    // Repeated activation is not permission to backfill a legacy active company.
    // Reconciliation requires its own reviewed command below.
    if ((profile.partnerStatus === "active") === enabled && profile.operatingToolsOverride === enabled) return;
    const participation = enabled ? await initializeActivationParticipation(tx, id, actor.userId) : null;
    const nextStatus = enabled ? "active" : "inactive";
    // When lifecycle storage is installed, use its ordinary append/stamp path.
    // Never disable a guard or manufacture missing historical events.
    if (history.available) await tx.insert(moverLifecycleEvents).values({
      moverProfileId: id, version: history.version + 1,
      fromState: moverLifecycle(profile.partnerStatus), toState: enabled ? "active" : "deactivated",
      legacyFromStatus: profile.partnerStatus, action: input.action, actorId: actor.userId,
      reason: input.reason,
    });
    await tx.update(moverProfiles).set({ operatingToolsOverride: enabled, partnerStatus: nextStatus, verified: enabled,
      partnerStatusUpdatedAt: new Date(), partnerStatusNote: input.reason,
      updatedAt: new Date(Math.max(Date.now(), profile.updatedAt.getTime() + 1)) })
      .where(eq(moverProfiles.id, id));
    await tx.insert(partnerStatusHistory).values({
      moverProfileId: id, fromStatus: profile.partnerStatus, toStatus: nextStatus,
      actorType: "admin", actorId: actor.userId, note: `${input.action} (administrative exception): ${input.reason}`,
    });
    await tx.insert(activityLogs).values({
      userId: actor.userId, actorRole: "admin", action: "company.activation_changed",
      entityType: "partner_company", entityId: id, companyId: company.id,
      details: { before: profile.partnerStatus, status: nextStatus, bypassRequirements: enabled,
         reason: input.reason, bypass: ["profile_completion", "company_documents"], participation },
    });
  });
  const history = await lifecycleHistory(id);
  return { lifecycle: enabled ? "active" : "deactivated", version: history.version,
    activation: await readMoverOperatingAccess(id) };
}
