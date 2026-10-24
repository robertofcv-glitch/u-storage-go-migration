import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { activityLogs, companies, moverProfiles, partnerParticipation } from "@shared/schema";
import { isPartnerEligible, participationView, type PartnerSourcingMethod } from "@shared/partnerParticipation";

export class PartnerParticipationError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}

// Match the settings write lock so new commitments cannot race deactivation.
export async function lockPartnerParticipation(executor: any, id: string) {
  await executor.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"partner-participation:" + id}, 0))`);
}

export async function assertPartnerEligibility(id: string, method: PartnerSourcingMethod, executor: any = db) {
  const [row] = await executor.select({ profile: moverProfiles, settings: partnerParticipation, company: companies })
    .from(moverProfiles)
    .leftJoin(partnerParticipation, eq(partnerParticipation.moverProfileId, moverProfiles.id))
    .leftJoin(companies, eq(companies.moverProfileId, moverProfiles.id))
    .where(eq(moverProfiles.id, id));
  if (!row || !isPartnerEligible(row.profile, row.settings, method,
    !row.company || row.company.isActive && ["partner", "both"].includes(row.company.classification))) {
    throw new PartnerParticipationError("Partner is not reviewed and active for this sourcing method");
  }
}

export async function withPartnerEligibility<T>(id: string, method: PartnerSourcingMethod, command: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>) {
  return db.transaction(async tx => {
    await lockPartnerParticipation(tx, id);
    await assertPartnerEligibility(id, method, tx);
    return command(tx);
  });
}

export const participationInput = z.object({
  enabled: z.boolean(), directAllocation: z.boolean(), bidding: z.boolean(),
  isInternal: z.boolean(), version: z.number().int().nonnegative(),
}).strict();

export async function configurePartnerParticipation(id: string, actorId: string, input: z.infer<typeof participationInput>) {
  return db.transaction(async tx => {
    await lockPartnerParticipation(tx, id);
    const [profile] = await tx.select().from(moverProfiles).where(eq(moverProfiles.id, id)).for("update");
    if (!profile) throw new PartnerParticipationError("Partner not found", 404);
    const [old] = await tx.select().from(partnerParticipation).where(eq(partnerParticipation.moverProfileId, id));
    if ((old?.version ?? 0) !== input.version) throw new PartnerParticipationError("Settings changed. Reload before saving.");
    const { isInternal, version, ...settings } = input;
    const next = { ...settings, version: version + 1, reviewedBy: actorId, reviewedAt: new Date() };
    await tx.insert(partnerParticipation).values({ moverProfileId: id, ...next })
      .onConflictDoUpdate({ target: partnerParticipation.moverProfileId, set: next });
    await tx.update(moverProfiles).set({ isInternal, updatedAt: new Date() }).where(eq(moverProfiles.id, id));
    await tx.insert(activityLogs).values({
      userId: actorId, action: "partner.participation_changed", entityType: "partner_company",
      entityId: id, companyId: id,
      details: { before: { ...participationView(old), isInternal: profile.isInternal },
        after: { ...participationView(next), isInternal } },
    });
  });
}

export async function listOperationsPartners() {
  const rows = await db.select({
    id: moverProfiles.id, companyName: moverProfiles.companyName,
    isInternal: moverProfiles.isInternal, partnerStatus: moverProfiles.partnerStatus,
    serviceAreas: moverProfiles.serviceAreas, settings: partnerParticipation,
    operatingTimezone: moverProfiles.operatingTimezone, travelBufferMinutes: moverProfiles.travelBufferMinutes, turnaroundBufferMinutes: moverProfiles.turnaroundBufferMinutes,
    companyId: companies.id, companyActive: companies.isActive, classification: companies.classification,
  }).from(moverProfiles)
    .leftJoin(partnerParticipation, eq(partnerParticipation.moverProfileId, moverProfiles.id))
    .leftJoin(companies, eq(companies.moverProfileId, moverProfiles.id)).orderBy(moverProfiles.companyName);
  return rows.map(({ settings, ...row }) => ({
    ...row, serviceAreas: row.serviceAreas || [], participation: participationView(settings),
    eligibleDirectAllocation: isPartnerEligible(row, settings, "directAllocation", row.companyActive !== false && (!row.classification || ["partner", "both"].includes(row.classification))),
    eligibleBidding: isPartnerEligible(row, settings, "bidding", row.companyActive !== false && (!row.classification || ["partner", "both"].includes(row.classification))),
  }));
}
