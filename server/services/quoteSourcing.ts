import { companyOperationalAccess } from "@shared/companyOperationalAccess";
import { elapsedDateBlocks } from "@shared/historicalQuotation";
import { assertCompanyCommand } from "../companyCommandAuthority";
import { and, desc, eq, inArray, sql, getTableColumns } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "../db";
import { quotes, sourcingLaunch, sourcingCommitments, sourcingCommands, sourcingRounds, quoteInvitations, inventoryItems, quoteServices, quoteAddOns, dispatchAssignments, operationalServices, quoteActivityLog, partnerCompanyMemberships, moverProfiles, companies, users } from "@shared/schema";
import { companyPermission } from "../companyAuthorization";
import { canonical } from "@shared/finalOffer";
import { moneyMinor } from "@shared/quoteLifecycle";
import { lockPartnerParticipation, assertPartnerEligibility, inspectPartnerEligibility, PartnerParticipationError } from "./partnerParticipation";
import { biddingSchemaReady } from "./biddingSchemaReadiness";
import { commercialEvidence, setAuditActor } from "./quoteLifecycle";
import { normalizeQuoteStage, QUOTE_STAGE } from "@shared/workflowStages";
import { resolvePlatformContext } from "../platformAccessPolicy";
import { sourcingRouteChoiceInput } from "@shared/sourcingSchema";
import { requestedAgreementSchedule } from "@shared/reviewPreparation";
import { routeCityReview } from "./routeCityReview";
import { partnerParticipationSchemaReady } from "./partnerParticipation";
import { assessPartnerCapacity } from "./partnerCapacity";
import { commercialCapacityView } from "@shared/partnerCapacity";
import { describeSizeFit } from "@shared/vehicleFit";
import { lockCompany } from "./vehicleAvailability";
import { protectedDirectFulfillment } from "./directFulfillment";

export class SourcingError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
const fail = (message: string): never => { throw new SourcingError(message); };
export async function requireSourcingCommandSchema(tx: any) {
  if (!await biddingSchemaReady(tx))
    throw new SourcingError("Sourcing schema and database guards are unavailable; retained history is not eligibility.", 503);
}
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
  vehicleIds: z.array(z.string().min(1)).min(1).max(30),
  terms: z.string().trim().min(1).max(6000), compensation: z.string().regex(/^\d+(\.\d{1,2})?$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  startsAt: z.coerce.date(), endsAt: z.coerce.date(), timezone: z.string().min(1),
  validUntil: z.coerce.date(), validityEvidence: z.string().trim().min(1).max(2000),
  fulfillment: z.object({ serviceId: z.string().min(1), offerRevisionId: z.string().min(1) }).strict().optional(),
}).strict();
export const sourcingResponseInput = z.object({
  ...commandFields, commitmentId: z.string().min(1),
  response: z.enum(["accepted", "declined"]), note: z.string().trim().max(2000).optional(),
  expectedCompanyId: z.string().min(1),
}).strict();
export const sourcingCancelInput = z.object({
  ...commandFields, commitmentId: z.string().min(1), reason: z.string().trim().min(1).max(2000),
}).strict();
export const sourcingRouteInput = sourcingRouteChoiceInput;
export const internalConfirmationInput = z.object({
  ...commandFields, commitmentId: z.string().min(1), note: z.string().trim().min(10).max(2000),
}).strict();

/** Existing commercial administration authority, not company impersonation. */
export async function internalConfirmationAuthority(actorId: string, executor?: any) {
  const [user] = await (executor || db).select({ active: users.isActive }).from(users).where(eq(users.id, actorId));
  const context = await resolvePlatformContext(actorId, undefined, executor);
  return user?.active === true && (context.access.effectivePermissions.includes("*") ||
    context.access.effectivePermissions.includes("module:quotes") &&
    context.access.effectivePermissions.includes("action:quotes:manage"));
}
export async function requireSourcingStaffAuthority(tx: any, actorId: string, fulfillmentQuoteId?: string, activeRole?: string | null) {
  if (fulfillmentQuoteId) {
    await (await import("./serviceAssignmentAuthority")).serviceAssignmentAuthority(tx, actorId, fulfillmentQuoteId, activeRole);
  } else if (!await internalConfirmationAuthority(actorId, tx))
    throw new SourcingError("Active quote administration authority required", 403);
}
function requireReview(q: any) {
  if (q.workflowMode !== "dispatch" || q.isPartial || q.commercialStage !== "under_review" ||
    normalizeQuoteStage(q.workflowStatus) !== QUOTE_STAGE.UNDER_REVIEW)
    fail("Submit and open this dispatch quote in Review first");
}
export async function chooseSourcingRoute(quoteId: string, input: unknown, actorId: string) {
  if ((input as any)?.route === "manual")
    return (await import("./manualSourcing")).chooseManualSourcing(quoteId, input, actorId);
  const b = sourcingRouteInput.parse(input), payloadHash = hash({ b, actorId, kind: "route" });
  return db.transaction(async tx => {
    await requireSourcingStaffAuthority(tx, actorId);
    if (!await biddingSchemaReady(tx, b.route === "manual"))
      throw new SourcingError("Sourcing obligations and database guards could not be verified; review required.", 503);
    const q = await lockedQuote(tx, quoteId);
    const prior = await replay(tx, q, b.key, payloadHash); if (prior) return prior;
    versions(q, b); requireReview(q); await protect(tx, q);
    const { currentRound, biddingLaunchEnabled } = await import("./sourcingBidding");
    const c = await currentSourcing(tx, quoteId), r = await currentRound(tx, quoteId);
    const previousRoute = r ? "bidding" : c?.method || q.finalReview?.sourcingRoute;
    if (previousRoute && !b.reason)
      throw new SourcingError("A reason is required when changing an existing sourcing route", 400);
    if (r && b.route !== "bidding") fail("Use the reasoned bidding-to-direct fallback to retire invitations");
    if (c && b.route !== c.method) {
      if (!["declined", "cancelled"].includes(c.status))
        fail("Resolve existing partner terms before changing route; accepted obligations require Operations");
      await tx.update(sourcingCommitments).set({ current: false }).where(eq(sourcingCommitments.id, c.id));
    }
    if (b.route !== "manual" && (b.route === "direct" ? !await directLaunchEnabled(tx) : !await biddingLaunchEnabled(tx)))
      fail("This sourcing route is disabled. Ask the release administrator to review its launch configuration.");
    return record(tx, q, "route", b, actorId, payloadHash, { route: b.route });
  });
}

export async function confirmInternalAllocation(quoteId: string, input: unknown, actorId: string) {
  const b = internalConfirmationInput.parse(input);
  const payloadHash = hash({ b, actorId, kind: "internal_confirm" });
  return db.transaction(async tx => {
    await requireSourcingStaffAuthority(tx, actorId);
    await requireSourcingCommandSchema(tx);
    const q = await lockedQuote(tx, quoteId);
    // A saved command never grants authority to an account which lost it.
    const prior = await replay(tx, q, b.key, payloadHash); if (prior) return prior;
    versions(q, b);
    if (!await directLaunchEnabled(tx)) fail("Direct allocation launch is disabled");
    const c = await currentSourcing(tx, quoteId);
    if (!c || c.id !== b.commitmentId || c.method !== "direct" || c.status !== "pending")
      fail("Review the exact current pending direct allocation");
    if (c?.packet?.fulfillment) await protectedDirectFulfillment(tx, q, c.packet.fulfillment);
    else { requireReview(q); await protect(tx, q); }
    await lockPartnerParticipation(tx, c.moverProfileId);
    await assertPartnerEligibility(c.moverProfileId, "directAllocation", tx);
    await lockCompany(tx, c.moverProfileId);
    const profile = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, c.moverProfileId) });
    const company = await tx.query.companies.findFirst({ where: eq(companies.moverProfileId, c.moverProfileId) });
    if (!profile?.isInternal || c.packet?.partner?.isInternal !== true || !company?.isActive ||
      !["partner", "both"].includes(company.classification))
      throw new SourcingError("Only a reviewed eligible internal company can be confirmed here; external Movers respond in their company workspace", 403);
    if (await sourcingIssue(tx, q, c, false, false) || elapsedDateBlocks(c.startsAt))
      fail("Allocation expired or job changed. Review a new proposal.");
    await requireDirectCapacity(tx, q, c);
    const clock = await tx.execute(sql`select clock_timestamp() as now`);
    if (elapsedDateBlocks(c.validUntil, new Date(String(clock.rows[0].now)))) fail("Allocation expired while waiting; review new terms.");
    const now = new Date();
    const confirmation = { authorityBasis: "platform-quote-administration:module-and-manage-or-wildcard", actorId, companyId: company.id,
      moverProfileId: c.moverProfileId, commitmentId: c.id, commitmentVersion: c.version,
      jobHash: c.jobHash, reviewVersion: q.quoteReviewVersion, termsHash: hash({
        terms: c.terms, compensation: c.compensation, currency: c.currency, startsAt: c.startsAt,
        endsAt: c.endsAt, timezone: c.timezone, validUntil: c.validUntil, validityEvidence: c.validityEvidence,
      }), confirmedAt: now.toISOString(), note: b.note };
    const [result] = await tx.update(sourcingCommitments).set({ status: "accepted", respondedBy: actorId,
      membershipId: null, responseNote: b.note, respondedAt: now }).where(eq(sourcingCommitments.id, c.id)).returning();
    // Append-only receipt and admin activity retain authority and exact reviewed identity/terms.
    // companyId is deliberately not passed to record(): the actor is an administrator, not a Mover.
    return record(tx, q, "internal_confirm", b, actorId, payloadHash, { ...result, confirmation });
  });
}

export async function directLaunchEnabled(tx: any = db) {
  // Optional, separately approved launch. An absent launch record/table cannot
  // enable sourcing or prevent unrelated draft capture on older schemas.
  const capability = await tx.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='sourcing_launch'`);
  const present = new Set(capability.rows.map((row: any) => row.column_name));
  if (Object.values(getTableColumns(sourcingLaunch)).some(column => !present.has(column.name))) return false;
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
export async function protect(tx: any, q: any, allowedSendingOfferId?: string) {
  const evidence = await commercialEvidence(tx, q);
  const { quoteFinalOfferStates } = await import("@shared/schema");
  const sending = await tx.select().from(quoteFinalOfferStates).where(and(eq(quoteFinalOfferStates.quoteId, q.id),
    inArray(quoteFinalOfferStates.deliveryState, ["sending", "review", "accepted"])));
  if (sending.some((s: any) => !(allowedSendingOfferId && s.offerRevisionId === allowedSendingOfferId && s.deliveryState === "sending")))
    fail("Resolve sent or unresolved customer delivery before changing sourcing");
  if (evidence.hasSentCommitment || evidence.hasFundsOrUncertainty || q.commercialConfirmedAt || ["sent", "confirmed", "completed", "cancelled"].includes(q.commercialStage))
    fail("Sent or paid obligations require controlled Commercial / Operations resolution");
  if (await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }) ||
    await tx.query.dispatchAssignments.findFirst({ where: and(eq(dispatchAssignments.quoteId, q.id), inArray(dispatchAssignments.status, ["proposed", "accepted"])) }))
    fail("Existing operational work requires Operations resolution");
}
export async function record(tx: any, q: any, kind: string, b: any, actorId: string, payloadHash: string, result: any, companyId?: string, membershipId?: string) {
  await setAuditActor(tx, actorId, "sourcing." + kind);
  const route = kind === "route" ? b.route : ["select", "fallback"].includes(kind) && !result.packet?.fulfillment ? "direct" :
    ["open_round", "select_bid"].includes(kind) ? "bidding" : null;
  await tx.update(quotes).set({ sourcingRequired: true, sourcingVersion: q.sourcingVersion + 1,
    ...(route ? { finalReview: { ...q.finalReview, sourcingRoute: route } } : {}) }).where(eq(quotes.id, q.id));
  const serialized = JSON.parse(JSON.stringify(result));
  await tx.insert(sourcingCommands).values({ quoteId: q.id, key: b.key, payloadHash, actorId, kind, result: serialized, companyId, membershipId });
  await tx.insert(quoteActivityLog).values({ quoteId: q.id, actionType: "sourcing." + kind, actorType: companyId ? "mover" : "admin", actorId,
    description: "Sourcing evidence recorded", metadata: { commitmentId: result.id, version: q.sourcingVersion + 1, companyId, membershipId, reason: b.reason || b.note || null,
      ...(kind === "route" ? { route: b.route, previousRoute: q.finalReview?.sourcingRoute || null,
        reviewVersion: q.quoteReviewVersion, commercialVersion: q.commercialVersion,
        authorityBasis: "platform-quote-administration:module-and-manage-or-wildcard", key: b.key } : {}),
      ...(result.confirmation ? { confirmation: result.confirmation } : {}) } });
  return serialized;
}
export async function selectDirect(quoteId: string, input: unknown, actorId: string, activeRole?: string | null) {
  const b = directSelectionInput.refine(b => +b.startsAt < +b.endsAt && +b.endsAt - +b.startsAt <= 7 * 86400000,
    "Select an ordered proposed service interval of at most seven days").parse(input);
  const payloadHash = hash({ b, actorId, kind: "select" });
  return db.transaction(async tx => {
    await (await import("./personnelCredentials")).lockAllocationEvidence(tx);
    await requireSourcingStaffAuthority(tx, actorId, b.fulfillment ? quoteId : undefined, activeRole);
    await requireSourcingCommandSchema(tx);
    const q = await lockedQuote(tx, quoteId);
    const previous = await replay(tx, q, b.key, payloadHash); if (previous) return previous;
    versions(q, b);
    if (!await directLaunchEnabled(tx)) fail("Direct allocation launch is disabled");
    const fulfillment = b.fulfillment ? await protectedDirectFulfillment(tx, q, b.fulfillment) : null;
    if (!fulfillment) { requireReview(q); await protect(tx, q); }
    if (fulfillment && (+b.startsAt !== +new Date(fulfillment.startsAt) || b.timezone !== fulfillment.timezone))
      fail("Preserve the frozen customer appointment and timezone; changes require protected Operations revision");
    const { sourcingRounds } = await import("@shared/schema");
    if (await tx.query.sourcingRounds.findFirst({ where: and(eq(sourcingRounds.quoteId, q.id), eq(sourcingRounds.current, true)) }))
      fail("Use the recorded bidding-to-direct fallback before direct selection");
    const old = await currentSourcing(tx, q.id);
    if (!fulfillment && q.finalReview?.sourcingRoute && q.finalReview.sourcingRoute !== "direct") fail("Choose the direct route before proposing direct terms");
    if (old?.status === "accepted") fail("Accepted partner terms require explicit Operations resolution; ordinary replacement is unavailable");
    if (old?.status === "pending") fail("Cancel the unresolved proposal with a reason before replacing it");
    if (b.startsAt >= b.endsAt || elapsedDateBlocks(b.startsAt) || elapsedDateBlocks(b.validUntil))
      fail("Supply an explicitly documented future validity and a valid proposed service window");
    try { new Intl.DateTimeFormat("en", { timeZone: b.timezone }); } catch { fail("A valid IANA timezone is required"); }
    if ((moneyMinor(b.compensation) ?? -1n) < 0n) fail("Document explicit partner compensation; do not infer customer price");
    const low = moneyMinor(q.estimatedCost), high = moneyMinor(q.estimatedCostHigh);
    if (low === null || high === null || low > high || !q.estimatedCurrency) fail("Review the preliminary low–high range and currency first");
    await lockPartnerParticipation(tx, b.moverProfileId);
    await assertPartnerEligibility(b.moverProfileId, "directAllocation", tx);
    await lockCompany(tx, b.moverProfileId);
    const { requireAllocationSchema } = await import("./personnelCredentials");
    await requireAllocationSchema(tx);
    const { quoteVehicleSelections } = await import("@shared/schema");
    const { selectedVehicleKey, vehicleJobKey, validateServiceVehicles, vehicleEvidenceKey } = await import("./serviceAllocation");
    const selected = await tx.query.quoteVehicleSelections.findFirst({ where: eq(quoteVehicleSelections.quoteId, quoteId) });
    const vehicleValidation = selected?.selection;
    if (!vehicleValidation || vehicleValidation.moverProfileId !== b.moverProfileId ||
      selectedVehicleKey(vehicleValidation.vehicleIds) !== selectedVehicleKey(b.vehicleIds) ||
      vehicleValidation.resourceKey !== await vehicleEvidenceKey(tx, b.vehicleIds) ||
      vehicleValidation.jobKey !== vehicleJobKey(q, b))
      fail("Operations must deliberately validate the exact company vehicles and service window before proposing terms");
    await validateServiceVehicles(tx, b, q, b.vehicleIds);
    const capacity = await requireDirectCapacity(tx, q, b);
    const clock = await tx.execute(sql`select clock_timestamp() as now`);
    if (elapsedDateBlocks(b.validUntil, new Date(String(clock.rows[0].now))) || elapsedDateBlocks(b.startsAt, new Date(String(clock.rows[0].now))))
      fail("Proposal expired while checking capacity; review the exact interval and validity");
    const job = await sourcingJob(tx, q);
    const partner = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, b.moverProfileId) });
    const packet = { ...job, capacity, vehicleValidation, ...(fulfillment ? { fulfillment } : {}),
      partner: { id: partner!.id, companyName: partner!.companyName, isInternal: partner!.isInternal } };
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
    await assertCompanyCommand(tx, companyId, { userId: actorId, companyId, membershipId, permission: "dispatch:manage" });
    const [member] = await tx.select({ membership: partnerCompanyMemberships, company: companies, profile: moverProfiles, user: users })
      .from(partnerCompanyMemberships).innerJoin(companies, eq(companies.id, partnerCompanyMemberships.companyId))
      .innerJoin(moverProfiles, eq(moverProfiles.id, partnerCompanyMemberships.companyId))
      .innerJoin(users, eq(users.id, partnerCompanyMemberships.userId))
      .where(and(eq(partnerCompanyMemberships.id, membershipId), eq(partnerCompanyMemberships.userId, actorId),
        eq(partnerCompanyMemberships.companyId, companyId))).for("share");
    if (!member || member.membership.status !== "active" || !member.user.isActive || !member.company.isActive ||
      !["partner", "both"].includes(member.company.classification) || !companyOperationalAccess(member.profile).allowed ||
      !companyPermission(member.membership.role, "dispatch:manage"))
      throw new SourcingError("Company response authority is no longer active", 403);
    // Check tenant before returning any saved response.
    const c = await tx.query.sourcingCommitments.findFirst({ where: and(
      eq(sourcingCommitments.id, b.commitmentId), eq(sourcingCommitments.quoteId, q.id), eq(sourcingCommitments.moverProfileId, companyId)) });
    if (!c) throw new SourcingError("Proposal not found", 404);
    await requireSourcingCommandSchema(tx);
    // Restrictions apply to every new response, including declines. Retained
    // receipts do not grant a company whose eligibility was removed authority.
    await assertPartnerEligibility(companyId, c.method === "bidding" ? "bidding" : "directAllocation", tx);
    const previous = await replay(tx, q, b.key, payloadHash); if (previous) return previous;
    versions(q, b);
    if (!c.current || c.status !== "pending") fail("Proposal is no longer awaiting a response");
    const fulfillment = c.packet?.fulfillment;
    if (fulfillment) await protectedDirectFulfillment(tx, q, fulfillment);
    if ((!fulfillment && (q.workflowMode !== "dispatch" || q.isPartial || q.commercialStage !== "under_review" ||
      normalizeQuoteStage(q.workflowStatus) !== QUOTE_STAGE.UNDER_REVIEW ||
      elapsedDateBlocks(c.validUntil))) || elapsedDateBlocks(c.startsAt) || elapsedDateBlocks(c.validUntil) ||
      c.jobHash !== hash(await sourcingJob(tx, q)))
      fail("Proposal expired or job changed. Ask Commercial for a new proposal.");
    if (!fulfillment) await protect(tx, q);
    if (b.response === "accepted") {
      if (c.method === "direct" && !await directLaunchEnabled(tx)) fail("Direct allocation launch is disabled");
      if (c.method === "bidding" && !await (await import("./sourcingBidding")).biddingLaunchEnabled(tx))
        fail("New bidding is independently disabled");
      await lockCompany(tx, companyId);
      await requireDirectCapacity(tx, q, c);
      await lockPartnerParticipation(tx, companyId);
      await assertPartnerEligibility(companyId, c.method === "bidding" ? "bidding" : "directAllocation", tx);
      if (c.method === "bidding") {
        const { selectedBidIssue } = await import("./sourcingBidding");
        if (await selectedBidIssue(tx, q, c)) fail("Selected bid changed or expired; Commercial must resolve it");
      }
    }
    const clock = await tx.execute(sql`select clock_timestamp() as now`);
    const responseTime = new Date(String(clock.rows[0].now));
    if (elapsedDateBlocks(c.validUntil, responseTime) || elapsedDateBlocks(c.startsAt, responseTime)) fail("Proposal expired while checking capacity; ask Commercial to resolve it");
    const [result] = await tx.update(sourcingCommitments).set({ status: b.response, respondedBy: actorId,
      membershipId, responseNote: b.note || null, respondedAt: new Date() }).where(eq(sourcingCommitments.id, c.id)).returning();
    return record(tx, q, "respond", b, actorId, payloadHash, result, companyId, membershipId);
  });
}
export async function cancelDirect(quoteId: string, input: unknown, actorId: string, activeRole?: string | null) {
  const b = sourcingCancelInput.parse(input), payloadHash = hash({ b, actorId, kind: "cancel" });
  return db.transaction(async tx => {
    await requireSourcingCommandSchema(tx);
    const q = await lockedQuote(tx, quoteId);
    const current = await currentSourcing(tx, q.id);
    await requireSourcingStaffAuthority(tx, actorId, current?.packet?.fulfillment ? quoteId : undefined, activeRole);
    const previous = await replay(tx, q, b.key, payloadHash); if (previous) return previous;
    versions(q, b);
    const c = await currentSourcing(tx, q.id);
    if (c?.packet?.fulfillment) await protectedDirectFulfillment(tx, q, c.packet.fulfillment);
    else await protect(tx, q);
    if (!c || c.id !== b.commitmentId || c.status !== "pending") fail("Only unresolved, unaccepted proposals can be cancelled");
    const [result] = await tx.update(sourcingCommitments).set({ status: "cancelled" }).where(eq(sourcingCommitments.id, c.id)).returning();
    return record(tx, q, "cancel", b, actorId, payloadHash, result);
  });
}

/** Under the commercial quote lock, after funds and offer retirement checks.
 * Uses the same one-way retirement as cancel/fallback. Never erases bid packets,
 * accepted partner terms or operational reservations, and never sends notices. */
export async function sourcingRetirementBlocked(tx: any, q: any) {
  const commitments = await tx.select().from(sourcingCommitments).where(and(
    eq(sourcingCommitments.quoteId, q.id), eq(sourcingCommitments.current, true)));
  const assignments = await tx.select().from(dispatchAssignments).where(and(
    eq(dispatchAssignments.quoteId, q.id), inArray(dispatchAssignments.status, ["proposed", "accepted"])));
  return commitments.some((c: any) => c.status === "accepted") || assignments.length > 0;
}
export async function retireUnacceptedSourcingForLoss(tx: any, q: any, actorId: string | null, reason: "loss" | "requote" = "loss") {
  if (await sourcingRetirementBlocked(tx, q))
    fail(`Accepted sourcing or live assignments require Operations reconciliation before ${reason === "requote" ? "returning to review" : "Lost"}`);
  const commitments = await tx.select().from(sourcingCommitments).where(and(
    eq(sourcingCommitments.quoteId, q.id), eq(sourcingCommitments.current, true)));
  const rounds = await tx.select().from(sourcingRounds).where(and(eq(sourcingRounds.quoteId, q.id), eq(sourcingRounds.current, true)));
  for (const c of commitments) await tx.update(sourcingCommitments).set({
    current: false, ...(c.status === "pending" ? { status: "cancelled" } : {}),
  }).where(eq(sourcingCommitments.id, c.id));
  for (const r of rounds) {
    await tx.update(quoteInvitations).set({ status: "withdrawn" }).where(eq(quoteInvitations.roundId, r.id));
    await tx.update(sourcingRounds).set({ current: false, status: "closed", closedAt: r.closedAt || new Date(),
      fallbackReason: reason === "requote" ? "commercial_requote" : "commercial_loss" }).where(eq(sourcingRounds.id, r.id));
  }
  if (commitments.length || rounds.length) await tx.insert(quoteActivityLog).values({
    quoteId: q.id, actorId, actorType: actorId ? "admin" : "automation", actionType: reason === "requote" ? "sourcing.requote_retired" : "sourcing.loss_retired",
    description: `Unaccepted sourcing retired on ${reason}; bid history retained`,
    metadata: { commitmentIds: commitments.map((c: any) => c.id), roundIds: rounds.map((r: any) => r.id) },
  });
}
/** Shared preliminary capacity contract. The historical name is retained for
 * direct-allocation callers; bidding always checks its own participation method. */
export async function requireDirectCapacity(tx: any, q: any, c: any) {
  const capacity = await assessPartnerCapacity({ companyId: c.moverProfileId, quoteId: q.id,
     from: new Date(c.startsAt), to: new Date(c.endsAt), method: c.method === "bidding" ? "bidding" : "directAllocation",
     vehicleIds: c.vehicleIds || c.packet?.vehicleValidation?.vehicleIds, crewIds: c.crewIds,
     vehicleOnly: true,
    excludeAssignmentId: c.excludeAssignmentId }, tx);
  if (capacity.quoteSuitability.state !== "ready")
    fail(`Review preliminary capacity (${capacity.quoteSuitability.state}): ${[...new Set(capacity.quoteSuitability.reasons.map(r => r.code))].join(", ")}${capacity.sizeFit?.state === "not_fit" ? ` (${describeSizeFit(capacity.sizeFit)})` : ""}. Review quote requirements or ask Operations to resolve resources, schedules and buffers.`);
  return commercialCapacityView(capacity);
}
export async function sourcingIssue(tx: any, q: any, c: any, readOnly = false, capacityCheck = true) {
  if (!c) return "missing_selection";
  if (elapsedDateBlocks(c.validUntil) || elapsedDateBlocks(c.startsAt)) return "expired";
  if (["declined", "cancelled"].includes(c.status)) return c.status;
  // Customer pricing/checklist saves advance reviewVersion, but cannot retire
  // unchanged partner obligations. The whitelisted job hash is the scope authority.
  if (c.jobHash !== hash(await sourcingJob(tx, q))) return "job_changed";
  try { await (readOnly ? inspectPartnerEligibility : assertPartnerEligibility)(
    c.moverProfileId, c.method === "bidding" ? "bidding" : "directAllocation", tx); }
  catch (error) {
    if (!(error instanceof PartnerParticipationError) || error.code !== "PARTNER_INELIGIBLE") throw error;
    return "partner_ineligible";
  }
  if (c.method === "bidding") {
    const { selectedBidIssue } = await import("./sourcingBidding");
    if (await selectedBidIssue(tx, q, c)) return "bid_changed";
  }
  if (capacityCheck) {
    // Once resources are reserved, their own occupation is not a new conflict.
    // Dispatch/promotion validate that assignment's exact resources separately.
    const assignment = await tx.query.dispatchAssignments.findFirst({ where: and(
      eq(dispatchAssignments.quoteId, q.id), eq(dispatchAssignments.sourcingCommitmentId, c.id),
      inArray(dispatchAssignments.status, ["proposed", "accepted"])) });
    if (!assignment) {
      const capacity = await assessPartnerCapacity({ companyId: c.moverProfileId, quoteId: q.id,
        from: new Date(c.startsAt), to: new Date(c.endsAt), method: c.method === "bidding" ? "bidding" : "directAllocation",
        vehicleIds: c.packet?.vehicleValidation?.vehicleIds, vehicleOnly: true }, tx);
      if (capacity.quoteSuitability.state !== "ready") return `capacity_${capacity.quoteSuitability.state}`;
    }
  }
  return null;
}
/** Gate only new/cohort sourcing. Sent offers retain their immutable financial authority. */
export async function requireSourcingForOffer(tx: any, q: any, expectedId?: string, manualId?: string, offerId?: string) {
  if (!q.sourcingRequired) return null;
  if (q.finalReview?.sourcingRoute === "manual") {
    const { currentManualSourcing } = await import("./manualSourcing");
    if (expectedId || !await currentManualSourcing(tx, q, manualId, offerId))
      fail("Manual route selection is not a send authorization; separate audited confirmation is required for this exact agreement");
    await protect(tx, q, offerId);
    return null;
  }
  if (manualId) fail("Manual authority belongs to another sourcing route");
  const c = await currentSourcing(tx, q.id);
  if (c && tx !== db) await lockPartnerParticipation(tx, c.moverProfileId);
  if (c && tx !== db) await lockCompany(tx, c.moverProfileId);
  const issue = await sourcingIssue(tx, q, c);
  if (issue || !c || c.status !== "accepted") fail(`Resolve partner sourcing before preparing/sending: ${issue || "partner_acceptance_pending"}`);
  if (expectedId && c.id !== expectedId) fail("Prepared offer references another selection. Prepare a new revision.");
  return c;
}
export async function sourcingSummary(quoteId: string, actorId?: string) {
  const q = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!q) throw new SourcingError("Quote not found", 404);
  const current = await currentSourcing(db, quoteId);
  const { currentRound } = await import("./sourcingBidding");
  const round = await currentRound(db, quoteId);
  const roundState = round ? round.status === "open" && round.deadline > new Date() ? "awaiting_bids" : "needs_action" : null;
  const participationReady = await partnerParticipationSchemaReady(db);
  const manual = q.finalReview?.sourcingRoute === "manual"
    ? await (await import("./manualSourcing")).currentManualSourcing(db, q).catch((error: unknown) => {
      if (error instanceof SourcingError) return null;
      throw error;
    }) : null;
  const issue = current ? !participationReady ? "participation_setup_required" : await sourcingIssue(db, q, current, true) : manual ? null :
    !current && q.finalReview?.sourcingRoute === "manual" ? "manual_confirmation_required" : await sourcingIssue(db, q, current, true);
  const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) });
  const reservation = service ? await (await import("./paidServiceReservations")).currentPaidReservation(db, service) : null;
  const secured = reservation?.status === "confirmed";
  const draft = q.finalReview?.preparationDraft;
  const priceReady = (moneyMinor(draft?.amount) ?? 0n) > 0n && /^[A-Z]{3}$/.test(draft?.currency || "");
  const confirmations = await db.select({ result: sourcingCommands.result }).from(sourcingCommands).where(
    and(eq(sourcingCommands.quoteId, quoteId), eq(sourcingCommands.kind, "internal_confirm")));
  const confirmationById = new Map(confirmations.map(({ result }) => [result.id, result.confirmation]));
  const receipt = current && confirmationById.get(current.id);
  const enabled = await directLaunchEnabled();
  const { biddingLaunchEnabled } = await import("./sourcingBidding");
  const biddingEnabled = await biddingLaunchEnabled(db);
  const route = q.finalReview?.sourcingRoute === "manual" ? "manual" : round ? "bidding" : current?.method || q.finalReview?.sourcingRoute || null;
  const cityReview = await routeCityReview(db, q).catch(() => ({ pickup: { issue: "unavailable" } }));
  const staffAuthority = !!actorId && await internalConfirmationAuthority(actorId);
  let fulfillment = null;
  let fulfillmentBlocker: string | null = null;
  if (q.commercialStage === "confirmed" && q.finalReview?.sourcingRoute === "manual") {
    try { fulfillment = await protectedDirectFulfillment(db, q); }
    catch (error) { if (!(error instanceof SourcingError)) throw error; fulfillmentBlocker = error.message; }
  }
  let protectedReason: string | null = null;
  try { await protect(db, q); } catch (error) {
    if (!(error instanceof SourcingError)) throw error;
    protectedReason = error.message;
  }
  const obligationsReady = await biddingSchemaReady(db, true);
  const moverRouteBlocker = !obligationsReady ? "Sourcing obligations and database guards could not be verified; review required." : protectedReason || (round ? "Use the reasoned bidding-to-direct fallback to retire invitations" :
    current && !["declined", "cancelled"].includes(current.status) ? "Resolve existing partner terms before changing route; accepted obligations require Operations" : null);
  const manualBlocker = await (await import("./manualSourcing")).manualRouteBlocker(db, q);
  const routeBlocker = manualBlocker && moverRouteBlocker ? manualBlocker : null;
  const readiness = [
    ...(!priceReady ? ["missing_customer_price"] : []),
    ...(issue ? [issue] : []),
    ...(route !== "manual" && current && current.status !== "accepted" ? ["partner_acceptance_pending"] : []),
    ...(route !== "manual" && !enabled && !round ? ["direct_setup_disabled"] : []),
  ];
  return { enabled, required: q.sourcingRequired, version: q.sourcingVersion,
    route, fulfillment, fulfillmentBlocker,
    requestedSchedule: requestedAgreementSchedule(q, "timezone" in cityReview.pickup ? cityReview.pickup.timezone || "" : ""),
    finalAppointment: q.finalReview?.guidedPriceEvidence?.appointmentInstant ? {
      instant: q.finalReview.guidedPriceEvidence.appointmentInstant, timezone: draft?.serviceTimezone || null,
    } : null,
    routeChoice: { canSelect: staffAuthority && q.workflowMode === "dispatch" && !q.isPartial &&
      q.commercialStage === "under_review" && normalizeQuoteStage(q.workflowStatus) === QUOTE_STAGE.UNDER_REVIEW,
      canChange: !routeBlocker && staffAuthority && q.workflowMode === "dispatch" && !q.isPartial &&
      q.commercialStage === "under_review" && normalizeQuoteStage(q.workflowStatus) === QUOTE_STAGE.UNDER_REVIEW, blocker: routeBlocker,
      blockers: { manual: manualBlocker, direct: moverRouteBlocker || (!participationReady ? "participation_setup_required" : !enabled ? "direct_setup_disabled" : null),
        bidding: moverRouteBlocker || (!participationReady ? "participation_setup_required" : !biddingEnabled ? "bidding_setup_disabled" : null) } },
    canConfirmInternal: staffAuthority,
    customerPrice: priceReady ? { amount: draft.amount, currency: draft.currency } : null, readiness,
    reviewVersion: q.quoteReviewVersion, commercialVersion: q.commercialVersion,
    editable: !!fulfillment || q.commercialStage === "under_review" && normalizeQuoteStage(q.workflowStatus) === QUOTE_STAGE.UNDER_REVIEW,
    current: current && !(route === "manual" && ["declined", "cancelled"].includes(current.status))
      ? { ...current, ...(receipt ? { confirmation: receipt } : {}) } : null,
    activeRoundId: round?.id || null, issue: secured || (!current && round) ? null : issue, holdsEnabled: false, resourceReadiness: secured ? "confirmed" : service ? "pending_operations" : "not_reserved",
    service: service ? { id: service.id, assignmentId: service.assignmentId, stage: service.stage } : null,
    state: secured ? "secured" : manual ? "mover_pending" : !current ? roundState || "not_started" : issue ? "needs_action" : current.status === "accepted" ? "selected" : "direct_pending",
    history: (await db.select().from(sourcingCommitments).where(eq(sourcingCommitments.quoteId, quoteId))
      .orderBy(desc(sourcingCommitments.version))).map(item => ({ ...item,
        ...(confirmationById.has(item.id) ? { confirmation: confirmationById.get(item.id) } : {}) })) };
}
