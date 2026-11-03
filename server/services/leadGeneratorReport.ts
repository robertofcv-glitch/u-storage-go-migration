import { and, inArray, lte, sql } from "drizzle-orm";
import { db } from "../db";
import { quoteOfferRevisions, quotePaymentReceipts, quoteCustomerDecisions, quoteFinanceEvents,
  operationalServices, serviceCollections, quoteServiceCompletions, servicePhysicalCompletions } from "@shared/schema";
import { hasFullVerifiedPayment, hasReviewedFullPayment } from "@shared/quoteLifecycle";
import { hasVerifiedServiceCompletion } from "@shared/commercialOutcome";
import { leadCohort, type LeadReportFilters, type LeadCreditEvidence, type LeadGeneratorReport, type LeadMetrics } from "@shared/leadGeneratorReport";
import { createLeadReportDiagnostics, leadReportDependencyReason } from "../leadReportDiagnostics";

type Row = Record<string, any>;
export type CohortLead = LeadCreditEvidence & {
  name: string | null;
  commercialStage: string | null;
  commercialConfirmedAt: Date | string | null;
  priceProposalVersion: number | null;
  userId: string | null;
};
export type LeadFinancialInput = { offers: Row[]; receipts: Row[]; decisions: Row[]; events: Row[];
  services: Row[]; collections: Row[] };
export type LeadOutcomeInput = { completions: Row[]; physical: Row[] };

/** Retain independently evidenced identities internally; the public projection
 * contains only employee generator aggregates, never quote IDs or closer rows. */
export function verifiedLeadConversion(q: CohortLead, finance: LeadFinancialInput, now: Date) {
  const observed = (value: unknown) => {
    const time = value ? new Date(value as string).getTime() : NaN;
    return Number.isFinite(time) && time <= now.getTime();
  };
  if (!observed(q.commercialConfirmedAt)) return false;
  const commands = finance.events.filter(e => e.quoteId === q.quoteId && observed(e.createdAt) &&
    e.type === "payment.confirmed" && e.reason === "full_verified_payment");
  // A successful command ran the shared payment/acceptance gate. A later
  // cancellation/refund does not erase this historical conversion.
  if (commands.length) return true;
  const offer = finance.offers.find(o => o.quoteId === q.quoteId && o.version === q.priceProposalVersion);
  if (!offer) return false;
  const receipts = finance.receipts.filter(r => r.quoteId === q.quoteId);
  if (receipts.some(r => r.status === "verified" && !observed(r.verifiedAt))) return false;
  if (offer.reviewed) return hasReviewedFullPayment(offer as any,
    receipts as any,
    !!q.userId && finance.decisions.some(d => d.quoteId === q.quoteId && d.offerRevisionId === offer.id &&
      d.decision === "accepted" && d.actorId === q.userId));
  return finance.services.filter(s => s.quoteId === q.quoteId).some(s => finance.collections.some(c =>
    c.serviceId === s.id && c.offerRevisionId === offer.id && observed(c.verifiedAt) &&
    hasFullVerifiedPayment({ priceProposalAmount: offer.amount, priceProposalCurrency: offer.currency }, c)));
}

export function aggregateLeadGeneratorReport(input: {
  leads: CohortLead[]; undatedSubmitted: number; finance: LeadFinancialInput | null; outcomes: LeadOutcomeInput | null;
  reason?: LeadGeneratorReport["coverage"]["reason"];
}, viewerId: string, filters: LeadReportFilters = {}, now = new Date()): LeadGeneratorReport {
  const cohort = leadCohort(filters, now);
  const empty = (): LeadMetrics => ({ leads: 0, confirmed: input.finance ? 0 : null,
    conversionRate: input.finance ? 0 : null, currentConfirmed: input.finance ? 0 : null,
    performed: input.finance && input.outcomes ? 0 : null,
    cancelledAfterConfirmation: input.finance ? 0 : null, confirmationNeedsReview: input.finance ? 0 : null });
  const report: LeadGeneratorReport = { asOf: now.toISOString(), cohort, personal: empty(), team: empty(), employees: [],
    excluded: (["unattributed", "non_staff", "unresolved_staff"] as const).map(segment => ({ segment, ...empty() })),
    coverage: { attribution: "available", finance: input.finance ? "available" : "unavailable",
      outcomes: input.outcomes ? "available" : "unavailable", undatedSubmitted: input.undatedSubmitted, reason: input.reason } };
  const employees = new Map<string, LeadGeneratorReport["employees"][number]>();
  for (const q of new Map(input.leads.map(q => [q.quoteId, q])).values()) {
    const submitted = new Date(q.submittedAt).getTime();
    if (!(submitted >= Date.parse(cohort.start) && submitted < Date.parse(cohort.endExclusive) && submitted <= now.getTime())) continue;
    let segment: LeadMetrics;
    if (q.generatorKind === "staff" && q.leadGeneratorId && q.name?.trim()) {
      if (!employees.has(q.leadGeneratorId)) employees.set(q.leadGeneratorId, {
        employeeId: q.leadGeneratorId, name: q.name.trim(), isCurrentPerson: q.leadGeneratorId === viewerId, rank: null, ...empty(),
      });
      segment = employees.get(q.leadGeneratorId)!;
    } else segment = report.excluded.find(s => s.segment === (q.generatorKind === "staff" ? "unresolved_staff" : q.generatorKind))!;
    const targets = [report.team, segment];
    if (q.generatorKind === "staff" && q.leadGeneratorId === viewerId) targets.push(report.personal);
    const converted = !!input.finance && verifiedLeadConversion(q, input.finance, now);
    const performed = converted && !!input.outcomes && input.outcomes.completions.some(c =>
      c.quoteId === q.quoteId && new Date(c.completedAt).getTime() <= now.getTime() &&
      input.outcomes!.physical.some(p => p.quoteId === q.quoteId && p.serviceId === c.serviceId &&
        p.actorId === c.actorId && p.evidenceReference === c.evidenceReference &&
        new Date(p.completedAt).getTime() === new Date(c.completedAt).getTime()) &&
      input.finance!.services.some(s => hasVerifiedServiceCompletion({ ...q, id: q.quoteId }, c, s)));
    for (const target of targets) {
      target.leads++;
      if (!input.finance) continue;
      if (converted) target.confirmed!++;
      if (converted && q.commercialStage === "confirmed") target.currentConfirmed!++;
      if (performed) target.performed!++;
      if (converted && q.commercialStage === "cancelled") target.cancelledAfterConfirmation!++;
      if (q.commercialConfirmedAt && !converted) target.confirmationNeedsReview!++;
    }
  }
  report.employees = [...employees.values()].sort((a, b) =>
    (b.confirmed ?? 0) - (a.confirmed ?? 0) || a.name.localeCompare(b.name, "es") || a.employeeId.localeCompare(b.employeeId));
  let previous: number | null = null, rank = 0;
  report.employees.forEach((employee, index) => {
    if (employee.confirmed !== null) {
      if (employee.confirmed !== previous) rank = index + 1;
      employee.rank = rank; previous = employee.confirmed;
    }
  });
  for (const metrics of [report.personal, report.team, ...report.employees, ...report.excluded])
    metrics.conversionRate = metrics.confirmed === null ? null : metrics.leads ? metrics.confirmed / metrics.leads * 100 : 0;
  return report;
}

/** This projection deliberately avoids SELECT quotes.* and its optional storage,
 * customer, inventory and sourcing dependencies. Earliest real submission wins.
 * No creation-date fallback: old undated submissions are disclosed separately. */
export function cohortProjection(now: Date) {
  return sql`with candidates as (
    select quote_id, id, created_at, actor_id, actor_type from quote_activity_log
      where action_type = 'quote_submitted' and created_at <= ${now}
    union all
    select quote_id, id, created_at, actor_id, actor_type from quote_status_history
      where to_status = 'submitted_new' and created_at <= ${now}
    union all
    select a.quote_id, a.id, a.created_at, a.actor_id,
      case when a.actor_id = q.created_by_admin_id then 'admin' else a.actor_type end
      from quote_audit_events a join quotes q on q.id = a.quote_id
      where a.event_type in ('quotes.insert','quotes.update')
        and a.changes->'commercial_stage'->>'after' = 'submitted_new'
        and a.created_at <= ${now}
        and not exists (select 1 from quote_activity_log m where m.quote_id = a.quote_id
          and m.action_type = 'commercial.classification_initialized'
          and m.created_at <= ${now}
          and m.metadata->>'initializedVersion' = a.revision::text)
        and not exists (select 1 from quote_activity_log m where m.quote_id = a.quote_id
          and m.action_type = 'quote_submitted' and m.created_at <= ${now}
          and m.metadata->>'submissionRevision' = a.revision::text)
  ), first_submission as (
    select distinct on (quote_id) * from candidates order by quote_id, created_at, id
  ), submitted as (
    select q.id as "quoteId", f.created_at at time zone 'UTC' as "submittedAt",
      case when q.quote_origin = 'assisted' and q.created_by_admin_id is not null then q.created_by_admin_id
        when f.actor_type in ('admin','staff','employee') then f.actor_id else null end as "leadGeneratorId",
      case when (q.quote_origin = 'assisted' and q.created_by_admin_id is not null)
        or (f.actor_type in ('admin','staff','employee') and f.actor_id is not null) then 'staff'
        when f.actor_type in ('client','customer','mover','partner','automated','automation') then 'non_staff'
        else 'unattributed' end as "generatorKind",
      q.owner_at_confirmation_id as "bookingSalespersonId", q.commercial_stage as "commercialStage",
      q.commercial_confirmed_at at time zone 'UTC' as "commercialConfirmedAt", q.price_proposal_version as "priceProposalVersion",
      q.user_id as "userId"
    from quotes q left join first_submission f on f.quote_id = q.id
    where q.commercial_stage is distinct from 'draft'
      and (q.is_partial is distinct from true or q.commercial_stage in
        ('submitted_new','under_review','sent','confirmed','completed','cancelled','lost'))
  )`;
}

export async function getLeadGeneratorReport(viewerId: string, filters: LeadReportFilters = {},
  diagnostics = createLeadReportDiagnostics()) {
  try { return await db.transaction(async tx => {
    // PostgreSQL transaction time and snapshot define one observation for all
    // sections, including late-arriving payment/attribution evidence.
    const observed = await diagnostics.read("lead-report-clock", () => tx.execute(sql`select transaction_timestamp() as now`));
    const now = new Date(observed.rows[0].now as string);
    const cohort = leadCohort(filters, now);
    const result = await diagnostics.read("lead-report-attribution", () => tx.execute(sql`${cohortProjection(now)}
      select coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('name',
        coalesce(nullif(trim(u.full_name),''),nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''))))
        filter (where s."submittedAt" >= ${cohort.start}::timestamptz and s."submittedAt" < ${cohort.endExclusive}::timestamptz), '[]') as leads,
        count(*) filter (where s."submittedAt" is null)::int as undated
      from submitted s left join users u on u.id = s."leadGeneratorId"`));
    const leads = result.rows[0].leads as CohortLead[];
    const ids = leads.map(q => q.quoteId);
    let finance: LeadFinancialInput | null = null, outcomes: LeadOutcomeInput | null = null;
    let reason: LeadGeneratorReport["coverage"]["reason"];
    // Savepoints let a failed optional dependency retire only its section.
    try {
      finance = await tx.transaction(async scope => {
        const where = (table: any) => and(inArray(table.quoteId, ids), lte(table.createdAt, now));
        const offers = await diagnostics.read("lead-report-offers", () => scope.select({ id: quoteOfferRevisions.id, quoteId: quoteOfferRevisions.quoteId,
          version: quoteOfferRevisions.version, amount: quoteOfferRevisions.amount, currency: quoteOfferRevisions.currency,
          reviewed: sql<boolean>`${quoteOfferRevisions.snapshot} is not null` }).from(quoteOfferRevisions).where(
            and(inArray(quoteOfferRevisions.quoteId, ids), lte(quoteOfferRevisions.sentAt, now))));
        const receipts = await diagnostics.read("lead-report-receipts", () => scope.select({ quoteId: quotePaymentReceipts.quoteId,
          offerRevisionId: quotePaymentReceipts.offerRevisionId, status: quotePaymentReceipts.status,
          amount: quotePaymentReceipts.amount, currency: quotePaymentReceipts.currency,
          verifiedAt: quotePaymentReceipts.verifiedAt, verifiedBy: quotePaymentReceipts.verifiedBy,
        }).from(quotePaymentReceipts).where(where(quotePaymentReceipts)));
        const decisions = await diagnostics.read("lead-report-decisions", () => scope.select({ quoteId: quoteCustomerDecisions.quoteId,
          offerRevisionId: quoteCustomerDecisions.offerRevisionId, decision: quoteCustomerDecisions.decision,
          actorId: quoteCustomerDecisions.actorId }).from(quoteCustomerDecisions).where(where(quoteCustomerDecisions)));
        const events = await diagnostics.read("lead-report-events", () => scope.select({ quoteId: quoteFinanceEvents.quoteId, type: quoteFinanceEvents.type,
          reason: quoteFinanceEvents.reason, createdAt: quoteFinanceEvents.createdAt,
        }).from(quoteFinanceEvents).where(where(quoteFinanceEvents)));
        const services = await diagnostics.read("lead-report-services", () => scope.select({ id: operationalServices.id, quoteId: operationalServices.quoteId,
          stage: operationalServices.stage, finishedAt: operationalServices.finishedAt, completedAt: operationalServices.completedAt,
        }).from(operationalServices).where(inArray(operationalServices.quoteId, ids)));
        const collections = await diagnostics.read("lead-report-collections", () => scope.select({ serviceId: serviceCollections.serviceId,
          offerRevisionId: serviceCollections.offerRevisionId, status: serviceCollections.status, amount: serviceCollections.amount,
          currency: serviceCollections.currency, verifiedAt: serviceCollections.verifiedAt,
        }).from(serviceCollections).where(inArray(serviceCollections.serviceId, services.map(s => s.id))));
        return { offers, receipts, decisions, events, services, collections };
      });
    } catch (error) { reason = diagnostics.sectionFailed("lead-report-finance", error); }
    try {
      outcomes = await tx.transaction(async scope => {
        const completions = await diagnostics.read("lead-report-completions", () => scope.select({
          quoteId: quoteServiceCompletions.quoteId, serviceId: quoteServiceCompletions.serviceId,
          actorId: quoteServiceCompletions.actorId, completedAt: quoteServiceCompletions.completedAt,
          evidenceReference: quoteServiceCompletions.evidenceReference,
        }).from(quoteServiceCompletions).where(
          and(inArray(quoteServiceCompletions.quoteId, ids), lte(quoteServiceCompletions.completedAt, now))));
        const physical = await diagnostics.read("lead-report-physical", () => scope.select({ quoteId: servicePhysicalCompletions.quoteId,
          serviceId: servicePhysicalCompletions.serviceId, actorId: servicePhysicalCompletions.actorId,
          evidenceReference: servicePhysicalCompletions.evidenceReference, completedAt: servicePhysicalCompletions.completedAt,
        }).from(servicePhysicalCompletions).where(inArray(servicePhysicalCompletions.quoteId, ids)));
        return { completions, physical };
      });
    } catch (error) {
      const outcomeReason = diagnostics.sectionFailed("lead-report-outcomes", error);
      if (reason !== "schema_or_access_required") reason = outcomeReason;
    }
    const report = aggregateLeadGeneratorReport({ leads, undatedSubmitted: Number(result.rows[0].undated), finance, outcomes, reason }, viewerId, filters, now);
    if (reason) report.coverage.supportReference = diagnostics.supportReference;
    return report;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
  } catch (error) { diagnostics.transactionFailed(error); throw error; }
}

export { leadReportDependencyReason };
