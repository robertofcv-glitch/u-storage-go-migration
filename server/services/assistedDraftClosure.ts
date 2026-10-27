import { eq, sql } from "drizzle-orm";
import { assistedDraftClosures, quotes } from "@shared/schema";
import { db, inDatabaseTransaction } from "../db";
import type { Quote } from "@shared/schema";
import { inspectAssistedDiscardReadiness } from "./assistedDiscardReadiness";
import { getPlatformAdminAccess } from "../authMiddleware";
import { isAssistedDiscardApproved } from "../quotePersistenceContext";
export { inspectAssistedDiscardReadiness } from "./assistedDiscardReadiness";

export async function assistedDiscardActor(actorId: string, activeRole?: string | null) {
  const access = await getPlatformAdminAccess(actorId, activeRole);
  return {
    actorId, superadmin: access.effectivePermissions.includes("*"),
    sales: access.effectivePermissions.includes("module:quotes"),
  };
}
export function canAccessQuoteDraft(quote: Pick<Quote, "createdByAdminId">,
  actor: Awaited<ReturnType<typeof assistedDiscardActor>>) {
  return actor.superadmin || (actor.sales && !!quote.createdByAdminId && quote.createdByAdminId === actor.actorId);
}
export function canAccessAssistedDraft(quote: Pick<Quote, "quoteOrigin" | "createdByAdminId">,
  actor: Awaited<ReturnType<typeof assistedDiscardActor>>) {
  return quote.quoteOrigin === "assisted" && canAccessQuoteDraft(quote, actor);
}
export const canDiscardAssistedDraft = canAccessAssistedDraft;

export async function assertAssistedDraftAccess(id: string, actorId: string, activeRole?: string | null, operation: "access" | "discard" = "access") {
  // Authorization must not depend on inventory, pricing or other intake fields.
  // Missing ownership evidence must still fail closed.
  const [quote] = await db.select({
    id: quotes.id, quoteOrigin: quotes.quoteOrigin,
    isPartial: quotes.isPartial, createdByAdminId: quotes.createdByAdminId,
  }).from(quotes).where(eq(quotes.id, id));
  const actor = await assistedDiscardActor(actorId, activeRole);
  if (!quote || quote.quoteOrigin !== "assisted") throw new AssistedDraftError("DRAFT_NOT_FOUND", 404, "Assisted draft not found");
  // Submitted quotes keep their existing review/follow-up authority. The
  // ownership restriction here is for drafts, not the shared sales pipeline.
  if (operation === "access" && !quote.isPartial) return;
  if (!canDiscardAssistedDraft(quote, actor))
    throw new AssistedDraftError(operation === "discard" ? "ASSISTED_DISCARD_FORBIDDEN" : "ASSISTED_DRAFT_FORBIDDEN",
      403, "Only the original creator or a superadmin may access this draft.");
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

export async function withActiveAssistedDraft<T>(id: string, work: (quote: Quote) => Promise<T>, options: { allowSubmitted?: boolean } = {}) {
  return inDatabaseTransaction(async () => {
    const [quote] = await db.select().from(quotes).where(eq(quotes.id, id)).for("update");
    if (!quote || quote.quoteOrigin !== "assisted") throw new AssistedDraftError("DRAFT_NOT_FOUND", 404, "Assisted draft not found");
    await assertDraftOpen(id);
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
