import { eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { activityLogs, companies, moverProfiles, partnerParticipation, users } from "@shared/schema";
import { isPartnerEligible, participationView, type PartnerSourcingMethod } from "@shared/partnerParticipation";
import { companyDocumentCompliance } from "./moverLifecycle";
import { moverLifecycle, lifecycleLabels } from "@shared/moverLifecycle";
import { companyOperationalAccess } from "@shared/companyOperationalAccess";

export class PartnerParticipationError extends Error {
  constructor(message: string, public status = 409, public code = "PARTNER_INELIGIBLE") { super(message); }
}

/** Optional sourcing setup must not disable the core partner directory. */
export async function partnerParticipationSchemaReady(executor: any = db) {
  const expected = Object.values(getTableColumns(partnerParticipation)).map(column => column.name);
  const result = await executor.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='partner_participation'`);
  const available = new Set(result.rows.map((row: any) => row.column_name));
  return expected.every(name => available.has(name));
}

export async function requireParticipationSchema(executor: any = db) {
  if (!await partnerParticipationSchemaReady(executor))
    throw new PartnerParticipationError("Participation setup is unavailable. New sourcing and settings changes are disabled. / La configuración de participación no está disponible. Las nuevas asignaciones y los cambios están deshabilitados.", 503, "PARTICIPATION_SETUP_REQUIRED");
}

// Match the settings write lock so new commitments cannot race deactivation.
export async function lockPartnerParticipation(executor: any, id: string) {
  // Catalogue writers can add/remove a requirement as well as edit a row.
  // Lock the policy table before company participation, matching document
  // upload/waiver ordering. This also covers new requirements (row locks alone
  // cannot protect a row that does not exist yet).
  await executor.execute(sql`LOCK TABLE document_types IN SHARE MODE`);
  await executor.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"partner-participation:" + id}, 0))`);
}

async function checkPartnerEligibility(id: string, method: PartnerSourcingMethod, executor: any, lockRows: boolean) {
  await requireParticipationSchema(executor);
  // Row locks protect checks even from older writers that do not use the
  // participation advisory lock. Never lock the nullable side of a LEFT JOIN.
  if (lockRows) {
    await executor.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.id, id)).for("share");
    await executor.select({ id: companies.id }).from(companies).where(eq(companies.moverProfileId, id)).for("share");
    await executor.select().from(partnerParticipation).where(eq(partnerParticipation.moverProfileId, id)).for("share");
  }
  const [row] = await executor.select({ profile: moverProfiles, settings: partnerParticipation, company: companies })
    .from(moverProfiles)
    .leftJoin(partnerParticipation, eq(partnerParticipation.moverProfileId, moverProfiles.id))
    .leftJoin(companies, eq(companies.moverProfileId, moverProfiles.id))
    .where(eq(moverProfiles.id, id));
  if (!row || !isPartnerEligible(row.profile, row.settings, method,
    !!row.company && row.company.isActive && ["partner", "both"].includes(row.company.classification))) {
    throw new PartnerParticipationError("Partner is not reviewed and active for this sourcing method");
  }
  if (!companyOperationalAccess(row.profile).exception) {
    const documents = await companyDocumentCompliance(id, executor);
    if (documents.compliant === undefined)
      throw new PartnerParticipationError("Required company document evidence could not be verified", 503, "SOURCING_EVIDENCE_UNAVAILABLE");
    if (documents.compliant !== true)
      throw new PartnerParticipationError("Required company documents are not compliant or could not be verified");
  }
}

/** Commands retain row locks in addition to the participation advisory lock. */
export async function assertPartnerEligibility(id: string, method: PartnerSourcingMethod, executor: any = db) {
  return checkPartnerEligibility(id, method, executor, true);
}
/** Snapshot-only display evidence is never permission to execute a command. */
export async function inspectPartnerEligibility(id: string, method: PartnerSourcingMethod, executor: any = db) {
  return checkPartnerEligibility(id, method, executor, false);
}

/** Called only by a reviewed activation command under the participation lock.
 * A stored row is an explicit decision, even when every method is disabled. */
export async function initializeActivationParticipation(tx: any, id: string, actorId: string) {
  await requireParticipationSchema(tx);
  const [existing] = await tx.select().from(partnerParticipation)
    .where(eq(partnerParticipation.moverProfileId, id)).for("update");
  if (existing) return { initialized: false, settings: participationView(existing) };
  const [created] = await tx.insert(partnerParticipation).values({
    moverProfileId: id, enabled: true, directAllocation: true, bidding: true,
    version: 1, reviewedBy: actorId, reviewedAt: new Date(),
  }).returning();
  await tx.insert(activityLogs).values({ userId: actorId, action: "partner.participation_changed",
    entityType: "partner_company", entityId: id, companyId: id,
    details: { source: "administrative_activation", before: participationView(null), after: participationView(created) } });
  return { initialized: true, settings: participationView(created) };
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
  // Scheduling is an optional resource rollout, not a directory prerequisite.
  const optionalColumns = await db.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='mover_profiles'
      AND column_name IN ('operating_timezone','travel_buffer_minutes','turnaround_buffer_minutes','operating_tools_override')`);
  const available = new Set(optionalColumns.rows.map((row: any) => row.column_name));
  const rows = await db.select({
    id: moverProfiles.id, companyName: moverProfiles.companyName,
    isInternal: moverProfiles.isInternal, partnerStatus: moverProfiles.partnerStatus,
    onboardingComplete: moverProfiles.onboardingComplete,
    operatingToolsOverride: available.has("operating_tools_override") ? moverProfiles.operatingToolsOverride : sql<boolean>`false`,
    serviceAreas: moverProfiles.serviceAreas,
    createdAt: moverProfiles.createdAt, stageChangedAt: moverProfiles.partnerStatusUpdatedAt,
    operatingTimezone: available.has("operating_timezone") ? moverProfiles.operatingTimezone : sql<string | null>`NULL`,
    travelBufferMinutes: available.has("travel_buffer_minutes") ? moverProfiles.travelBufferMinutes : sql<number | null>`NULL`,
    turnaroundBufferMinutes: available.has("turnaround_buffer_minutes") ? moverProfiles.turnaroundBufferMinutes : sql<number | null>`NULL`,
    companyId: companies.id, companyActive: companies.isActive, classification: companies.classification,
  }).from(moverProfiles)
    .leftJoin(companies, eq(companies.moverProfileId, moverProfiles.id)).orderBy(moverProfiles.companyName);
  const settingsRows = participationAvailable && rows.length ? await db.select().from(partnerParticipation) : [];
  const reviewers = participationAvailable && settingsRows.length ? await db.select({
    id: users.id, fullName: users.fullName, email: users.email,
  }).from(users).innerJoin(partnerParticipation, eq(partnerParticipation.reviewedBy, users.id)) : [];
  const reviewerById = new Map(reviewers.map(user => [user.id, user]));
  const settingsByPartner = new Map(settingsRows.map(settings => [settings.moverProfileId, settings]));
  return Promise.all(rows.map(async row => {
    const settings = settingsByPartner.get(row.id);
    const lifecycle = moverLifecycle(row.partnerStatus);
    const relationship = row.companyActive === true && ["partner", "both"].includes(row.classification || "");
    const operational = companyOperationalAccess(row, relationship);
    const candidate = operational.allowed && !!settings?.enabled && (settings.directAllocation || settings.bidding);
    const documents = candidate && !operational.exception ? await companyDocumentCompliance(row.id) : null;
    const evidenceAllowed = operational.exception || documents?.compliant === true;
    return {
      ...row, lifecycle, lifecycleLabel: lifecycleLabels[lifecycle],
      // Last participation reviewer is evidence, not an assigned review owner.
      reviewOwner: null, lastReviewedBy: settings ? reviewerById.get(settings.reviewedBy) ?? null : null,
      lastReviewedAt: settings?.reviewedAt ?? null,
      readiness: { state: "unavailable" as const, reason: "Load the independent readiness assessment" },
      participationAvailable, serviceAreas: row.serviceAreas || [], participation: participationView(settings),
      companyOperationalAccess: operational,
      sourcingEvidence: !candidate ? "not_eligible" : operational.exception ? "administrative_activation" :
        documents?.compliant === undefined ? "unavailable" : documents.compliant ? "compliant" : "company_documents_required",
      eligibleDirectAllocation: evidenceAllowed && isPartnerEligible(row, settings, "directAllocation", relationship),
      eligibleBidding: evidenceAllowed && isPartnerEligible(row, settings, "bidding", relationship),
    };
  }));
}
