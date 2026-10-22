import { eq, sql } from "drizzle-orm";
import { assistedDraftClosures, quotes } from "@shared/schema";
import { db, inDatabaseTransaction } from "../db";
import type { Quote } from "@shared/schema";

export class AssistedDraftError extends Error {
  constructor(public code: string, public status: number, message: string) { super(message); }
}

/** Read-only capability check. Never install migrations at application startup. */
export async function assistedDiscardReady() {
  const result = await db.execute(sql`
    SELECT current_setting('transaction_read_only')='off'
      AND to_regclass('public.assisted_draft_closures') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='quotes'::regclass
        AND tgname='assisted_closed_quote_guard' AND tgenabled='O')
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='inventory_items'::regclass
        AND tgname='assisted_closed_child_guard' AND tgenabled='O')
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('assisted_draft_closures')
        AND tgname='assisted_closure_guard' AND tgenabled='O')
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('assisted_draft_closures')
        AND tgname='assisted_closure_audit' AND tgenabled='O')
      AND NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname IN ('quote_activity_log','quote_status_history')
        AND NOT EXISTS (SELECT 1 FROM pg_trigger g
          WHERE g.tgrelid=c.oid AND g.tgname='assisted_closed_history_guard' AND g.tgenabled='O')
      )
      AND (SELECT count(*)=3 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='assisted_draft_closures' AND column_name IN ('quote_id','discarded_by','discarded_at'))
      AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns c
        WHERE c.table_schema='public' AND c.column_name='quote_id'
          AND c.table_name IN ('quote_services','quote_add_ons',
            'quote_intake_attachments','quote_documents','quote_calculations','crm_outbox','pre_quote_notifications','quote_followup_attempts',
            'operational_services','quote_bids',
            'quote_invitations','quote_offer_revisions','quote_final_offer_states','quote_customer_decisions','guest_quote_submissions',
            'payments','quote_payment_receipts','quote_finance_events','quote_offer_payment_windows',
            'quote_cancellations','quote_refunds','toku_links')
          AND NOT EXISTS (SELECT 1 FROM pg_trigger g
            WHERE g.tgrelid=to_regclass(c.table_name) AND g.tgname='assisted_closed_child_guard' AND g.tgenabled='O')
      ) AS ready`);
  return result.rows[0]?.ready === true;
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

export async function discardAssistedDraft(id: string, actorId: string) {
  if (!await assistedDiscardReady()) throw new AssistedDraftError("ASSISTED_DISCARD_UNAVAILABLE", 503, "Discard is unavailable. An administrator must verify its schema and write safeguards. Nothing changed.");
  return inDatabaseTransaction(async () => {
    const [quote] = await db.select().from(quotes).where(eq(quotes.id, id)).for("update");
    if (!quote || quote.quoteOrigin !== "assisted") throw new AssistedDraftError("DRAFT_NOT_FOUND", 404, "Assisted draft not found");
    const [previous] = await db.select().from(assistedDraftClosures).where(eq(assistedDraftClosures.quoteId, id));
    if (previous) return previous;
    // Eligibility, related commitments, immutability and the single audit event
    // are enforced by the migration, under this same parent-row lock.
    try {
      const [closure] = await db.insert(assistedDraftClosures).values({ quoteId: id, discardedBy: actorId }).returning();
      return closure;
    } catch (error: any) {
      if (error?.cause?.code === "23514" || error?.code === "23514")
        throw new AssistedDraftError("DRAFT_NOT_DISCARDABLE", 409, "Only active assisted drafts without submitted, payment or operational commitments can be discarded. Reload Quotes.");
      throw error;
    }
  });
}
