import { inArray } from "drizzle-orm";
import { quotePrimarySource } from "@shared/quoteAttribution";
import { db } from "../db";
import { quotes, quoteAuditEvents, quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions,
  quotePaymentReceipts, quoteOfferPaymentWindows, quoteCancellations, quoteRefunds,
   operationalServices, serviceCollections, users, quoteActivityLog, quoteServiceCompletions, quoteFinanceEvents, quoteAdditionalChargeReceipts, servicePhysicalCompletions, assistedDraftClosures } from "@shared/schema";
import { commercialOutcomeReport, hasVerifiedServiceCompletion } from "@shared/commercialOutcome";
import { classifyHistoricalQuote, hasFullVerifiedPayment, hasReviewedFullPayment, moneyMinor, CLOSED_COMMERCIAL_STAGES } from "@shared/quoteLifecycle";
import { FUNNEL_STAGES, type FunnelFilters, type FunnelStage, type QuoteFunnelReport } from "@shared/quoteFunnel";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { commercialConversionStage, isSubmittedOpportunity, reportingWorkStage, verifiedReportingConversion } from "@shared/commercialReporting";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, "Invalid calendar date");
export const funnelFiltersSchema = z.object({
  from: day.optional(), to: day.optional(), owner: z.string().min(1).max(150).optional(),
  attribution: z.enum(["creator", "current", "send", "confirmation"]).optional(),
  source: z.string().min(1).max(200).optional(),
}).strict().refine(v => !v.from || !v.to || v.from <= v.to, "Date range is reversed");

type Row = Record<string, any>;
export interface FunnelInput {
  quotes: Row[]; audits: Row[]; offers: Row[]; states: Row[]; decisions: Row[];
  receipts: Row[]; windows: Row[]; cancellations: Row[]; refunds: Row[];
  services: Row[]; collections: Row[]; users: Row[]; activities: Row[];
  completions?: Row[]; financeEvents?: Row[]; additionalReceipts?: Row[];
}
const stamp = (v: unknown): number | null => {
  if (!v) return null;
  const n = new Date(v as string).getTime();
  return Number.isFinite(n) ? n : null;
};
const decimal = (n: bigint) => `${n < 0n ? "-" : ""}${(n < 0n ? -n : n) / 100n}.${String((n < 0n ? -n : n) % 100n).padStart(2, "0")}`;
const isStage = (v: unknown): v is FunnelStage => FUNNEL_STAGES.includes(v as FunnelStage);
const group = (rows: Row[], field = "quoteId") => {
  const m = new Map<string, Row[]>();
  for (const r of rows) m.set(r[field], [...(m.get(r[field]) || []), r]);
  return (id: string) => m.get(id) || [];
};

/** Pure cohort report: quote identity is the unit, never sends, receipts or reopens. */
export function aggregateQuoteFunnel(input: FunnelInput, filters: FunnelFilters = {}, now = new Date()): QuoteFunnelReport {
  const asOf = now.getTime();
  const audits = group(input.audits), offers = group(input.offers), decisions = group(input.decisions);
  const receipts = group(input.receipts), windows = group(input.windows), cancellations = group(input.cancellations);
  const refunds = group(input.refunds), services = group(input.services), activities = group(input.activities);
  const states = new Map(input.states.map(s => [s.offerRevisionId, s]));
  const collections = group(input.collections, "serviceId");
  const ownerMap = new Map(input.users.map(u => [u.id, { id: u.id, name: u.fullName || u.id,
    created: 0, assigned: 0, sent: 0, confirmed: 0, followUp: 0 }]));
  const owner = (id: string | null) => {
    const key = id || "unassigned";
    if (!ownerMap.has(key)) ownerMap.set(key, { id: key, name: id || "Unassigned / unknown", created: 0, assigned: 0, sent: 0, confirmed: 0, followUp: 0 });
    return ownerMap.get(key)!;
  };
  const stages = FUNNEL_STAGES.map(stage => ({ stage, reached: 0, current: 0, conversion: null as number | null, completedHours: 0, liveHours: 0, intervals: 0 }));
  const metricValues: Record<string, number[]> = { first_response: [], first_review: [], first_send: [], first_payment: [] };
  const money = new Map<string, { currency: string; offered: bigint; collected: bigint; refunded: bigint; refundPending: bigint }>();
  const currencyRow = (currency: string) => {
    if (!money.has(currency)) money.set(currency, { currency, offered: 0n, collected: 0n, refunded: 0n, refundPending: 0n });
    return money.get(currency)!;
  };
  const report: QuoteFunnelReport = { asOf: now.toISOString(), submitted: 0, commercialConversions: 0, historical: 0, draftsExcluded: 0, unknownConfirmation: 0,
    stages, times: [], revenue: [], owners: [], sources: [], ownerOptions: [], closures: [], opportunities: [], disclosures: [
      "Submission-date cohort (UTC, inclusive dates), observed through asOf; not an event-date revenue report. Drafts excluded. Missing submission dates use record creation only for cohort filtering, never timing; historical records are segmented, not inferred from legacy labels.",
      "Reached counts are unique opportunities with durable evidence. Reopens and resends never add opportunities. Confirmation requires verified full same-currency payment; customer acceptance, uploads, waivers and deferrals alone do not qualify.",
      "Historical paid conversion uses successful payment-confirmation commands, including payment-implied acceptance and verified provider recovery. Without command evidence, reviewed offers require exact reconciled ledger coverage and acknowledgment. Administrative placement alone never proves payment.",
      "Current counts show the Sales work queue, including explicit administrative placement. Reached counts require retained milestone evidence; moving forward with warnings does not prove delivery, verified payment or physical completion.",
      "Commercial conversion counts current Cerrada–Programada plus Cerrada–Realizada, once per opportunity, including administrative advances. Lost, cancelled and reopened quotes are not current commercial conversions. Payment-backed historical milestones remain separate.",
      "Offered is the latest successfully sent revision per opportunity, not the sum of revisions. Collected includes verified receipts from every revision and currency; refunds reduce net retained, never historical conversion. Currencies are never summed or converted.",
      "First response means first durable human review, send or recorded follow-up, not assignment, an automated email or an inferred contact. Timing samples require a durable submission timestamp and valid ordered timestamps; missing samples are unknown.",
      "Stage duration sums each observed visit; reentry starts a new interval. Terminal stages stop duration. Only the latest matching nonterminal interval runs through asOf. Missing or inconsistent stage history is excluded, never backfilled.",
      "Attribution uses immutable creator and first-send/first-confirmation snapshots, independently from current assignee and marketing source. Unassigned and unknown identities remain explicit.",
    ] };
  const sourceOf = (q: Row) => quotePrimarySource(q);
   report.sources = [...new Set(input.quotes.filter(isSubmittedOpportunity).map(sourceOf))].sort();
  const closureMap = new Map<string, { stage: string; reason: string; count: number }>();
   for (const q of new Map(input.quotes.map(q => [q.id, q])).values()) {
    const identities = { creator: q.createdByAdminId || null, current: q.followUpOwnerId || null,
      send: q.ownerAtSendId || null, confirmation: q.ownerAtConfirmationId || null };
    Object.values(identities).forEach(id => owner(id));
    const initialization = input.activities.find(a => a.quoteId === q.id && a.actionType === "commercial.classification_initialized");
    const history = audits(q.id).filter(a => a.eventType.startsWith("quotes.") && a.changes?.commercial_stage &&
      !(initialization && a.changes.commercial_stage.after === "submitted_new" && initialization.metadata?.initializedVersion === a.revision))
      .map(a => ({ stage: a.changes.commercial_stage.after, at: stamp(a.createdAt), before: a.changes.commercial_stage.before, revision: a.revision || 0, actorId: a.actorId }))
      .filter(a => a.at !== null && a.at <= asOf).sort((a, b) => a.at! - b.at! || a.revision - b.revision);
    const submittedAt = history.find(a => a.stage === "submitted_new")?.at ?? null;
    // createdAt on a saved draft is not its submission time.
    const cohortDate = submittedAt ?? stamp(q.createdAt);
    if (filters.owner && (identities[filters.attribution || "current"] || "unassigned") !== filters.owner) continue;
    if (filters.source && sourceOf(q) !== filters.source) continue;
    if (filters.from && (cohortDate === null || cohortDate < Date.parse(`${filters.from}T00:00:00Z`))) continue;
    if (filters.to && (cohortDate === null || cohortDate >= Date.parse(`${filters.to}T00:00:00Z`) + 86400000)) continue;
    if (!isSubmittedOpportunity(q)) { report.draftsExcluded++; continue; }
    report.submitted++;
    if (commercialConversionStage(q)) report.commercialConversions!++;
    const qo = offers(q.id);
    const ds = decisions(q.id);
    const qr = receipts(q.id);
    const sentOffers = qo.filter(o => ds.some(d => d.offerRevisionId === o.id && ["offer_sent", "offer_resent"].includes(d.decision)) &&
      (!o.snapshot || (!!states.get(o.id)?.acceptedAt && states.get(o.id)?.providerEvidence?.offerRevisionId === o.id &&
        states.get(o.id)?.providerEvidence?.recipient === o.snapshot.quote?.contactEmail)));
    const currentOffer = qo.find(o => o.version === q.priceProposalVersion);
    const sc = services(q.id).flatMap(s => collections(s.id));
    const paid = (o: Row) => {
      if (!o.snapshot) return sc.some(c => c.offerRevisionId === o.id && hasFullVerifiedPayment({ priceProposalAmount: o.amount, priceProposalCurrency: o.currency }, c));
      return hasReviewedFullPayment(o as any, qr as any,
        ds.some(d => d.offerRevisionId === o.id && d.decision === "accepted" && !!q.userId && d.actorId === q.userId));
    };
    const confirmed = verifiedReportingConversion(q, { offers: qo, receipts: qr, decisions: ds,
      events: input.financeEvents || [], services: services(q.id), collections: sc }, now);
    if ((q.commercialStage === "confirmed" || q.commercialConfirmedAt) && !confirmed) report.unknownConfirmation++;
    const known = isStage(q.commercialStage);
    const classification = classifyHistoricalQuote(q, {
      currentSend: !!currentOffer && sentOffers.includes(currentOffer) &&
        String(currentOffer.amount) === String(q.priceProposalAmount) && currentOffer.currency === q.priceProposalCurrency,
      fullyPaid: !!currentOffer && paid(currentOffer) && !input.financeEvents?.some(e => e.quoteId === q.id &&
        ["toku.refunded", "toku.chargeback", "toku.chargeback_reversed"].includes(e.type)),
      previouslyConfirmed: !!q.commercialConfirmedAt,
      cancelled: cancellations(q.id).some(c => c.status === "cancelled"),
      successfulServiceCompletion: input.completions?.some(c => services(q.id).some(s => hasVerifiedServiceCompletion(q, c, s))),
    });
    if (!known) report.historical++;
    const workStage = reportingWorkStage(q, classification.stage);
    const currentStage = stages.find(s => s.stage === workStage);
    if (currentStage) currentStage.current++;
    const reached = new Set<FunnelStage>();
    if (known && !initialization) reached.add("submitted_new");
    if (history.some(a => a.stage === "under_review")) reached.add("under_review");
    if (sentOffers.length) reached.add("sent");
    if (confirmed) reached.add("confirmed");
     if (q.commercialStage === "cancelled" || q.commercialStage === "lost") reached.add(q.commercialStage);
     if (input.completions?.some(c =>
       services(q.id).some(s => hasVerifiedServiceCompletion(q, c, s))))
       reached.add("completed");
    for (const s of stages) if (reached.has(s.stage)) s.reached++;
    for (let i = 0; i < history.length; i++) {
      const h = history[i];
       if (!isStage(h.stage) || (CLOSED_COMMERCIAL_STAGES as readonly string[]).includes(h.stage)) continue;
      const next = history[i + 1];
      if (next?.before && next.before !== h.stage) continue;
      if (!next && q.commercialStage !== h.stage) continue;
      const end = next?.at ?? asOf;
      if (end === null || end < h.at!) continue;
      const s = stages.find(s => s.stage === h.stage)!;
      s.intervals++;
      s[next ? "completedHours" : "liveHours"] += (end - h.at!) / 3600000;
    }
    const first = (values: unknown[]) => {
      const ts = values.map(stamp).filter((v): v is number => v !== null && v <= asOf);
      return ts.length ? Math.min(...ts) : null;
    };
    const review = history.find(a => a.stage === "under_review")?.at ?? null;
    const sendTimes = sentOffers.flatMap(o => o.snapshot
      ? [states.get(o.id)?.acceptedAt]
      : ds.filter(d => d.offerRevisionId === o.id && ["offer_sent", "offer_resent"].includes(d.decision)).map(d => d.createdAt));
    const send = first(sendTimes);
    const response = first([
      ...history.filter(h => h.stage === "under_review" && h.actorId).map(h => new Date(h.at!)),
      ...ds.filter(d => d.actorId && sentOffers.some(o => o.id === d.offerRevisionId) &&
        ["offer_sent", "offer_resent"].includes(d.decision))
        .map(d => qo.find(o => o.id === d.offerRevisionId)?.snapshot ? states.get(d.offerRevisionId)?.acceptedAt : d.createdAt),
      ...activities(q.id).filter(a => a.actionType === "followup" && a.actorId).map(a => a.createdAt),
    ]);
    const payment = first([...qr.filter(r => r.status === "verified" && r.verifiedAt && r.verifiedBy).map(r => r.verifiedAt),
      ...(!qo.some(o => o.snapshot) ? sc.filter(c => c.status === "verified").map(c => c.verifiedAt) : [])]);
    for (const [metric, at] of Object.entries({ first_response: response, first_review: review, first_send: send, first_payment: payment }))
      if (submittedAt !== null && at !== null && at >= submittedAt) metricValues[metric].push((at - submittedAt) / 3600000);
    const latestSent = [...sentOffers].sort((a, b) => b.version - a.version)[0];
    if (latestSent) currencyRow(latestSent.currency).offered += moneyMinor(latestSent.amount) || 0n;
    // Avoid double-counting the mirrored service collection of the quote ledger.
    for (const r of qr.filter(r => r.status === "verified" && r.verifiedAt && r.verifiedBy))
      currencyRow(r.currency).collected += moneyMinor(r.amount) || 0n;
    for (const c of sc.filter(c => c.status === "verified" && c.verifiedAt && !qo.find(o => o.id === c.offerRevisionId)?.snapshot))
      currencyRow(c.currency || "unknown").collected += moneyMinor(c.amount) || 0n;
    for (const c of cancellations(q.id)) {
      const completed = refunds(q.id).filter(r => r.cancellationId === c.id && r.status === "succeeded")
        .reduce((n, r) => n + (moneyMinor(r.amount) || 0n), 0n);
      const cur = c.calculation?.currency || currentOffer?.currency || "unknown";
      currencyRow(cur).refunded += completed;
      if (c.approvedBy && c.status === "cancelled") {
        const due = (moneyMinor(c.refundAmount) || 0n) - completed;
        currencyRow(cur).refundPending += due > 0n ? due : 0n;
      }
    }
    owner(identities.creator).created++;
    owner(identities.current).assigned++;
    if (reached.has("sent")) owner(identities.send).sent++;
    if (confirmed) owner(identities.confirmation).confirmed++;
    if (["submitted_new", "under_review", "sent"].includes(workStage)) owner(identities.current).followUp++;
    if (["cancelled", "lost"].includes(workStage)) {
      const reason = workStage !== classification.stage ? "administrative_advance" : q.commercialClosedReason || "unknown", key = `${workStage}:${reason}`;
      const c = closureMap.get(key) || { stage: workStage, reason, count: 0 };
      c.count++; closureMap.set(key, c);
    }
    const w = currentOffer ? windows(q.id).find(w => w.offerRevisionId === currentOffer.id) : null;
    const deadline = stamp(w?.expiresAt);
    const deadlineState = q.commercialStage !== "sent" ? "not_open" : deadline === null ? "unknown" : deadline <= asOf ? "expired" : deadline - asOf <= 86400000 ? "expiring_24h" : "open";
    report.opportunities.push({ id: q.id, number: q.quoteNumber || q.id, stage: workStage,
      administrativePlacement: workStage !== classification.stage,
      classificationFallback: !!classification.fallback || !!initialization, source: sourceOf(q),
      ...identities, deadline: deadline === null ? null : new Date(deadline).toISOString(), deadlineState,
      refundStatus: cancellations(q.id)[0]?.refundStatus || null });
  }
  for (const s of stages) s.conversion = report.submitted ? s.reached / report.submitted * 100 : null;
  report.times = Object.entries(metricValues).map(([metric, values]) => {
    values.sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    return { metric, known: values.length, unknown: report.submitted - values.length,
      medianHours: values.length ? (values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2 : null };
  });
  report.revenue = [...money.values()].map(r => ({ currency: r.currency, offered: decimal(r.offered), collected: decimal(r.collected),
    refunded: decimal(r.refunded), netRetained: decimal(r.collected - r.refunded), refundPending: decimal(r.refundPending) }));
  report.ownerOptions = [...ownerMap.values()].map(({ id, name }) => ({ id, name }));
  report.owners = [...ownerMap.values()].filter(o => o.created || o.assigned || o.sent || o.confirmed || o.followUp);
  report.closures = [...closureMap.values()];
  const pendingReview = input.cancellations.filter(c => report.opportunities.some(q => q.id === c.quoteId) &&
    (c.status === "pending_approval" || c.calculation?.eligibility === "pending_finance_review")).length;
  if (pendingReview) report.disclosures.push(`${pendingReview} cancellation(s) require finance/approval review. Their proposed or unknown refund obligations are not included in approved pending refunds.`);
  const legacyFinanceUnknown = input.collections.filter(c => input.services.some(s => s.id === c.serviceId &&
    report.opportunities.some(q => q.id === s.quoteId)) && c.status !== "verified" &&
    (c.verifiedAt || c.refundedAt || c.status === "refunded")).length;
  if (legacyFinanceUnknown) report.disclosures.push(`${legacyFinanceUnknown} legacy collection(s) have historical money indicators but no current verified ledger amount. They are excluded from money totals pending individual reconciliation; do not interpret them as zero revenue or unpaid losses.`);
   report.salesResults = commercialOutcomeReport({
     ...input, quotes: input.quotes.filter(q => report.opportunities.some(o => o.id === q.id)),
     completions: input.completions || [], financeEvents: input.financeEvents || [],
      workStages: Object.fromEntries(report.opportunities.map(o => [o.id, o.stage])),
   });
   report.disclosures.push("Sales results use the same submission-date cohort and current verified service outcome, not completion-period recognition. Bookings are separate from completed-service sales. Completed contract value is not cash net of refunds, earnings, commission or statutory revenue. Credit stays with owner at original confirmation; unknown owners remain explicit. Team totals count quote identities, never the sum of duplicate attribution rows. Cancellation sales calculation is pending owner approval; null means undetermined, not zero. Refund pending is the remaining approved obligation (approved total minus successful returns), never subtracted twice.");
   return report;
}

/** Consistent read-only snapshot; no reconciliation, providers or mutation. */
export async function getQuoteFunnel(filters: FunnelFilters = {}): Promise<QuoteFunnelReport> {
  // Request audit identity runs a SELECT after BEGIN; set isolation in BEGIN,
  // before that SELECT, rather than changing it inside the callback.
  return db.transaction(async tx => {
    const closureTable = await tx.execute(sql`select to_regclass('public.assisted_draft_closures') as name`);
    const discarded = closureTable.rows[0]?.name
      ? new Set((await tx.select({ quoteId: assistedDraftClosures.quoteId }).from(assistedDraftClosures)).map(c => c.quoteId))
      : new Set<string>();
    const qs = (await tx.select().from(quotes)).filter(q => !discarded.has(q.id));
    const ids = qs.map(q => q.id);
    const scoped = async (table: any) => ids.length ? tx.select().from(table).where(inArray(table.quoteId, ids)) : [];
     const [audits, offers, decisions, receipts, windows, cancellations, refunds, services, activities, completions, financeEvents, additionalReceipts, physicalCompletions] = await Promise.all(
      [quoteAuditEvents, quoteOfferRevisions, quoteCustomerDecisions, quotePaymentReceipts, quoteOfferPaymentWindows,
         quoteCancellations, quoteRefunds, operationalServices, quoteActivityLog, quoteServiceCompletions, quoteFinanceEvents, quoteAdditionalChargeReceipts, servicePhysicalCompletions].map(scoped));
    const physicalByService = new Map(physicalCompletions.map((p: Row) => [p.serviceId, p]));
    const verifiedCompletions = completions.filter((c: Row) => {
      const p = physicalByService.get(c.serviceId);
      return p && p.quoteId === c.quoteId && p.actorId === c.actorId &&
        p.evidenceReference === c.evidenceReference && stamp(p.completedAt) === stamp(c.completedAt);
    });
    const states = offers.length ? await tx.select().from(quoteFinalOfferStates).where(inArray(quoteFinalOfferStates.offerRevisionId, offers.map(o => o.id))) : [];
    const collections = services.length ? await tx.select().from(serviceCollections).where(inArray(serviceCollections.serviceId, services.map(s => s.id))) : [];
    const identities = [...new Set(qs.flatMap(q => [q.createdByAdminId, q.followUpOwnerId, q.ownerAtSendId, q.ownerAtConfirmationId]).filter((id): id is string => !!id))];
    const people = identities.length ? await tx.select({ id: users.id, fullName: users.fullName }).from(users).where(inArray(users.id, identities)) : [];
     return aggregateQuoteFunnel({ quotes: qs, audits, offers, states, decisions, receipts, windows, cancellations, refunds, services, collections, users: people, activities, completions: verifiedCompletions, financeEvents, additionalReceipts }, filters);
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
