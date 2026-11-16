import { assertCompanyCommand } from "../companyCommandAuthority";
import { elapsedDateBlocks, historicalCatchup } from "@shared/historicalQuotation";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { biddingSchemaReady } from "./biddingSchemaReadiness";
import { quotes, sourcingRounds, quoteInvitations, quoteBids, sourcingCommitments,
  moverProfiles, partnerCompanyMemberships, companies, users, quoteServices, quoteAddOns,
  services, addOns } from "@shared/schema";
import { companyPermission } from "../companyAuthorization";
import { moneyMinor } from "@shared/quoteLifecycle";
import { finalReviewContext } from "./finalOffers";
import { lockPartnerParticipation, assertPartnerEligibility, inspectPartnerEligibility, PartnerParticipationError } from "./partnerParticipation";
import { mailboxStatus } from "./supportMailboxControl";
import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { DefinitiveRejection } from "./durableDelivery";
import { setAuditActor } from "./quoteLifecycle";
import { emailFrame } from "./emailPresentation";
import { requireSpanish, SpanishContentError } from "./communicationLanguage";
import { normalizeQuoteStage, QUOTE_STAGE } from "@shared/workflowStages";
import { biddingContractInput } from "@shared/sourcingSchema";
import { requestedAgreementSchedule } from "@shared/reviewPreparation";
import { routeCityReview } from "./routeCityReview";
import { assessPartnerCapacity } from "./partnerCapacity";
import { commercialCapacityView } from "@shared/partnerCapacity";
import { lockCompany } from "./vehicleAvailability";
import { SourcingError, commandFields, directSelectionInput, sourcingHash as hash, lockedQuote,
  versions, protect, replay, record, sourcingJob, currentSourcing, requireSourcingStaffAuthority, requireDirectCapacity } from "./quoteSourcing";

function fail(message: string): never { throw new SourcingError(message); }
const zone = (v: string) => { try { new Intl.DateTimeFormat("en", { timeZone: v }); } catch { fail("Valid IANA timezone required"); } };
export const roundInput = z.object({
  ...commandFields, expectedJobHash: z.string().min(1),
  partnerIds: z.array(z.string().min(1)).min(1).max(100),
  deadline: z.coerce.date(), timezone: z.string().min(1),
  ...biddingContractInput.shape,
}).strict();
export const roundCommand = z.object({ ...commandFields, roundId: z.string().min(1) }).strict();
export const fallbackInput = roundCommand.extend({
  reasonType: z.enum(["no_bids", "other"]), reason: z.string().trim().min(1).max(2000),
}).strict();
export const bidResponseInput = z.object({
  key: commandFields.key, roundId: z.string().min(1), expectedCompanyId: z.string().min(1),
  expectedJobHash: z.string().min(1),
  expectedBidVersion: z.number().int().nonnegative(),
  action: z.enum(["submit", "withdraw", "decline"]),
  amount: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  terms: z.string().trim().min(1).max(6000).optional(),
  amountBasis: z.string().trim().min(1).max(2000).optional(),
  startsAt: z.coerce.date().optional(), endsAt: z.coerce.date().optional(),
  timezone: z.string().min(1).optional(), validUntil: z.coerce.date().optional(),
  validityEvidence: z.string().trim().min(1).max(2000).optional(),
  requiredServicesAccepted: z.literal(true).optional(),
  crewSize: z.number().int().min(1).max(200).optional(),
  vehiclesNeeded: z.number().int().min(1).max(100).optional(),
  estimatedHours: z.number().positive().max(1000).optional(),
  vehicleInformation: z.string().trim().max(4000).optional(),
  exceptions: z.string().trim().max(4000).optional(),
}).strict();
export const bidSelectionInput = directSelectionInput.omit({ moverProfileId: true, fulfillment: true, vehicleIds: true }).extend({
  roundId: z.string().min(1), bidId: z.string().min(1), expectedBidVersion: z.number().int().positive(),
}).strict();

export async function biddingLaunchEnabled(tx: any = db) {
  if (!await biddingSchemaReady(tx)) return false;
  const { sourcingLaunch } = await import("@shared/schema");
  const row = await tx.query.sourcingLaunch.findFirst({ where: eq(sourcingLaunch.id, "bidding") });
  return row?.biddingEnabled === true && !!row.reviewedBy && !!row.evidenceReference;
}
async function requireBiddingCommand(tx: any) {
  if (!await biddingSchemaReady(tx))
    throw new SourcingError("Bidding schema and database guards are unavailable; historical quotes remain readable.", 503);
  const { sourcingLaunch } = await import("@shared/schema");
  const row = await tx.query.sourcingLaunch.findFirst({ where: eq(sourcingLaunch.id, "bidding") });
  if (row?.biddingEnabled !== true || !row.reviewedBy || !row.evidenceReference)
    fail("New bidding is independently disabled");
}
export async function currentRound(tx: any, quoteId: string) {
  return tx.query.sourcingRounds.findFirst({ where: and(eq(sourcingRounds.quoteId, quoteId), eq(sourcingRounds.current, true)) });
}
async function nowAtDatabase(tx: any): Promise<Date> {
  const result = await tx.execute(sql`select clock_timestamp() as now`);
  return new Date(result.rows[0].now);
}
export async function closeDueRound(tx: any, r: any) {
  const now = await nowAtDatabase(tx);
  if (r?.status === "open" && elapsedDateBlocks(r.deadline, now)) {
    await requireBiddingCommand(tx);
    const [closed] = await tx.update(sourcingRounds).set({ status: "closed", closedAt: now })
      .where(and(eq(sourcingRounds.id, r.id), eq(sourcingRounds.status, "open"))).returning();
    return closed || r;
  }
  return r;
}
async function matchingRound(tx: any, q: any, id: string) {
  const r = await currentRound(tx, q.id);
  if (!r || r.id !== id) fail("Round was replaced or switched to direct allocation");
  return closeDueRound(tx, r);
}
async function roundCurrent(tx: any, q: any, r: any) {
  if (!r.packet?.proposedInterval || !r.packet?.biddingTerms)
    fail("Historical round requires a new reviewed interval and explicit bidding terms; use reasoned fallback");
  if (r.jobHash !== hash(await sourcingJob(tx, q)))
    fail("Reviewed job or preliminary range changed; resolve the round");
}
function reviewStage(q: any) {
  if (q.workflowMode !== "dispatch" || q.isPartial || q.commercialStage !== "under_review" ||
      normalizeQuoteStage(q.workflowStatus) !== QUOTE_STAGE.UNDER_REVIEW)
    fail("Open the submitted dispatch quote in Review first");
}
/** Names belong to the invitation preview, not a changed shared sourcing hash:
 * adding disclosure labels must not invalidate accepted historical obligations. */
async function biddingPacket(tx: any, q: any) {
  const job = await sourcingJob(tx, q);
  const serviceRows = await tx.select({ serviceId: quoteServices.serviceId, name: services.name, nameEs: services.nameEs })
    .from(quoteServices).leftJoin(services, eq(services.id, quoteServices.serviceId))
    .where(eq(quoteServices.quoteId, q.id)).orderBy(quoteServices.serviceId);
  const addOnRows = await tx.select({ addOnId: quoteAddOns.addOnId, name: addOns.name, nameEs: addOns.nameEs })
    .from(quoteAddOns).leftJoin(addOns, eq(addOns.id, quoteAddOns.addOnId))
    .where(eq(quoteAddOns.quoteId, q.id)).orderBy(quoteAddOns.addOnId);
  return { job, packet: { ...job, services: serviceRows, addOns: addOnRows } };
}
export async function biddingPreview(quoteId: string) {
  return db.transaction(async tx => {
    const q = await lockedQuote(tx, quoteId);
    const { packet } = await biddingPacket(tx, q);
    const c = await finalReviewContext(tx, q);
    const city = await routeCityReview(tx, q);
    return { packet, jobHash: hash(packet), ready: !c.missing.length && c.calculated,
      requestedSchedule: requestedAgreementSchedule(q, "timezone" in city.pickup ? city.pickup.timezone || "" : ""),
      missing: c.missing };
  });
}
export async function openRound(quoteId: string, input: unknown, actorId: string) {
  const b = roundInput.parse(input), payloadHash = hash({ b, actorId, kind: "open_round" });
  return db.transaction(async tx => {
    await requireSourcingStaffAuthority(tx, actorId);
    await requireBiddingCommand(tx);
    const q = await lockedQuote(tx, quoteId);
    const prior = await replay(tx, q, b.key, payloadHash); if (prior) return prior;
    versions(q, b); reviewStage(q); await protect(tx, q);
    if (!await biddingLaunchEnabled(tx)) fail("New bidding is independently disabled");
    if (await currentRound(tx, q.id) || await currentSourcing(tx, q.id)) fail("Resolve existing sourcing before opening a round");
    if (q.finalReview?.sourcingRoute && q.finalReview.sourcingRoute !== "bidding") fail("Choose bidding before opening a round");
    const now = await nowAtDatabase(tx);
    zone(b.timezone);
    zone(b.serviceTimezone);
    if (b.deadline <= now) fail("Las nuevas propuestas requieren una convocatoria con fecha límite vigente; la fecha del servicio puede ser histórica.");
    if ((!historicalCatchup.enabled && b.startsAt <= b.deadline) || b.startsAt >= b.endsAt || +b.endsAt - +b.startsAt > 7 * 86400000 ||
        b.bidValidUntil <= b.deadline)
      fail("Review an exact future service interval of at most seven days and explicit bid validity after the deadline; no default duration is approved");
    const c = await finalReviewContext(tx, q);
    if (c.missing.length || !c.calculated)
      fail("Saved job or range is incomplete or stale; save the complete current job and applicable preliminary low–high range first");
    const low = moneyMinor(q.estimatedCost), high = moneyMinor(q.estimatedCostHigh);
    if (low === null || high === null || low > high || !q.estimatedCurrency) fail("Review both preliminary range endpoints and currency");
    const reviewed = c.estimateEvidence?.applicability.range;
    if (!reviewed || low !== moneyMinor(reviewed.low) || high !== moneyMinor(reviewed.high) ||
        q.estimatedCurrency !== reviewed.currency)
      fail("Validate the current preliminary range against the approved estimate");
    const { job, packet: disclosure } = await biddingPacket(tx, q);
    if (hash(disclosure) !== b.expectedJobHash) fail("Invitation preview is stale; review the exact job again");
    const packet = { ...disclosure, proposedInterval: { startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString(), timezone: b.serviceTimezone },
      biddingTerms: { terms: b.invitationTerms, validUntil: b.bidValidUntil.toISOString(), validityEvidence: b.validityEvidence } };
    if (new Set(b.partnerIds).size !== b.partnerIds.length) fail("Choose distinct partners");
    const capacities = new Map();
    for (const id of [...b.partnerIds].sort()) {
      await lockPartnerParticipation(tx, id); await assertPartnerEligibility(id, "bidding", tx);
      await lockCompany(tx, id);
      capacities.set(id, await requireDirectCapacity(tx, q, { moverProfileId: id, startsAt: b.startsAt, endsAt: b.endsAt, method: "bidding" }));
    }
    if (elapsedDateBlocks(b.deadline, await nowAtDatabase(tx))) fail("Deadline passed while checking invitees; review a new deadline");
    const [r] = await tx.insert(sourcingRounds).values({
      quoteId, reviewVersion: q.quoteReviewVersion, jobHash: hash(job), packet,
      deadline: b.deadline, timezone: b.timezone, openedBy: actorId,
    }).returning();
    const mailbox = await mailboxStatus();
    // Suppressed identities are permanent; later credentials/activation never replay them.
    const delivery = mailbox.sendReady && mailbox.transactionalPolicy === "allow" ? "queued" : "suppressed";
    for (const moverProfileId of b.partnerIds) {
      const partner = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, moverProfileId) });
      const recipient = partner!.businessEmail;
      let body = "", contentError: string | undefined;
      try { body = invitationMessage(r); }
      catch (error) {
        if (!(error instanceof SpanishContentError)) throw error;
        contentError = error.message;
      }
      await tx.insert(quoteInvitations).values({
        quoteId, roundId: r.id, moverProfileId, invitedBy: actorId, dueAt: b.deadline,
        quotedAmount: null, quotedCurrency: q.estimatedCurrency,
        emailStatus: recipient && !contentError ? delivery : "suppressed",
        deliveryEvidence: { recipient, language: "es", communicationVersion: 2, reason: recipient ? mailbox.reason : "missing_recipient",
          subject: `${String(q.quoteNumber || q.id).replace(/[\r\n]/g, " ")} — Invitación a licitar`,
          body, contentError, jobHash: r.jobHash, capacity: capacities.get(moverProfileId) },
      });
    }
    return record(tx, q, "open_round", b, actorId, payloadHash, r);
  });
}
const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export function invitationMessage(r: any) {
  const range = r.packet.preliminaryRange;
  return emailFrame(`<h1 style="color:#4E2069">Invitación a licitar</h1><p>${escape(r.packet.quote.quoteNumber || r.quoteId)}</p>
    <p>${escape(range.low)} – ${escape(range.high)} ${escape(range.currency)}</p>
    <p>Rango preliminar de referencia; no es oferta final, límite de propuesta ni pago prometido.</p>
    <p>${escape(r.packet.quote.fromAddress)} → ${escape(r.packet.quote.toAddress)}</p>
    <p>Servicio: ${escape(r.packet.quote.moveDate)} · ${escape(r.packet.details?.agreedHours)}</p>
    <p>Intervalo propuesto: ${escape(r.packet.proposedInterval?.startsAt)} — ${escape(r.packet.proposedInterval?.endsAt)} · ${escape(r.packet.proposedInterval?.timezone)}</p>
    <p>Términos: ${escape(r.packet.biddingTerms?.terms)} · Vigencia requerida: ${escape(r.packet.biddingTerms?.validUntil)}</p>
    <p>${escape(r.packet.biddingTerms?.validityEvidence)}</p>
    <p>Inventario: ${(r.packet.inventory || []).map((i: any) => `${escape(i.quantity)} × ${escape(i.itemName)}`).join("; ")}</p>
    <p>Servicios requeridos: ${(r.packet.services || []).map((s: any) => escape(requireSpanish(s.nameEs, "nombre del servicio"))).join("; ")}</p>
    <p>Adicionales: ${[...(r.packet.addOns || []), ...(r.packet.ancillarySelections || [])].map((s: any) => escape(requireSpanish(s.nameEs, "nombre del adicional"))).join("; ")}</p>
    <p>${escape(r.packet.details?.specialRequirements)}</p>
    <p>${escape(new Date(r.deadline).toISOString())} · ${escape(r.timezone)}</p>
    <p>Consulta el trabajo revisado en tu cuenta de Mover.</p>`);
}
export async function closeRound(quoteId: string, input: unknown, actorId: string) {
  const b = roundCommand.parse(input), payloadHash = hash({ b, actorId, kind: "close_round" });
  return db.transaction(async tx => {
    await requireSourcingStaffAuthority(tx, actorId);
    await requireBiddingCommand(tx);
    const q = await lockedQuote(tx, quoteId);
    const prior = await replay(tx, q, b.key, payloadHash); if (prior) return prior;
    versions(q, b);
    const r = await matchingRound(tx, q, b.roundId);
    if (r.status !== "closed") fail("Bidding cannot close before the explicit deadline");
    return record(tx, q, "close_round", b, actorId, payloadHash, r);
  });
}
async function partnerAuthority(tx: any, actorId: string, companyId: string, membershipId: string) {
  await assertCompanyCommand(tx, companyId, { userId: actorId, companyId, membershipId, permission: "dispatch:manage" });
  const [row] = await tx.select({ m: partnerCompanyMemberships, c: companies, u: users })
    .from(partnerCompanyMemberships).innerJoin(companies, eq(companies.id, partnerCompanyMemberships.companyId))
    .innerJoin(users, eq(users.id, partnerCompanyMemberships.userId))
    .where(and(eq(partnerCompanyMemberships.id, membershipId), eq(partnerCompanyMemberships.userId, actorId),
      eq(partnerCompanyMemberships.companyId, companyId))).for("share");
  if (!row || row.m.status !== "active" || !row.c.isActive || !row.u.isActive ||
    !["partner", "both"].includes(row.c.classification) || !companyPermission(row.m.role, "dispatch:manage"))
    throw new SourcingError("Active company bidding authority required", 403);
}
export async function respondBid(quoteId: string, input: unknown, actorId: string, companyId: string, membershipId: string) {
  const b = bidResponseInput.parse(input);
  if (b.expectedCompanyId !== companyId) throw new SourcingError("Company changed; reopen invitation", 403);
  const payloadHash = hash({ b, actorId, companyId, membershipId, kind: "bid_response" });
  return db.transaction(async tx => {
    await requireBiddingCommand(tx);
    const q = await lockedQuote(tx, quoteId);
    await lockPartnerParticipation(tx, companyId);
    await partnerAuthority(tx, actorId, companyId, membershipId);
    const invitation = await tx.query.quoteInvitations.findFirst({ where: and(eq(quoteInvitations.quoteId, quoteId),
      eq(quoteInvitations.roundId, b.roundId), eq(quoteInvitations.moverProfileId, companyId)) });
    if (!invitation) throw new SourcingError("Invitation not found", 404);
    await assertPartnerEligibility(companyId, "bidding", tx);
    const prior = await replay(tx, q, b.key, payloadHash); if (prior) return prior;
    const r = await matchingRound(tx, q, b.roundId);
    if (r.status !== "open" || elapsedDateBlocks(r.deadline, await nowAtDatabase(tx)) || invitation.status === "withdrawn")
      fail("Round closed or invitation withdrawn; no bid writes permitted");
    reviewStage(q); await protect(tx, q); await roundCurrent(tx, q, r);
    if (b.expectedJobHash !== r.jobHash) fail("Invitation job revision changed");
    await lockPartnerParticipation(tx, companyId); await assertPartnerEligibility(companyId, "bidding", tx);
    if (elapsedDateBlocks(r.deadline, await nowAtDatabase(tx))) fail("Deadline passed while waiting; bidding is closed");
    const old = await tx.query.quoteBids.findFirst({ where: and(eq(quoteBids.roundId, r.id), eq(quoteBids.moverProfileId, companyId)) });
    await setAuditActor(tx, actorId, "sourcing.bid_response");
    if ((old?.bidTerms?.version || 0) !== b.expectedBidVersion) fail("Bid changed; reload before editing");
    let result: any = invitation;
    if (b.action === "submit") {
      if (!b.amount || !b.currency || !b.terms || !b.amountBasis || !b.startsAt || !b.endsAt ||
        !b.timezone || !b.validUntil || !b.validityEvidence || !b.requiredServicesAccepted)
        fail("Explicit amount basis, terms, service window, validity evidence and scope acknowledgment required");
      zone(b.timezone!);
      if (elapsedDateBlocks(b.startsAt!) || b.startsAt! >= b.endsAt! || b.validUntil! <= r.deadline ||
        b.currency !== r.packet.preliminaryRange.currency) fail("Invalid bid currency, service window or validity");
      const { serviceDayProblem } = await import("@shared/reviewPreparation");
      const problem = serviceDayProblem(q, b.startsAt!, b.timezone!);
      if (problem) fail(problem);
      const interval = r.packet.proposedInterval, policy = r.packet.biddingTerms;
      if (+b.startsAt! !== +new Date(interval.startsAt) || +b.endsAt! !== +new Date(interval.endsAt) ||
          b.timezone !== interval.timezone || b.validUntil! < new Date(policy.validUntil))
        fail("Preserve the reviewed invitation interval, timezone and required bid validity");
      await lockCompany(tx, companyId);
      const capacity = await requireDirectCapacity(tx, q, { moverProfileId: companyId, startsAt: b.startsAt, endsAt: b.endsAt, method: "bidding" });
      const values = { amount: b.amount!, currency: b.currency!, status: "submitted", submittedAt: new Date(),
        crewSize: b.crewSize ?? null, vehiclesNeeded: b.vehiclesNeeded ?? null, estimatedHours: b.estimatedHours ?? null,
        availabilityStart: b.startsAt!, availabilityEnd: b.endsAt!, validUntil: b.validUntil!,
        bidTerms: { version: b.expectedBidVersion + 1, terms: b.terms, amountBasis: b.amountBasis, timezone: b.timezone,
          ...(b.crewSize !== undefined ? { crewSize: b.crewSize } : {}),
          ...(b.vehiclesNeeded !== undefined ? { vehiclesNeeded: b.vehiclesNeeded } : {}),
          ...(b.estimatedHours !== undefined ? { estimatedHours: b.estimatedHours } : {}),
          ...(b.vehicleInformation !== undefined ? { vehicleInformation: b.vehicleInformation } : {}),
          ...(b.exceptions !== undefined ? { exceptions: b.exceptions } : {}),
          validityEvidence: b.validityEvidence, requiredServicesAccepted: true, capacity, jobHash: r.jobHash, actorId, membershipId } };
      [result] = old
        ? await tx.update(quoteBids).set(values).where(eq(quoteBids.id, old.id)).returning()
        : await tx.insert(quoteBids).values({ ...values, quoteId, roundId: r.id, invitationId: invitation.id, moverProfileId: companyId,
          originalAmount: null, isOriginalPrice: false }).returning();
    } else if (old) {
      [result] = await tx.update(quoteBids).set({ status: "withdrawn",
        bidTerms: { ...old.bidTerms, version: b.expectedBidVersion + 1, withdrawnBy: actorId, withdrawnAt: new Date().toISOString() } })
        .where(eq(quoteBids.id, old.id)).returning();
    } else if (b.action === "withdraw") fail("No bid exists to withdraw");
    await tx.update(quoteInvitations).set({ status: b.action === "submit" ? "bid_submitted" : b.action === "decline" ? "declined" : "viewed",
      respondedAt: new Date() }).where(eq(quoteInvitations.id, invitation.id));
    // clock_timestamp after eligibility/locks prevents writes that waited past the deadline.
    if (elapsedDateBlocks(r.deadline, await nowAtDatabase(tx))) fail("Deadline passed; bid was not accepted");
    return record(tx, q, "bid_response", b, actorId, payloadHash, result, companyId, membershipId);
  });
}
export async function selectedBidIssue(tx: any, q: any, c: any) {
  if (!await biddingSchemaReady(tx)) return "bidding_schema_unavailable";
  const r = c.roundId && await tx.query.sourcingRounds.findFirst({ where: eq(sourcingRounds.id, c.roundId) });
  const bid = c.bidId && await tx.query.quoteBids.findFirst({ where: eq(quoteBids.id, c.bidId) });
  return !r?.packet?.proposedInterval || !r.packet?.biddingTerms || !r?.current || r.status !== "selected" || r.selectedBidId !== c.bidId || !bid ||
    bid.status !== "submitted" || bid.moverProfileId !== c.moverProfileId || bid.roundId !== r.id ||
    !bid.validUntil || elapsedDateBlocks(bid.validUntil) || bid.bidTerms?.jobHash !== c.jobHash ||
    hash(c.packet.bid) !== hash({ id: bid.id, amount: bid.amount, currency: bid.currency, ...bid.bidTerms }) ||
    +c.startsAt !== +bid.availabilityStart || +c.endsAt !== +bid.availabilityEnd || c.validUntil > bid.validUntil ||
    +c.startsAt !== +new Date(r.packet.proposedInterval.startsAt) || +c.endsAt !== +new Date(r.packet.proposedInterval.endsAt) ||
    c.timezone !== r.packet.proposedInterval.timezone || r.jobHash !== c.jobHash ? "bid_changed" : null;
}
export async function selectBid(quoteId: string, input: unknown, actorId: string) {
  const b = bidSelectionInput.parse(input), payloadHash = hash({ b, actorId, kind: "select_bid" });
  return db.transaction(async tx => {
    await requireSourcingStaffAuthority(tx, actorId);
    await requireBiddingCommand(tx);
    const q = await lockedQuote(tx, quoteId);
    const prior = await replay(tx, q, b.key, payloadHash); if (prior) return prior;
    versions(q, b); reviewStage(q); await protect(tx, q);
    const r = await matchingRound(tx, q, b.roundId);
    if (r.status !== "closed" || r.selectedBidId) fail("Wait for deadline closure; a winner can be selected exactly once");
    await roundCurrent(tx, q, r);
    const bid = await tx.query.quoteBids.findFirst({ where: and(eq(quoteBids.id, b.bidId), eq(quoteBids.roundId, r.id)) });
    if (!bid || bid.status !== "submitted" || !bid.validUntil || elapsedDateBlocks(bid.validUntil) ||
      bid.bidTerms?.jobHash !== r.jobHash || bid.bidTerms?.version !== b.expectedBidVersion) fail("Bid is invalid, withdrawn, expired or stale");
    if (+b.startsAt !== +bid.availabilityStart! || +b.endsAt !== +bid.availabilityEnd! ||
      b.timezone !== bid.bidTerms.timezone || b.validUntil > bid.validUntil || elapsedDateBlocks(b.validUntil) || elapsedDateBlocks(b.startsAt))
      fail("Selection must preserve submitted window and documented unexpired bid validity");
    await lockPartnerParticipation(tx, bid.moverProfileId); await assertPartnerEligibility(bid.moverProfileId, "bidding", tx);
    if (b.currency !== bid.currency) fail("Selection currency must preserve the bid currency; no conversion policy is approved");
    if (+b.startsAt !== +new Date(r.packet.proposedInterval.startsAt) || +b.endsAt !== +new Date(r.packet.proposedInterval.endsAt) ||
        b.timezone !== r.packet.proposedInterval.timezone)
      fail("Selection must preserve the reviewed invitation interval and timezone");
    await lockCompany(tx, bid.moverProfileId);
    const capacity = await requireDirectCapacity(tx, q, { ...b, moverProfileId: bid.moverProfileId, method: "bidding" });
    const now = await nowAtDatabase(tx);
    if (elapsedDateBlocks(b.startsAt, now) || elapsedDateBlocks(b.validUntil, now) || elapsedDateBlocks(bid.validUntil, now))
      fail("Bid expired while checking capacity; review new evidence");
    if (await currentSourcing(tx, q.id)) fail("Resolve conflicting sourcing selection first");
    const partner = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, bid.moverProfileId) });
    if (!partner) fail("Partner no longer exists");
    const [c] = await tx.insert(sourcingCommitments).values({
      quoteId, moverProfileId: bid.moverProfileId, method: "bidding", roundId: r.id, bidId: bid.id,
      version: q.sourcingVersion + 1, reviewVersion: q.quoteReviewVersion, jobHash: r.jobHash,
      packet: { ...r.packet, capacity, partner: { id: partner.id, companyName: partner.companyName, isInternal: partner.isInternal },
        bid: { id: bid.id, amount: bid.amount, currency: bid.currency, ...bid.bidTerms } },
      terms: b.terms, compensation: b.compensation, currency: b.currency, startsAt: b.startsAt, endsAt: b.endsAt,
      timezone: b.timezone, validUntil: b.validUntil, validityEvidence: b.validityEvidence, selectedBy: actorId, reason: b.reason,
    }).returning();
    await tx.update(sourcingRounds).set({ status: "selected", selectedBidId: bid.id, selectedBy: actorId, selectedAt: new Date() })
      .where(eq(sourcingRounds.id, r.id));
    return record(tx, q, "select_bid", b, actorId, payloadHash, c);
  });
}
export async function fallbackToDirect(quoteId: string, input: unknown, actorId: string) {
  const b = fallbackInput.parse(input), payloadHash = hash({ b, actorId, kind: "fallback" });
  return db.transaction(async tx => {
    await requireSourcingStaffAuthority(tx, actorId);
    await requireBiddingCommand(tx);
    const q = await lockedQuote(tx, quoteId);
    const prior = await replay(tx, q, b.key, payloadHash); if (prior) return prior;
    versions(q, b); await protect(tx, q); reviewStage(q);
    const r = await matchingRound(tx, q, b.roundId);
    const c = await currentSourcing(tx, q.id);
    if (c?.status === "accepted") fail("Accepted partner terms require explicit Operations replacement");
    const bids = await tx.select().from(quoteBids).where(eq(quoteBids.roundId, r.id));
    if (b.reasonType === "no_bids" && (r.status !== "closed" || bids.length))
      fail("No-bid fallback requires a closed round with no bid submissions; otherwise record another reason");
    if (c) await tx.update(sourcingCommitments).set({ current: false, ...(c.status === "pending" ? { status: "cancelled" } : {}) }).where(eq(sourcingCommitments.id, c.id));
    await tx.update(quoteInvitations).set({ status: "withdrawn" }).where(eq(quoteInvitations.roundId, r.id));
    const [retired] = await tx.update(sourcingRounds).set({
      current: false, status: "switched_direct", closedAt: r.closedAt || new Date(), fallbackReason: `${b.reasonType}: ${b.reason}`,
    }).where(eq(sourcingRounds.id, r.id)).returning();
    // Sourcing never creates holds. protect() rejects operational proposals, so no unrelated reservation can be released.
    return record(tx, q, "fallback", b, actorId, payloadHash, retired);
  });
}
export async function biddingSummary(quoteId: string) {
  return db.transaction(async tx => {
    const q = await lockedQuote(tx, quoteId);
    const rounds = await tx.select().from(sourcingRounds).where(eq(sourcingRounds.quoteId, quoteId)).orderBy(desc(sourcingRounds.openedAt));
    let protectedReason: string | null = null;
    try { await protect(tx, q); }
    catch (error) {
      if (!(error instanceof SourcingError)) throw error;
      protectedReason = error.message;
    }
    const rows = [];
    for (const original of rounds) {
      // A GET projects an elapsed deadline; only commands persist closure.
      // Retained reads must work with a read-only connection and launch paused.
      const r = original.current && original.status === "open" && elapsedDateBlocks(original.deadline)
        ? { ...original, status: "closed" } : original;
      const invitations = await tx.select({ invitation: quoteInvitations, companyName: moverProfiles.companyName })
        .from(quoteInvitations).innerJoin(moverProfiles, eq(moverProfiles.id, quoteInvitations.moverProfileId)).where(eq(quoteInvitations.roundId, r.id));
      const bids = await tx.select().from(quoteBids).where(eq(quoteBids.roundId, r.id));
      const selection = await tx.query.sourcingCommitments.findFirst({ where: eq(sourcingCommitments.roundId, r.id) });
      const nonresponders = invitations.filter((x: any) => !x.invitation.respondedAt).length;
      rows.push({ ...r, invitations, bids, nonresponders, responses: invitations.length - nonresponders,
        selection: selection ? { id: selection.id, status: selection.status, current: selection.current } : null,
        fallbackBlocker: protectedReason || (selection?.status === "accepted" ? "Accepted partner terms require explicit Operations replacement" : null),
        issue: !r.packet.proposedInterval || !r.packet.biddingTerms ? "historical_review_required" :
          r.jobHash !== hash(await sourcingJob(tx, q)) ? "job_changed" : null,
        state: r.status === "open" ? "awaiting_bids" : r.status === "closed" ? "needs_action" : r.status });
    }
    return { enabled: await biddingLaunchEnabled(tx), version: q.sourcingVersion, reviewVersion: q.quoteReviewVersion,
      commercialVersion: q.commercialVersion, rounds: rows };
  });
}
export async function partnerBidInvitations(companyId: string) {
  let issue: string | null = null;
  try { await inspectPartnerEligibility(companyId, "bidding"); }
  catch (error) {
    if (!(error instanceof PartnerParticipationError) || error.code !== "PARTNER_INELIGIBLE") throw error;
    issue = "partner_ineligible";
  }
  const invitations = await db.select().from(quoteInvitations).where(eq(quoteInvitations.moverProfileId, companyId));
  const rows = [];
  for (const i of invitations.filter(i => i.roundId)) {
    const r = await db.query.sourcingRounds.findFirst({ where: eq(sourcingRounds.id, i.roundId!) });
    if (!r) continue;
    const bid = await db.query.quoteBids.findFirst({ where: and(eq(quoteBids.roundId, r.id), eq(quoteBids.moverProfileId, companyId)) });
    const q = await db.query.quotes.findFirst({ where: eq(quotes.id, i.quoteId) });
    const interval = r.packet.proposedInterval;
    const currentIssue = issue || (!interval || !r.packet.biddingTerms ? "historical_review_required" :
      !q || r.jobHash !== hash(await sourcingJob(db, q)) ? "job_changed" : null);
    const capacity = interval && r.current && !currentIssue ? await assessPartnerCapacity({
      companyId, quoteId: i.quoteId, from: new Date(interval.startsAt), to: new Date(interval.endsAt), method: "bidding",
    }) : null;
    // Explicit DTO: no invitee list, competitors, internal selection/compensation or staff identity.
    rows.push({ id: i.id, quoteId: i.quoteId, roundId: r.id, status: i.status,
      issue: currentIssue || (capacity && capacity.quoteSuitability.state !== "ready" ? `capacity_${capacity.quoteSuitability.state}` : null),
      capacity, packet: r.packet, jobHash: r.jobHash,
      deadline: r.deadline, timezone: r.timezone,
      roundStatus: !r.current ? "switched_direct" : r.status === "open" && elapsedDateBlocks(r.deadline) ? "closed" : r.status,
      bid: bid ? { id: bid.id, amount: bid.amount, currency: bid.currency, status: bid.status,
        startsAt: bid.availabilityStart, endsAt: bid.availabilityEnd, validUntil: bid.validUntil,
        terms: bid.bidTerms?.terms, amountBasis: bid.bidTerms?.amountBasis, timezone: bid.bidTerms?.timezone,
         version: bid.bidTerms?.version, validityEvidence: bid.bidTerms?.validityEvidence,
         crewSize: bid.crewSize, vehiclesNeeded: bid.vehiclesNeeded, estimatedHours: bid.estimatedHours,
         vehicleInformation: bid.bidTerms?.vehicleInformation, exceptions: bid.bidTerms?.exceptions } : null });
  }
  return { invitations: rows };
}

/** Only explicit dispatch of a newly queued identity. Never a credential-triggered worker backlog. */
export async function sendBidInvitation(quoteId: string, invitationId: string, transport = sendAutomatedSupportEmail, actorId?: string) {
  let claim: any;
  let attempted = false;
  await db.transaction(async tx => {
    await requireBiddingCommand(tx);
    const q = await lockedQuote(tx, quoteId);
    const i = await tx.query.quoteInvitations.findFirst({ where: and(eq(quoteInvitations.id, invitationId), eq(quoteInvitations.quoteId, quoteId)) });
    if (!i?.roundId) fail("New round invitation not found");
    const r = await matchingRound(tx, q, i!.roundId!);
    await requireSourcingStaffAuthority(tx, actorId || r.openedBy);
    if (r.status !== "open" || elapsedDateBlocks(r.deadline)) fail("Round no longer open");
    reviewStage(q); await protect(tx, q);
    await roundCurrent(tx, q, r);
    await lockPartnerParticipation(tx, i!.moverProfileId); await assertPartnerEligibility(i!.moverProfileId, "bidding", tx);
    if (!["queued", "failed"].includes(i!.emailStatus || "")) fail("Invitation is suppressed, accepted or unresolved; do not replay");
    const evidence = i!.deliveryEvidence as any;
    if (evidence?.language !== "es" || evidence?.communicationVersion !== 2)
      fail("Contenido histórico inmutable: requiere una nueva invitación autorizada en español.");
    await setAuditActor(tx, actorId || r.openedBy, "sourcing.invitation_send");
    const { quoteActivityLog } = await import("@shared/schema");
    await tx.insert(quoteActivityLog).values({ quoteId, actionType: "sourcing.invitation_send", actorType: "admin",
      actorId: actorId || r.openedBy, description: "Explicit guarded bidding invitation dispatch",
      metadata: { roundId: r.id, invitationId: i!.id, jobHash: r.jobHash } });
    await tx.update(quoteInvitations).set({ emailStatus: "sending" }).where(eq(quoteInvitations.id, i!.id));
    claim = i;
  });
  try {
    return await db.transaction(async tx => {
      await requireBiddingCommand(tx);
      const q = await lockedQuote(tx, quoteId);
      const delivery = await tx.query.quoteInvitations.findFirst({ where: eq(quoteInvitations.id, claim.id) });
      if (delivery?.emailStatus !== "sending") fail("Interrupted dispatch was retired; do not send");
      const r = await matchingRound(tx, q, claim.roundId);
      await requireSourcingStaffAuthority(tx, actorId || r.openedBy);
      if (r.status !== "open" || elapsedDateBlocks(r.deadline)) fail("Round closed before dispatch");
      reviewStage(q); await protect(tx, q);
      await roundCurrent(tx, q, r);
      await lockPartnerParticipation(tx, claim.moverProfileId); await assertPartnerEligibility(claim.moverProfileId, "bidding", tx);
      await lockCompany(tx, claim.moverProfileId);
      await requireDirectCapacity(tx, q, { moverProfileId: claim.moverProfileId, method: "bidding",
        startsAt: r.packet.proposedInterval.startsAt, endsAt: r.packet.proposedInterval.endsAt });
      if (elapsedDateBlocks(r.deadline, await nowAtDatabase(tx))) fail("Deadline passed before invitation transport");
      const e = claim.deliveryEvidence;
      attempted = true;
      const result = await transport(e.recipient, e.subject, e.body, undefined, `bid-invitation:${claim.id}`,
        { policy: "transactional", templateKey: "quote_invitation", quoteId });
      const accepted = result.state === "accepted";
      await tx.update(quoteInvitations).set({ emailStatus: accepted ? "accepted" : "review",
        emailSentAt: accepted ? new Date() : null, deliveryEvidence: { ...e, messageId: result.id } }).where(eq(quoteInvitations.id, claim.id));
      return { state: accepted ? "accepted" : "review" };
    });
  } catch (e) {
    const state = !attempted ? "suppressed" : e instanceof DefinitiveRejection ? "failed" : "review";
    await db.update(quoteInvitations).set({ emailStatus: state }).where(eq(quoteInvitations.id, claim.id));
    return { state };
  }
}

/** Parks an interrupted claim without claiming delivery or replaying a provider call.
 * The quote lock waits for any active dispatch; a claim between transactions is
 * retired before that dispatcher can revalidate and call its transport. */
export async function parkBidInvitation(quoteId: string, invitationId: string, actorId: string) {
  return db.transaction(async tx => {
    await requireBiddingCommand(tx);
    await lockedQuote(tx, quoteId);
    const i = await tx.query.quoteInvitations.findFirst({ where: and(eq(quoteInvitations.id, invitationId), eq(quoteInvitations.quoteId, quoteId)) });
    if (!i?.roundId || !["sending", "review"].includes(i.emailStatus || "")) fail("No interrupted invitation to review");
    await setAuditActor(tx, actorId, "sourcing.invitation_review");
    await tx.update(quoteInvitations).set({ emailStatus: "review" }).where(eq(quoteInvitations.id, i.id));
    const { quoteActivityLog } = await import("@shared/schema");
    await tx.insert(quoteActivityLog).values({ quoteId, actorId, actorType: "admin", actionType: "sourcing.invitation_review",
      description: "Interrupted invitation parked for reconciliation; no provider call or delivery assertion",
      metadata: { invitationId, roundId: i.roundId } });
    return { state: "review" };
  });
}
