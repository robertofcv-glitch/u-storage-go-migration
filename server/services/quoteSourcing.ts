import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "../db";
import { quotes, sourcingLaunch, sourcingCommitments, sourcingCommands, inventoryItems, quoteServices, quoteAddOns, dispatchAssignments, operationalServices, quoteActivityLog, partnerCompanyMemberships, moverProfiles, companies, users } from "@shared/schema";
import { companyPermission } from "../companyAuthorization";
import { canonical } from "@shared/finalOffer";
import { moneyMinor } from "@shared/quoteLifecycle";
import { lockPartnerParticipation, assertPartnerEligibility } from "./partnerParticipation";
import { commercialEvidence, setAuditActor } from "./quoteLifecycle";
import { normalizeQuoteStage, QUOTE_STAGE } from "@shared/workflowStages";

export class SourcingError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
const fail = (message: string): never => { throw new SourcingError(message); };
export const sourcingHash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
const hash = sourcingHash;
export const commandFields = {
  key: z.string().min(8).max(160),
  expectedVersion: z.number().int().nonnegative(),
  expectedReviewVersion: z.number().int().nonnegative(),
  expectedCommercialVersion: z.number().int().nonnegative(),
};
export const directSelectionInput = z.object({
  ...commandFields, moverProfileId: z.string().min(1), reason: z.string().trim().min(1).max(2000),
  terms: z.string().trim().min(1).max(6000), compensation: z.string().regex(/^\d+(\.\d{1,2})?$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  startsAt: z.coerce.date(), endsAt: z.coerce.date(), timezone: z.string().min(1),
  validUntil: z.coerce.date(), validityEvidence: z.string().trim().min(1).max(2000),
}).strict();
export const sourcingResponseInput = z.object({
  ...commandFields, commitmentId: z.string().min(1),
  response: z.enum(["accepted", "declined"]), note: z.string().trim().max(2000).optional(),
  expectedCompanyId: z.string().min(1),
}).strict();
export const sourcingCancelInput = z.object({
  ...commandFields, commitmentId: z.string().min(1), reason: z.string().trim().min(1).max(2000),
}).strict();

export async function directLaunchEnabled(tx: any = db) {
  // Optional, separately approved launch. An absent launch record/table cannot
  // enable sourcing or prevent unrelated draft capture on older schemas.
  const capability = await tx.execute(sql`SELECT to_regclass('public.sourcing_launch') IS NOT NULL AS installed`);
  if (capability.rows[0]?.installed !== true) return false;
  const row = await tx.query.sourcingLaunch.findFirst({ where: eq(sourcingLaunch.id, "direct") });
  return row?.directEnabled === true && !!row.reviewedBy && !!row.evidenceReference;
}
export async function lockedQuote(tx: any, quoteId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + quoteId}, 0))`);
  const q = await tx.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!q) throw new SourcingError("Quote not found", 404);
  return q;
}
export async function sourcingJob(tx: any, q: any) {
  // Whitelist disclosure. Never freeze customer contacts, payment links or staff notes.
  const keys = ["id", "quoteNumber", "fromAddress", "toAddress", "homeSize", "moveDate", "moveAvailabilityStart",
    "moveAvailabilityEnd", "preferredMoveDates", "blockedMoveDates", "requiredVehicleWeightKg",
    "requiredVehicleVolumeM3", "requiredCrewCount", "serviceMode", "storageMoveType", "storageBranchName",
    "storageBranchAddress", "storageSizeLabel", "needsPacking", "needsUnpacking", "needsInsurance", "needsBox",
    "fromPlaceId", "toPlaceId", "fromBranchId", "toBranchId", "storageBranchId", "storageExistingAreaM2",
    "storageExistingHeightM", "storageContractStatus", "storageRentalIntent", "storageSelectedUnitSnapshot"];
  const inventory = await tx.select({ itemName: inventoryItems.itemName, quantity: inventoryItems.quantity,
    category: inventoryItems.category, room: inventoryItems.room }).from(inventoryItems)
    .where(eq(inventoryItems.quoteId, q.id)).orderBy(inventoryItems.id);
  const services = await tx.select({ serviceId: quoteServices.serviceId }).from(quoteServices)
    .where(eq(quoteServices.quoteId, q.id)).orderBy(quoteServices.serviceId);
  const addOns = await tx.select({ addOnId: quoteAddOns.addOnId }).from(quoteAddOns)
    .where(eq(quoteAddOns.quoteId, q.id)).orderBy(quoteAddOns.addOnId);
  return JSON.parse(JSON.stringify({
    quote: Object.fromEntries(keys.map(key => [key, q[key]])), inventory, services, addOns,
    details: q.finalReview?.details || {},
    ancillarySelections: (q.finalReview?.ancillarySelections || []).map((a: any) => ({
      id: a.id, identity: a.identity, name: a.name, nameEs: a.nameEs, itemQuantities: a.itemQuantities,
    })),
    preliminaryRange: { low: q.estimatedCost, high: q.estimatedCostHigh, currency: q.estimatedCurrency, preliminary: true,
      calculation: q.finalReview?.calculation ? { fingerprint: q.finalReview.calculation.fingerprint, calculatedAt: q.finalReview.calculation.at } : null },
  }));
}
export async function currentSourcing(tx: any, quoteId: string) {
  return tx.query.sourcingCommitments.findFirst({ where: and(eq(sourcingCommitments.quoteId, quoteId), eq(sourcingCommitments.current, true)) });
}
export async function replay(tx: any, q: any, key: string, payloadHash: string) {
  const receipt = await tx.query.sourcingCommands.findFirst({ where: and(eq(sourcingCommands.quoteId, q.id), eq(sourcingCommands.key, key)) });
  if (receipt && receipt.payloadHash !== payloadHash) fail("Command key already used for different sourcing terms");
  return receipt?.result;
}
export function versions(q: any, b: any) {
  if (q.sourcingVersion !== b.expectedVersion || q.quoteReviewVersion !== b.expectedReviewVersion ||
    q.commercialVersion !== b.expectedCommercialVersion) fail("Quote or sourcing changed. Reload and compare before continuing.");
}
export async function protect(tx: any, q: any) {
  const evidence = await commercialEvidence(tx, q);
  const { quoteFinalOfferStates } = await import("@shared/schema");
  const sending = await tx.query.quoteFinalOfferStates.findFirst({ where: and(eq(quoteFinalOfferStates.quoteId, q.id),
    inArray(quoteFinalOfferStates.deliveryState, ["sending", "review", "accepted"])) });
  if (sending) fail("Resolve sent or unresolved customer delivery before changing sourcing");
  if (evidence.hasSentCommitment || evidence.hasFundsOrUncertainty || q.commercialConfirmedAt || ["sent", "confirmed", "completed", "cancelled"].includes(q.commercialStage))
    fail("Sent or paid obligations require controlled Commercial / Operations resolution");
  if (await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }) ||
    await tx.query.dispatchAssignments.findFirst({ where: and(eq(dispatchAssignments.quoteId, q.id), inArray(dispatchAssignments.status, ["proposed", "accepted"])) }))
    fail("Existing operational work requires Operations resolution");
}
export async function record(tx: any, q: any, kind: string, b: any, actorId: string, payloadHash: string, result: any, companyId?: string, membershipId?: string) {
  await setAuditActor(tx, actorId, "sourcing." + kind);
  await tx.update(quotes).set({ sourcingRequired: true, sourcingVersion: q.sourcingVersion + 1 }).where(eq(quotes.id, q.id));
  const serialized = JSON.parse(JSON.stringify(result));
  await tx.insert(sourcingCommands).values({ quoteId: q.id, key: b.key, payloadHash, actorId, kind, result: serialized, companyId, membershipId });
  await tx.insert(quoteActivityLog).values({ quoteId: q.id, actionType: "sourcing." + kind, actorType: companyId ? "mover" : "admin", actorId,
    description: "Sourcing evidence recorded", metadata: { commitmentId: result.id, version: q.sourcingVersion + 1, companyId, membershipId, reason: b.reason || b.note || null } });
  return serialized;
}
export async function selectDirect(quoteId: string, input: unknown, actorId: string) {
  const b = directSelectionInput.parse(input);
  const payloadHash = hash({ b, actorId, kind: "select" });
  return db.transaction(async tx => {
    const q = await lockedQuote(tx, quoteId);
    const previous = await replay(tx, q, b.key, payloadHash); if (previous) return previous;
    versions(q, b);
    if (!await directLaunchEnabled(tx)) fail("Direct allocation launch is disabled");
    if (q.workflowMode !== "dispatch" || q.isPartial || q.commercialStage !== "under_review" ||
      normalizeQuoteStage(q.workflowStatus) !== QUOTE_STAGE.UNDER_REVIEW) fail("Submit and open this dispatch quote in Review first");
    await protect(tx, q);
    const { sourcingRounds } = await import("@shared/schema");
    if (await tx.query.sourcingRounds.findFirst({ where: and(eq(sourcingRounds.quoteId, q.id), eq(sourcingRounds.current, true)) }))
      fail("Use the recorded bidding-to-direct fallback before direct selection");
    const old = await currentSourcing(tx, q.id);
    if (old?.status === "accepted") fail("Accepted partner terms require explicit Operations resolution; ordinary replacement is unavailable");
    if (b.startsAt >= b.endsAt || b.startsAt <= new Date() || b.validUntil <= new Date())
      fail("Supply an explicitly documented future validity and a valid proposed service window");
    try { new Intl.DateTimeFormat("en", { timeZone: b.timezone }); } catch { fail("A valid IANA timezone is required"); }
    if ((moneyMinor(b.compensation) ?? -1n) < 0n) fail("Document explicit partner compensation; do not infer customer price");
    const low = moneyMinor(q.estimatedCost), high = moneyMinor(q.estimatedCostHigh);
    if (low === null || high === null || low > high || !q.estimatedCurrency) fail("Review the preliminary low–high range and currency first");
    await lockPartnerParticipation(tx, b.moverProfileId);
    await assertPartnerEligibility(b.moverProfileId, "directAllocation", tx);
    const job = await sourcingJob(tx, q);
    const partner = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, b.moverProfileId) });
    const packet = { ...job, partner: { id: partner!.id, companyName: partner!.companyName, isInternal: partner!.isInternal } };
    if (old) await tx.update(sourcingCommitments).set({ current: false }).where(eq(sourcingCommitments.id, old.id));
    const [result] = await tx.insert(sourcingCommitments).values({
      quoteId, moverProfileId: b.moverProfileId, version: q.sourcingVersion + 1, reviewVersion: q.quoteReviewVersion,
      jobHash: hash(job), packet, terms: b.terms, compensation: b.compensation, currency: b.currency,
      startsAt: b.startsAt, endsAt: b.endsAt, timezone: b.timezone, validUntil: b.validUntil,
      validityEvidence: b.validityEvidence, selectedBy: actorId, reason: b.reason,
    }).returning();
    return record(tx, q, "select", b, actorId, payloadHash, result);
  });
}
export async function respondDirect(quoteId: string, input: unknown, actorId: string, companyId: string, membershipId: string) {
  const b = sourcingResponseInput.parse(input);
  if (companyId !== b.expectedCompanyId) fail("Company changed. Reopen this proposal.");
  const payloadHash = hash({ b, actorId, companyId, membershipId, kind: "respond" });
  return db.transaction(async tx => {
    const q = await lockedQuote(tx, quoteId);
    await lockPartnerParticipation(tx, companyId);
    const [member] = await tx.select({ membership: partnerCompanyMemberships, company: companies, profile: moverProfiles, user: users })
      .from(partnerCompanyMemberships).innerJoin(companies, eq(companies.id, partnerCompanyMemberships.companyId))
      .innerJoin(moverProfiles, eq(moverProfiles.id, partnerCompanyMemberships.companyId))
      .innerJoin(users, eq(users.id, partnerCompanyMemberships.userId))
      .where(and(eq(partnerCompanyMemberships.id, membershipId), eq(partnerCompanyMemberships.userId, actorId),
        eq(partnerCompanyMemberships.companyId, companyId))).for("share");
    if (!member || member.membership.status !== "active" || !member.user.isActive || !member.company.isActive ||
      !["partner", "both"].includes(member.company.classification) || member.profile.partnerStatus !== "active" ||
      !member.profile.onboardingComplete || !companyPermission(member.membership.role, "dispatch:manage"))
      throw new SourcingError("Company response authority is no longer active", 403);
    // Check tenant before returning any saved response.
    const c = await tx.query.sourcingCommitments.findFirst({ where: and(
      eq(sourcingCommitments.id, b.commitmentId), eq(sourcingCommitments.quoteId, q.id), eq(sourcingCommitments.moverProfileId, companyId)) });
    if (!c) throw new SourcingError("Proposal not found", 404);
    const previous = await replay(tx, q, b.key, payloadHash); if (previous) return previous;
    versions(q, b);
    if (!c.current || c.status !== "pending") fail("Proposal is no longer awaiting a response");
    if (q.workflowMode !== "dispatch" || q.isPartial || q.commercialStage !== "under_review" ||
      normalizeQuoteStage(q.workflowStatus) !== QUOTE_STAGE.UNDER_REVIEW ||
      c.validUntil <= new Date() || c.jobHash !== hash(await sourcingJob(tx, q)) || c.reviewVersion !== q.quoteReviewVersion)
      fail("Proposal expired or job changed. Ask Commercial for a new proposal.");
    await protect(tx, q);
    if (b.response === "accepted") {
      await lockPartnerParticipation(tx, companyId);
      await assertPartnerEligibility(companyId, c.method === "bidding" ? "bidding" : "directAllocation", tx);
      if (c.method === "bidding") {
        const { selectedBidIssue } = await import("./sourcingBidding");
        if (await selectedBidIssue(tx, q, c)) fail("Selected bid changed or expired; Commercial must resolve it");
      }
    }
    const [result] = await tx.update(sourcingCommitments).set({ status: b.response, respondedBy: actorId,
      membershipId, responseNote: b.note || null, respondedAt: new Date() }).where(eq(sourcingCommitments.id, c.id)).returning();
    return record(tx, q, "respond", b, actorId, payloadHash, result, companyId, membershipId);
  });
}
export async function cancelDirect(quoteId: string, input: unknown, actorId: string) {
  const b = sourcingCancelInput.parse(input), payloadHash = hash({ b, actorId, kind: "cancel" });
  return db.transaction(async tx => {
    const q = await lockedQuote(tx, quoteId);
    const previous = await replay(tx, q, b.key, payloadHash); if (previous) return previous;
    versions(q, b); await protect(tx, q);
    const c = await currentSourcing(tx, q.id);
    if (!c || c.id !== b.commitmentId || c.status === "accepted") fail("Only unresolved, unaccepted proposals can be cancelled");
    const [result] = await tx.update(sourcingCommitments).set({ status: "cancelled" }).where(eq(sourcingCommitments.id, c.id)).returning();
    return record(tx, q, "cancel", b, actorId, payloadHash, result);
  });
}
export async function sourcingIssue(tx: any, q: any, c: any) {
  if (!c) return "missing_selection";
  if (c.validUntil <= new Date()) return "expired";
  if (["declined", "cancelled"].includes(c.status)) return c.status;
  if (c.reviewVersion !== q.quoteReviewVersion || c.jobHash !== hash(await sourcingJob(tx, q))) return "job_changed";
  try { await assertPartnerEligibility(c.moverProfileId, c.method === "bidding" ? "bidding" : "directAllocation", tx); } catch { return "partner_ineligible"; }
  if (c.method === "bidding") {
    const { selectedBidIssue } = await import("./sourcingBidding");
    if (await selectedBidIssue(tx, q, c)) return "bid_changed";
  }
  return null;
}
/** Gate only new/cohort sourcing. Sent offers retain their immutable financial authority. */
export async function requireSourcingForOffer(tx: any, q: any, expectedId?: string) {
  if (!q.sourcingRequired) return null;
  const c = await currentSourcing(tx, q.id);
  if (c && tx !== db) await lockPartnerParticipation(tx, c.moverProfileId);
  const issue = await sourcingIssue(tx, q, c);
  if (issue || !c || c.status !== "accepted") fail(`Resolve partner sourcing before preparing/sending: ${issue || "partner_acceptance_pending"}`);
  if (expectedId && c.id !== expectedId) fail("Prepared offer references another selection. Prepare a new revision.");
  return c;
}
export async function sourcingSummary(quoteId: string) {
  const q = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!q) throw new SourcingError("Quote not found", 404);
  const current = await currentSourcing(db, quoteId);
  const { currentRound } = await import("./sourcingBidding");
  const round = await currentRound(db, quoteId);
  const roundState = round ? round.status === "open" && round.deadline > new Date() ? "awaiting_bids" : "needs_action" : null;
  const issue = await sourcingIssue(db, q, current);
  const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) });
  const reservation = service ? await (await import("./paidServiceReservations")).currentPaidReservation(db, service) : null;
  const secured = reservation?.status === "confirmed";
  return { enabled: await directLaunchEnabled(), required: q.sourcingRequired, version: q.sourcingVersion,
    reviewVersion: q.quoteReviewVersion, commercialVersion: q.commercialVersion,
    editable: q.commercialStage === "under_review" && normalizeQuoteStage(q.workflowStatus) === QUOTE_STAGE.UNDER_REVIEW,
    current: current || null, activeRoundId: round?.id || null, issue: secured || (!current && round) ? null : issue, holdsEnabled: false, resourceReadiness: secured ? "confirmed" : service ? "pending_operations" : "not_reserved",
    service: service ? { id: service.id, assignmentId: service.assignmentId, stage: service.stage } : null,
    state: secured ? "secured" : !current ? roundState || "not_started" : issue ? "needs_action" : current.status === "accepted" ? "selected" : "direct_pending",
    history: await db.select().from(sourcingCommitments).where(eq(sourcingCommitments.quoteId, quoteId)).orderBy(desc(sourcingCommitments.version)) };
}
