import { eq } from "drizzle-orm";
import { z } from "zod";
import { getAccountDatabase } from "../db";
import { activityLogs, companies, moverProfiles, moverLifecycleEvents, partnerStatusHistory } from "@shared/schema";
import { readMoverWorkspaceProfile, MoverWorkspaceError } from "./moverWorkspace";
import { lifecycleHistory, lockMoverLifecycle, requireMoverAuthority, type MoverActor } from "./moverLifecycle";
import { moverLifecycle } from "@shared/moverLifecycle";
import { moverAuthority } from "../platformAccessPolicy";

export async function activationCapabilities(id: string, actor: MoverActor, available: boolean) {
  return getAccountDatabase().transaction(async tx => {
    const authority = await moverAuthority(tx, actor, "activation");
    const [company] = await tx.select().from(companies).where(eq(companies.moverProfileId, id)).for("share");
    const relationship = company?.isActive === true && ["partner", "both"].includes(company.classification);
    const allowed = authority.allowed && available && relationship;
    return { canActivate: allowed, canDeactivate: allowed,
      code: !authority.allowed ? authority.code : !available ? "ACTIVATION_SETUP_REQUIRED" :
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
    updatedAt: result.profile.updatedAt,
  };
}

/** Explicit administrative activation in the existing lifecycle flow. Older
 * schemas use the retained status history and activity audit, not invented
 * document approvals or a new operating-tools activation state. */
export async function setMoverOperatingAccess(id: string, actor: MoverActor, raw: unknown) {
  const input = operatingAccessInput.parse(raw);
  const enabled = input.action === "activate";
  const readiness = await readMoverOperatingAccess(id);
  if (!readiness.available) throw new MoverWorkspaceError("Operating access database setup is required", 503);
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
    if ((profile.partnerStatus === "active") === enabled && profile.operatingToolsOverride === enabled) return;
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
      partnerStatusUpdatedAt: new Date(), partnerStatusNote: input.reason, updatedAt: new Date() })
      .where(eq(moverProfiles.id, id));
    await tx.insert(partnerStatusHistory).values({
      moverProfileId: id, fromStatus: profile.partnerStatus, toStatus: nextStatus,
      actorType: "admin", actorId: actor.userId, note: `${input.action} (administrative exception): ${input.reason}`,
    });
    await tx.insert(activityLogs).values({
      userId: actor.userId, actorRole: "admin", action: "company.activation_changed",
      entityType: "partner_company", entityId: id, companyId: company.id,
      details: { before: profile.partnerStatus, status: nextStatus, bypassRequirements: enabled,
        reason: input.reason, bypass: ["profile_completion", "company_documents"] },
    });
  });
  const history = await lifecycleHistory(id);
  return { lifecycle: enabled ? "active" : "deactivated", version: history.version,
    activation: await readMoverOperatingAccess(id) };
}
