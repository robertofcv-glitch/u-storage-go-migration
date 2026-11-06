import { eq, sql } from "drizzle-orm";
import { assistedDraftClosures, quotes } from "@shared/schema";
import { db, inDatabaseTransaction } from "../db";
import type { Quote } from "@shared/schema";
import { inspectAssistedDiscardReadiness } from "./assistedDiscardReadiness";
import { getPlatformAdminAccess } from "../authMiddleware";
import { isAssistedDiscardApproved } from "../quotePersistenceContext";
import { canCaptureAssistedQuotes, hasPlatformManagement } from "@shared/platformAdmin";
import { quoteAuditContext } from "../quoteAuditContext";
export { inspectAssistedDiscardReadiness } from "./assistedDiscardReadiness";

export async function assistedDiscardActor(actorId: string, activeRole?: string | null) {
  const access = await getPlatformAdminAccess(actorId, activeRole);
  return {
    actorId, superadmin: access.effectivePermissions.includes("*"),
    sales: access.effectivePermissions.includes("module:quotes"),
    capture: canCaptureAssistedQuotes(access.effectivePermissions),
    manage: hasPlatformManagement(access.effectivePermissions, "action:quotes:manage"),
  };
}
export function canAccessQuoteDraft(_quote: Pick<Quote, "createdByAdminId"> & { quoteOrigin?: string | null },
  actor: Pick<Awaited<ReturnType<typeof assistedDiscardActor>>, "actorId" | "sales" | "superadmin">) {
  // All starts belong in the authorized Commercial worklist. Unresolved
  // origins remain visible for review, without acquiring submission/discard
  // authority by being listed.
  return actor.superadmin || actor.sales;
}
export function isContinuableSalesOrigin(origin: string | null | undefined) {
  return origin === "public" || origin === "assisted";
}
/** Viewing the shared worklist never transfers another person's capture rights.
 * Follow-up assignment, company membership and acting-employee aliases are not
 * creator evidence. Cross-creator work requires current quote management. */
export function canContinueQuoteDraft(
  quote: Pick<Quote, "createdByAdminId" | "quoteOrigin">,
  actor: Awaited<ReturnType<typeof assistedDiscardActor>>,
) {
  return actor.superadmin || actor.manage || (actor.capture && quote.quoteOrigin === "assisted" &&
    !!quote.createdByAdminId && quote.createdByAdminId === actor.actorId);
}
export function canAccessAssistedDraft(quote: Pick<Quote, "quoteOrigin" | "createdByAdminId">,
  actor: Pick<Awaited<ReturnType<typeof assistedDiscardActor>>, "actorId" | "sales" | "superadmin">) {
  return quote.quoteOrigin === "assisted" && canAccessQuoteDraft(quote, actor);
}
// Team collaboration never transfers the separate creator-only discard right.
export function canDiscardAssistedDraft(quote: Pick<Quote, "quoteOrigin" | "createdByAdminId">,
  actor: Awaited<ReturnType<typeof assistedDiscardActor>>) {
  return quote.quoteOrigin === "assisted" && (actor.superadmin ||
    (actor.capture && !!quote.createdByAdminId && quote.createdByAdminId === actor.actorId));
}

export async function assertAssistedDraftAccess(id: string, actorId: string, activeRole?: string | null,
  operation: "access" | "write" | "discard" = "access", allowPublic = false) {
  // Authorization must not depend on inventory, pricing or other intake fields.
  // Missing ownership evidence must still fail closed.
  const [quote] = await db.select({
    id: quotes.id, quoteOrigin: quotes.quoteOrigin,
    isPartial: quotes.isPartial, createdByAdminId: quotes.createdByAdminId,
  }).from(quotes).where(eq(quotes.id, id));
  const actor = await assistedDiscardActor(actorId, activeRole);
  if (!quote || (quote.quoteOrigin !== "assisted" && !(allowPublic && quote.quoteOrigin === "public")))
    throw new AssistedDraftError("DRAFT_NOT_FOUND", 404, "Started quote not found");
  // Submitted quotes keep their existing review/follow-up authority. The
  // ownership restriction here is for drafts, not the shared sales pipeline.
  if (operation === "access" && !quote.isPartial) return;
  if (!(operation === "discard" ? canDiscardAssistedDraft(quote, actor)
    : operation === "write" ? canContinueQuoteDraft(quote, actor) : canAccessQuoteDraft(quote, actor)))
    throw new AssistedDraftError(operation === "discard" ? "ASSISTED_DISCARD_FORBIDDEN" : "ASSISTED_DRAFT_FORBIDDEN",
      403, operation === "discard" ? "Only the original creator or a superadmin may discard this draft."
        : "Capture is limited to leads you created. Working on another creator's lead requires quote-management authority.");
  if (operation === "write") {
    quoteAuditContext.getStore()?.platformRequirements?.add("module:quotes");
    quoteAuditContext.getStore()?.platformRequirements?.add(actor.manage
      ? "action:quotes:manage" : "capability:quotes:assisted");
  }
}

export async function assertAssistedDiscardAccess(id: string, actorId: string, activeRole?: string | null, allOrigins = false) {
  if (allOrigins) {
    const actor = await assistedDiscardActor(actorId, activeRole);
    if (!actor.superadmin) throw new AssistedDraftError("ASSISTED_DISCARD_FORBIDDEN", 403, "Only a superadmin may discard customer-created drafts.");
    return;
  }
  return assertAssistedDraftAccess(id, actorId, activeRole, "discard");
}

export class AssistedDraftError extends Error {
  constructor(public code: string, public status: number, message: string) { super(message); }
}

/** Read-only capability check. Never install migrations at application startup. */
export async function assistedDiscardReady(allOrigins = false) {
  if (!isAssistedDiscardApproved()) return false;
  const readiness = await inspectAssistedDiscardReadiness(db, allOrigins);
  return readiness.schemaReady && readiness.writable;
}

export async function discardedDraftIds(): Promise<Set<string>> {
  const table = await db.execute(sql`SELECT to_regclass('public.assisted_draft_closures') AS name`);
  if (!table.rows[0]?.name) return new Set();
  return new Set((await db.select().from(assistedDraftClosures)).map(row => row.quoteId));
}

export async function assertDraftOpen(id: string) {
  // A missing rollout must not break existing draft reads/edits; discard itself
  // fails closed. Once installed the DB guards remain authoritative for races.
  const table = await db.execute(sql`SELECT to_regclass('public.assisted_draft_closures') AS name`);
  if (!table.rows[0]?.name) return;
  const [closure] = await db.select().from(assistedDraftClosures).where(eq(assistedDraftClosures.quoteId, id));
  if (closure) throw new AssistedDraftError("ASSISTED_DRAFT_DISCARDED", 410, "This draft was discarded. Its history is retained. Return to Quotes.");
}

export async function withActiveAssistedDraft<T>(id: string, work: (quote: Quote) => Promise<T>, options: { allowSubmitted?: boolean; allowPublic?: boolean } = {}) {
  return inDatabaseTransaction(async () => {
    const [quote] = await db.select().from(quotes).where(eq(quotes.id, id)).for("update");
    if (!quote || (quote.quoteOrigin !== "assisted" && !(options.allowPublic && quote.quoteOrigin === "public")))
      throw new AssistedDraftError("DRAFT_NOT_FOUND", 404, "Started quote not found");
    const context = quoteAuditContext.getStore();
    if (!context?.actorId)
      throw new AssistedDraftError("ASSISTED_ACTOR_REQUIRED", 403, "Verified staff authority required");
    // Recheck against the locked row, not a previously fetched creator or form.
    const actor = await assistedDiscardActor(context.actorId, context.platformRole);
    if (!canContinueQuoteDraft(quote, actor))
      throw new AssistedDraftError("ASSISTED_DRAFT_FORBIDDEN", 403,
        "Capture is limited to leads you created. Quote-management authority is required for other leads.");
    await assertDraftOpen(id);
    if (quote.isPartial && quote.commercialStage && quote.commercialStage !== "draft")
      throw new AssistedDraftError("DRAFT_ALREADY_SUBMITTED", 409, "A formal commercial stage already exists. Return to Quotes.");
    if (!quote.isPartial && !options.allowSubmitted) throw new AssistedDraftError("DRAFT_ALREADY_SUBMITTED", 409, "Quote is already finalized. Return to Quotes.");
    const { readExistingStorageMetadata } = await import("./existingStorageMetadata");
    return work(await readExistingStorageMetadata(quote));
  });
}

export async function discardAssistedDraft(id: string, actorId: string, activeRole?: string | null, allOrigins = false) {
  return inDatabaseTransaction(async () => {
    const [quote] = await db.select().from(quotes).where(eq(quotes.id, id)).for("update");
    if (!quote || (!allOrigins && quote.quoteOrigin !== "assisted")) throw new AssistedDraftError("DRAFT_NOT_FOUND", 404, "Draft not found");
    const actor = await assistedDiscardActor(actorId, activeRole);
    if (allOrigins ? !actor.superadmin : !canDiscardAssistedDraft(quote, actor))
      throw new AssistedDraftError("ASSISTED_DISCARD_FORBIDDEN", 403, "Only the original creator or a superadmin may discard this draft.");
    if (!await assistedDiscardReady(allOrigins)) throw new AssistedDraftError("ASSISTED_DISCARD_UNAVAILABLE", 503, "Discard is unavailable. An administrator must verify its schema and write safeguards. Nothing changed.");
    const [previous] = await db.select().from(assistedDraftClosures).where(eq(assistedDraftClosures.quoteId, id));
    if (previous) return previous;
    // Eligibility, related commitments, immutability and the single audit event
    // are enforced by the migration, under this same parent-row lock.
    try {
      const [closure] = await db.insert(assistedDraftClosures).values({ quoteId: id, discardedBy: actorId }).returning();
      return closure;
    } catch (error: any) {
      if (error?.cause?.code === "23514" || error?.code === "23514")
        throw new AssistedDraftError("DRAFT_NOT_DISCARDABLE", 409, "Only active drafts without submitted, payment or operational commitments can be discarded. Reload Quotes.");
      throw error;
    }
  });
}
