import { eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { activityLogs, companies, moverProfiles, partnerParticipation } from "@shared/schema";
import { isPartnerEligible, participationView, type PartnerSourcingMethod } from "@shared/partnerParticipation";
import { companyDocumentCompliance } from "./moverLifecycle";
import { moverLifecycle, lifecycleLabels } from "@shared/moverLifecycle";

export class PartnerParticipationError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}

/** Optional sourcing setup must not disable the core partner directory. */
export async function partnerParticipationSchemaReady(executor: any = db) {
  const expected = Object.values(getTableColumns(partnerParticipation)).map(column => column.name);
  const result = await executor.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='partner_participation'`);
  const available = new Set(result.rows.map((row: any) => row.column_name));
  return expected.every(name => available.has(name));
}

async function requireParticipationSchema(executor: any) {
  if (!await partnerParticipationSchemaReady(executor))
    throw new PartnerParticipationError("Participation setup is unavailable. New sourcing and settings changes are disabled. / La configuración de participación no está disponible. Las nuevas asignaciones y los cambios están deshabilitados.");
}

// Match the settings write lock so new commitments cannot race deactivation.
export async function lockPartnerParticipation(executor: any, id: string) {
  await executor.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"partner-participation:" + id}, 0))`);
}

export async function assertPartnerEligibility(id: string, method: PartnerSourcingMethod, executor: any = db) {
  await requireParticipationSchema(executor);
  // Row locks protect checks even from older writers that do not use the
  // participation advisory lock. Never lock the nullable side of a LEFT JOIN.
  await executor.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.id, id)).for("share");
  await executor.select({ id: companies.id }).from(companies).where(eq(companies.moverProfileId, id)).for("share");
  await executor.select().from(partnerParticipation).where(eq(partnerParticipation.moverProfileId, id)).for("share");
  const [row] = await executor.select({ profile: moverProfiles, settings: partnerParticipation, company: companies })
    .from(moverProfiles)
    .leftJoin(partnerParticipation, eq(partnerParticipation.moverProfileId, moverProfiles.id))
    .leftJoin(companies, eq(companies.moverProfileId, moverProfiles.id))
    .where(eq(moverProfiles.id, id));
  if (!row || !isPartnerEligible(row.profile, row.settings, method,
    !row.company || row.company.isActive && ["partner", "both"].includes(row.company.classification))) {
    throw new PartnerParticipationError("Partner is not reviewed and active for this sourcing method");
  }
  const documents = await companyDocumentCompliance(id, executor);
  if (documents.compliant !== true)
    throw new PartnerParticipationError("Required company documents are not compliant or could not be verified");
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
    await requireParticipationSchema(tx);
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
  const participationAvailable = await partnerParticipationSchemaReady();
  const rows = await db.select({
    id: moverProfiles.id, companyName: moverProfiles.companyName,
    isInternal: moverProfiles.isInternal, partnerStatus: moverProfiles.partnerStatus,
    serviceAreas: moverProfiles.serviceAreas,
    operatingTimezone: moverProfiles.operatingTimezone, travelBufferMinutes: moverProfiles.travelBufferMinutes, turnaroundBufferMinutes: moverProfiles.turnaroundBufferMinutes,
    companyId: companies.id, companyActive: companies.isActive, classification: companies.classification,
  }).from(moverProfiles)
    .leftJoin(companies, eq(companies.moverProfileId, moverProfiles.id)).orderBy(moverProfiles.companyName);
  const settingsRows = participationAvailable && rows.length ? await db.select().from(partnerParticipation) : [];
  const settingsByPartner = new Map(settingsRows.map(settings => [settings.moverProfileId, settings]));
  return rows.map(row => {
    const settings = settingsByPartner.get(row.id);
    const lifecycle = moverLifecycle(row.partnerStatus);
    return {
      ...row, lifecycle, lifecycleLabel: lifecycleLabels[lifecycle],
      participationAvailable, serviceAreas: row.serviceAreas || [], participation: participationView(settings),
      eligibleDirectAllocation: isPartnerEligible(row, settings, "directAllocation", row.companyActive !== false && (!row.classification || ["partner", "both"].includes(row.classification))),
      eligibleBidding: isPartnerEligible(row, settings, "bidding", row.companyActive !== false && (!row.classification || ["partner", "both"].includes(row.classification))),
    };
  });
}
