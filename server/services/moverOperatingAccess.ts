import { eq } from "drizzle-orm";
import { z } from "zod";
import { getAccountDatabase } from "../db";
import { activityLogs, companies, moverProfiles, moverLifecycleEvents, partnerStatusHistory } from "@shared/schema";
import { readMoverWorkspaceProfile, MoverWorkspaceError } from "./moverWorkspace";
import { lifecycleHistory, requireMoverAuthority, type MoverActor } from "./moverLifecycle";
import { moverLifecycle } from "@shared/moverLifecycle";

export const operatingAccessInput = z.object({
  action: z.enum(["activate", "deactivate"]),
  bypassRequirements: z.literal(true),
  expectedVersion: z.number().int().nonnegative(),
  expectedUpdatedAt: z.string().datetime(),
  reason: z.string().trim().min(1).max(2000),
}).strict();

export async function readMoverOperatingAccess(id: string) {
  const result = await readMoverWorkspaceProfile(id);
  return {
    enabled: result.profile.partnerStatus === "active",
    bypassed: result.profile.operatingToolsOverride === true,
    available: !result.unavailableFields.includes("operatingToolsOverride"),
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
    const [company] = await tx.select({ id: companies.id, isActive: companies.isActive, classification: companies.classification })
      .from(companies).where(eq(companies.moverProfileId, id)).for("update");
    if (!company?.isActive || !["partner", "both"].includes(company.classification))
      throw new MoverWorkspaceError("An active partner company relationship is required", 409);
    const [profile] = await tx.select({ updatedAt: moverProfiles.updatedAt, bypassed: moverProfiles.operatingToolsOverride,
      status: moverProfiles.partnerStatus })
      .from(moverProfiles).where(eq(moverProfiles.id, id)).for("update");
    if (!profile) throw new MoverWorkspaceError("Mover not found", 404);
    if (profile.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime())
      throw new MoverWorkspaceError("Company changed. Refresh before changing operating access.", 409);
    const history = await lifecycleHistory(id, tx);
    if (history.version !== input.expectedVersion)
      throw new MoverWorkspaceError("Partner activation changed. Refresh before saving.", 409);
    if ((profile.status === "active") === enabled && profile.bypassed === enabled) return;
    const nextStatus = enabled ? "active" : "inactive";
    // When lifecycle storage is installed, use its ordinary append/stamp path.
    // Never disable a guard or manufacture missing historical events.
    if (history.available) await tx.insert(moverLifecycleEvents).values({
      moverProfileId: id, version: history.version + 1,
      fromState: moverLifecycle(profile.status), toState: enabled ? "active" : "deactivated",
      legacyFromStatus: profile.status, action: input.action, actorId: actor.userId,
      reason: input.reason,
    });
    await tx.update(moverProfiles).set({ operatingToolsOverride: enabled, partnerStatus: nextStatus, verified: enabled,
      partnerStatusUpdatedAt: new Date(), partnerStatusNote: input.reason, updatedAt: new Date() })
      .where(eq(moverProfiles.id, id));
    await tx.insert(partnerStatusHistory).values({
      moverProfileId: id, fromStatus: profile.status, toStatus: nextStatus,
      actorType: "admin", actorId: actor.userId, note: `${input.action} (administrative exception): ${input.reason}`,
    });
    await tx.insert(activityLogs).values({
      userId: actor.userId, actorRole: "admin", action: "company.activation_changed",
      entityType: "partner_company", entityId: id, companyId: company.id,
      details: { before: profile.status, status: nextStatus, bypassRequirements: enabled,
        reason: input.reason, bypass: ["profile_completion", "company_documents"] },
    });
  });
  const history = await lifecycleHistory(id);
  return { lifecycle: enabled ? "active" : "deactivated", version: history.version,
    activation: await readMoverOperatingAccess(id) };
}
