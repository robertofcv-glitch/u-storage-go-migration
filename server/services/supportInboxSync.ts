import type { PoolClient } from "pg";
import { pool as businessPool } from "../db";
import { inboxPool as pool, sharedMailboxKey, assertInboxProviderActivationAllowed } from "./supportInboxStore";
import { SUPPORT_MAILBOX, emailAddress } from "@shared/emailInbox";
import { mailboxTransaction, requireMailbox, activeMailbox, ensureSharedMailbox } from "./supportInboxRepository";
import { reconcileTicketEnvironments } from "./supportInboxEnvironments";
import { gmailProvider, InboxError, verifyBoundProvider, type GmailProvider, type Mailbox, type ProviderMessage } from "./supportGmailProvider";
import { parseProviderRaw } from "./supportInboxMime";
import { trackWorker, workerAuthorized } from "./workerExecution";

const headers = (message: ProviderMessage, name: string) => message.payload?.headers?.find(h => h.name.toLowerCase() === name)?.value ?? "";
const headerAddresses = (header: string) => (header.match(/[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [])
  .map(x => x.toLowerCase()).filter(x => emailAddress.safeParse(x).success);
export function intakeAllowed(message: ProviderMessage, mailbox: Mailbox) {
  if (!message.id || !message.threadId || !/^\d+$/.test(message.internalDate) ||
      Number(message.internalDate) < mailbox.cutoff.getTime() || Number(message.internalDate) > Date.now() + 300_000)
    return false;
  if (message.labelIds?.some(x => ["DRAFT", "SPAM", "TRASH"].includes(x))) return false;
  const from = headerAddresses(headers(message, "from"));
  const to = [...headerAddresses(headers(message, "to")), ...headerAddresses(headers(message, "cc"))];
  const sent = message.labelIds?.includes("SENT") && from.includes(SUPPORT_MAILBOX);
  const incoming = !message.labelIds?.includes("SENT") && to.includes(SUPPORT_MAILBOX) &&
    (!mailbox.labelId || message.labelIds?.includes(mailbox.labelId));
  return !!(sent || incoming);
}
export function intakeQuery(mailbox: Mailbox) {
  const after = Math.floor(mailbox.cutoff.getTime() / 1000);
  // Label ids are opaque and cannot safely be interpolated as label names.
  // Exact label checking happens on scoped metadata before any body is fetched.
  return `after:${after} {to:${SUPPORT_MAILBOX} cc:${SUPPORT_MAILBOX} from:${SUPPORT_MAILBOX}} -in:spam -in:trash -in:drafts`;
}

async function importMessage(client: PoolClient, mailbox: Mailbox, provider: GmailProvider, id: string) {
  if ((await client.query("SELECT 1 FROM support_email_messages WHERE mailbox_id=$1 AND provider_id=$2", [sharedMailboxKey, id])).rowCount) return;
  const metadata = await provider.get(id, "metadata");
  if (!intakeAllowed(metadata, mailbox) || (metadata.sizeEstimate ?? 0) > 10 * 1024 * 1024) {
    await client.query(`INSERT INTO support_sync_exclusions(mailbox_id,generation,provider_id) VALUES($1,$2,$3)
      ON CONFLICT DO NOTHING`, [mailbox.id, mailbox.generation, id]);
    return;
  }
  const raw = await provider.get(id, "raw");
  if (!raw.raw) throw new InboxError("PROVIDER_FORMAT", "Gmail message content was unavailable", 503);
  const parsed = await parseProviderRaw(raw.raw);
  const outbound = metadata.labelIds?.includes("SENT") && parsed.from === SUPPORT_MAILBOX;
  // Defense in depth: body address parsing must agree with approved intake too.
  if (!outbound && ![...parsed.to, ...parsed.cc].includes(SUPPORT_MAILBOX)) {
    await client.query(`INSERT INTO support_sync_exclusions(mailbox_id,generation,provider_id) VALUES($1,$2,$3)
      ON CONFLICT DO NOTHING`, [mailbox.id, mailbox.generation, id]);
    return;
  }
  const rfcId = parsed.rfcMessageId ?? `<provider-${id.replace(/[^a-zA-Z0-9_-]/g, "")}@gmail.invalid>`;
  if (outbound && parsed.rfcMessageId) {
    const { rows: [local] } = await client.query(`SELECT * FROM support_email_messages WHERE mailbox_id=$1
      AND rfc_message_id=$2 AND origin IN ('human','system') AND direction='outbound'
      AND state IN ('pending','sending','review','accepted') FOR UPDATE`, [sharedMailboxKey, rfcId]);
    if (local) {
      const { rows: [ticket] } = await client.query("SELECT * FROM support_tickets WHERE id=$1 FOR UPDATE", [local.ticket_id]);
      if (ticket.provider_thread_id && ticket.provider_thread_id !== metadata.threadId)
        throw new InboxError("THREAD_CONFLICT", "Gmail thread needs manual reconciliation");
      await client.query("UPDATE support_email_messages SET provider_id=$2,state='accepted' WHERE id=$1", [local.id, id]);
      await client.query("UPDATE support_tickets SET provider_thread_id=$2,updated_at=now() WHERE id=$1", [local.ticket_id, metadata.threadId]);
      // Recovery applies acceptance to the exact stable local intent; never
      // clears a review operation by subject/address matching.
      if (local.intent_key) await businessPool.query(`UPDATE delivery_operations SET state='accepted',provider_id=$2,updated_at=now()
        WHERE key=$1 AND provider='gmail' AND state IN ('sending','review')`,
        [local.intent_key, JSON.stringify({ id, threadId: metadata.threadId })]);
      await reconcileTicketEnvironments(client, local.ticket_id);
      return;
    }
  }
  // Gmail thread identity is authoritative within this mailbox. No address,
  // subject, quote/customer ownership or RFC header based ticket merging.
  const participants = [...new Set([parsed.from, ...parsed.to, ...parsed.cc])].filter(x => x !== SUPPORT_MAILBOX);
  const { rows: [ticket] } = await client.query(`INSERT INTO support_tickets(mailbox_id,provider_thread_id,subject,participants)
    VALUES($1,$2,$3,$4) ON CONFLICT(mailbox_id,provider_thread_id) DO UPDATE SET provider_thread_id=excluded.provider_thread_id
    RETURNING *`, [sharedMailboxKey, metadata.threadId, parsed.subject, JSON.stringify(participants)]);
  const inserted = await client.query(`INSERT INTO support_email_messages(mailbox_id,generation,ticket_id,provider_id,rfc_message_id,
    parent_rfc_id,"references",origin,direction,from_address,sender_name,to_addresses,cc_addresses,reply_to_addresses,subject,body,attachments,state,created_at,source_environment)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
    ON CONFLICT(mailbox_id,provider_id) DO NOTHING RETURNING id`,
    [sharedMailboxKey, mailbox.generation, ticket.id, id, rfcId, parsed.parentRfcId, JSON.stringify(parsed.references),
      outbound ? "mailbox" : "customer", outbound ? "outbound" : "inbound", parsed.from, parsed.senderName,
      JSON.stringify(parsed.to), JSON.stringify(parsed.cc), JSON.stringify(parsed.replyTo), parsed.subject, parsed.body,
      JSON.stringify(parsed.attachments), outbound ? "accepted" : "received", new Date(Number(metadata.internalDate)),
      outbound ? parsed.environment ?? "unclassified" : "unclassified"]);
  if (inserted.rowCount) {
    // Duplicate refresh of an old reply must not reopen a ticket again.
    await client.query(`UPDATE support_tickets SET status=CASE WHEN $2 THEN status ELSE 'open' END,
      participants=$3,updated_at=GREATEST(updated_at,$4) WHERE id=$1`,
      [ticket.id, !!outbound, JSON.stringify([...new Set([...ticket.participants, ...participants])]), new Date(Number(metadata.internalDate))]);
  }
  await reconcileTicketEnvironments(client, ticket.id);
}

/** One small persisted page per invocation. Read readiness is independent of
 * MIGRATION_MODE (outbound guard), but still requires explicit owner intake approval. */
export async function syncSupportInbox(provider: GmailProvider = gmailProvider()) {
  assertInboxProviderActivationAllowed();
  try {
    return await mailboxTransaction(async (client, mailbox) => {
      requireMailbox(mailbox);
      if (!mailbox.readEnabled || !mailbox.verifiedAt) throw new InboxError("INTAKE_PAUSED", "Mailbox intake is paused.", 423);
      if (mailbox.retryAt && mailbox.retryAt.getTime() > Date.now()) return { state: "backoff", retryAt: mailbox.retryAt };
      const profile = await verifyBoundProvider(mailbox, provider);
      await ensureSharedMailbox(client, mailbox);
      const deadline = Date.now() + 25_000;
      let ids: string[], next: string | undefined, history: string;
      if (mailbox.historyId) {
        try {
          const page = await provider.history({ startHistoryId: mailbox.historyId, pageToken: mailbox.pageToken ?? undefined, maxResults: 10 });
          const relabeled = (page.history ?? []).flatMap(h => (h.labelsAdded ?? []).map(x => x.message.id));
          if (relabeled.length) await client.query(`DELETE FROM support_sync_exclusions
            WHERE mailbox_id=$1 AND generation=$2 AND provider_id=ANY($3::text[])`, [mailbox.id, mailbox.generation, relabeled]);
          ids = [...new Set((page.history ?? []).flatMap(h => [...(h.messagesAdded ?? []), ...(h.labelsAdded ?? [])].map(x => x.message.id)))];
          next = page.nextPageToken; history = page.historyId;
        } catch (error) {
          if (!(error instanceof InboxError) || error.code !== "CURSOR_EXPIRED") throw error;
          await client.query(`UPDATE support_mailboxes SET history_id=NULL,page_token=NULL,bootstrap_history_id=NULL,
            sync_error='cursor_expired_scoped_resync' WHERE id=$1`, [mailbox.id]);
          return { state: "scoped_resync_required" };
        }
      } else {
        if (!mailbox.bootstrapHistoryId) {
          await client.query("UPDATE support_mailboxes SET bootstrap_history_id=$2 WHERE id=$1", [mailbox.id, profile.historyId]);
        }
        const page = await provider.list({ q: intakeQuery(mailbox), pageToken: mailbox.pageToken ?? undefined, maxResults: 10 });
        ids = (page.messages ?? []).map(x => x.id); next = page.nextPageToken;
        history = mailbox.bootstrapHistoryId ?? profile.historyId;
      }
      // A history record can contain arbitrarily many additions. Limit work,
      // preserving the page cursor on a partial pass; dedup makes replay safe.
      let processed = 0;
      for (const id of ids) {
        const exists = (await client.query(`SELECT 1 FROM support_email_messages WHERE mailbox_id=$1 AND provider_id=$2
          UNION ALL SELECT 1 FROM support_sync_exclusions WHERE mailbox_id=$4 AND provider_id=$2 AND generation=$3`,
          [sharedMailboxKey, id, mailbox.generation, mailbox.id])).rowCount;
        if (exists) continue;
        if (processed >= 10 || Date.now() > deadline) return { state: "partial", imported: processed };
        await importMessage(client, mailbox, provider, id);
        processed++;
      }
      await client.query(`UPDATE support_mailboxes SET page_token=$2,history_id=$3,
        bootstrap_history_id=CASE WHEN $2::text IS NULL THEN NULL ELSE bootstrap_history_id END,
        last_synced_at=now(),sync_error=NULL,retry_at=NULL WHERE id=$1`,
        [mailbox.id, next ?? null, next ? mailbox.historyId : history]);
      return { state: next ? "more" : "fresh", imported: processed };
    });
  } catch (error) {
    if (error instanceof InboxError && ["MAILBOX_BUSY", "INTAKE_PAUSED", "MAILBOX_NOT_CONFIGURED"].includes(error.code)) throw error;
    const code = error instanceof InboxError ? error.code : "SYNC_FAILED";
    // Avoid provider bodies and message content in diagnostics. Retry only reads.
    await pool.query(`UPDATE support_mailboxes SET sync_error=$2,
      retry_at=CASE WHEN $2 IN ('RATE_LIMITED','PROVIDER_UNAVAILABLE','SYNC_FAILED') THEN now()+interval '1 minute' ELSE NULL END,
      verified_at=CASE WHEN $2 IN ('CONNECTION_CHANGED','WRONG_MAILBOX','PROVIDER_PERMISSION') THEN NULL ELSE verified_at END
      WHERE id=$1`, [(await activeMailbox())?.id ?? "", code]).catch(() => {});
    throw error;
  }
}
export async function invokeSupportSync(header: string | undefined) {
  if (!workerAuthorized(header)) return { status: 401, state: "unauthorized" };
  const mailbox = await activeMailbox();
  requireMailbox(mailbox);
  if (!mailbox.readEnabled || !mailbox.verifiedAt) throw new InboxError("INTAKE_PAUSED", "Mailbox intake is paused.", 423);
  // Sync owns a common support-store lock, not an environment-local business
  // worker lease. Read approval is independent of the outbound migration guard.
  const result = await trackWorker(() => syncSupportInbox());
  return { status: 200, ...result };
}
