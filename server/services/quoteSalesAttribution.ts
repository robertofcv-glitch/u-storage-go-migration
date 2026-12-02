import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { quotes, quoteActivityLog, quoteAuditEvents, quoteStatusHistory } from "@shared/schema";
import { isSalesDraft, type SalesQuoteLike } from "@shared/quoteSalesWorkspace";

type AttributionQuote = SalesQuoteLike & { quoteOrigin?: string | null; createdByAdminId?: string | null };
type Submission = { quoteId: string; actorId?: string | null; actorType?: string | null; actionType: string; createdAt: Date | string; id: string; metadata?: unknown };
type SubmissionAudit = { quoteId: string; actorId?: string | null; actorType?: string | null; eventType: string; changes: unknown; createdAt: Date | string; id: string; revision?: number | null };
export type SalesAttribution = { mine: string[]; unknown: string[]; scope: "all_available_history" };

/** Reuses funnel creator provenance for assisted captures and timeline's
 * event-time staff classification for other submissions. Neither customer
 * identity, current owner nor present-day staff membership proves submission. */
export function projectSalesAttribution(records: AttributionQuote[], events: Submission[], staffId: string, audits: SubmissionAudit[] = []): SalesAttribution {
  const submissions = new Map<string, Submission[]>();
  const quoteById = new Map(records.map(q => [q.id, q]));
  const initializedRevisions = new Set(events.flatMap(event => {
    if (event.actionType !== "commercial.classification_initialized") return [];
    const revision = (event.metadata as { initializedVersion?: unknown } | null)?.initializedVersion;
    return typeof revision === "number" && Number.isInteger(revision) && revision >= 0
      ? [JSON.stringify([event.quoteId, revision])] : [];
  }));
  const submissionRevisions = new Set(events.flatMap(event => {
    const revision = (event.metadata as { submissionRevision?: unknown } | null)?.submissionRevision;
    return event.actionType === "quote_submitted" && typeof revision === "number" && Number.isInteger(revision)
      ? [JSON.stringify([event.quoteId, revision])] : [];
  }));
  const auditSubmissions: Submission[] = audits.flatMap(a => {
    const changes = a.changes as { commercial_stage?: { before?: unknown; after?: unknown } } | null;
    if (!a.eventType.startsWith("quotes.") || changes?.commercial_stage?.after !== "submitted_new") return [];
    // A claim initializes historical workflow, not a new customer submission.
    // Match the exact quote/revision; keep genuine earlier/later submissions.
    if (a.revision != null && initializedRevisions.has(JSON.stringify([a.quoteId, a.revision]))) return [];
    // The role-typed event and generic audit describe the same new submission.
    // Prefer exact revision evidence, never a later unrelated employee action.
    if (a.revision != null && submissionRevisions.has(JSON.stringify([a.quoteId, a.revision]))) return [];
    // Audit triggers record a generic "user", not a staff role. Only immutable
    // creator provenance can resolve that generic identity as staff, as in the
    // opportunity timeline. A non-creator generic actor remains unknown.
    const staffCreator = a.actorId && a.actorId === quoteById.get(a.quoteId)?.createdByAdminId;
    return [{ ...a, actionType: "quote_submitted", actorType: staffCreator ? "admin" : a.actorType }];
  });
  for (const event of [...events, ...auditSubmissions]) {
    if (event.actionType !== "quote_submitted") continue;
    const list = submissions.get(event.quoteId) || [];
    list.push(event); submissions.set(event.quoteId, list);
  }
  const result: SalesAttribution = { mine: [], unknown: [], scope: "all_available_history" };
  for (const q of new Map(records.map(q => [q.id, q])).values()) {
    if (isSalesDraft(q)) continue;
    // Earliest submission establishes immutable credit; repeats never assign
    // a second employee credit. Missing actor evidence stays unknown.
    const first = submissions.get(q.id)?.sort((a, b) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id.localeCompare(b.id))[0];
    // Closing an unfinished request is not submission, even for its creator.
    if (q.isPartial && (q.commercialState ?? q.commercialStage) === "lost" && !first) continue;
    const creator = q.quoteOrigin === "assisted" ? q.createdByAdminId : null;
    const staffSubmission = first && ["admin", "staff", "employee"].includes(first.actorType || "") && first.actorId;
    const credited = creator || staffSubmission;
    if (credited === staffId) result.mine.push(q.id);
    else if (!credited && (!first?.actorId || !["client", "customer", "mover", "partner", "automated"].includes(first.actorType || "")))
      result.unknown.push(q.id);
  }
  return result;
}

export async function getSalesAttribution(staffId: string): Promise<SalesAttribution> {
  // Initialization audit and its non-submission marker commit together.
  // Read them in one snapshot so a concurrent claim cannot expose just one.
  // Configure BEGIN itself: request audit context runs set_config immediately
  // after BEGIN, so a later SET TRANSACTION would already be too late.
  return db.transaction(async tx => {
  // Batched submission-only history reads, no per-card audit/finance requests.
  // True drafts (including discarded drafts) are excluded; an explicit
  // submitted commercial stage takes precedence over a stale partial flag.
  const records = await tx.select({ id: quotes.id, isPartial: quotes.isPartial, commercialStage: quotes.commercialStage,
    quoteOrigin: quotes.quoteOrigin, createdByAdminId: quotes.createdByAdminId }).from(quotes);
  const submitted = records.filter(q => !isSalesDraft(q));
  if (!submitted.length) return projectSalesAttribution([], [], staffId);
  const ids = submitted.map(q => q.id);
  const [events, audits, history] = await Promise.all([tx.select({
    id: quoteActivityLog.id, quoteId: quoteActivityLog.quoteId, actorId: quoteActivityLog.actorId,
    actorType: quoteActivityLog.actorType, actionType: quoteActivityLog.actionType, createdAt: quoteActivityLog.createdAt,
    metadata: quoteActivityLog.metadata,
  }).from(quoteActivityLog).where(and(inArray(quoteActivityLog.quoteId, ids),
    inArray(quoteActivityLog.actionType, ["quote_submitted", "commercial.classification_initialized"]))),
  tx.select().from(quoteAuditEvents).where(and(inArray(quoteAuditEvents.quoteId, ids),
    sql`${quoteAuditEvents.changes}->'commercial_stage'->>'after' = 'submitted_new'`)),
  tx.select().from(quoteStatusHistory).where(and(inArray(quoteStatusHistory.quoteId, ids), eq(quoteStatusHistory.toStatus, "submitted_new"))),
  ]);
  return projectSalesAttribution(submitted, [...events, ...history.map(h => ({ ...h, actionType: "quote_submitted" }))], staffId, audits);
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
