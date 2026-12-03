import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool as businessPool } from "../db";
import { inboxPool as pool, sharedMailboxKey, assertInboxProviderActivationAllowed } from "./supportInboxStore";
import { assertOutboundAllowed } from "../migrationSafety";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME, newConversationInput, replyInput, emailAddress } from "@shared/emailInbox";
import { durableDelivery, fingerprint, classifyProviderCall, BeforeProviderDispatch, markBeforeProviderDispatch } from "./durableDelivery";
import { buildMime, safeMailText, validateAttachments, type StoredAttachment } from "./supportInboxMime";
import { gmailProvider, InboxError, verifyBoundProvider, type GmailProvider, type Mailbox } from "./supportGmailProvider";
import { mailboxTransaction, requireMailbox, ticketForMailbox, auditInbox, messageDto, ensureSharedMailbox, inboxEnvironment, mailboxKey } from "./supportInboxRepository";
import { outgoingMailbox } from "./supportOutgoingMailbox";

export type AutomationContext = {
  policy: "transactional" | "conversational"; ticketId?: string; quoteId?: string; templateKey?: string;
  /** Source-cutoff enforcement without associating internal tests with customer activity. */
  sourceQuoteId?: string;
  plainText?: string;
  /** Explicit staff-only status notices can include reviewed CC recipients. */
  cc?: string[];
};
export function intentIdentity(value: unknown) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9:_-]{8,200}$/.test(value))
    throw new InboxError("INTENT_REQUIRED", "A stable send intent is required", 400);
  return value;
}
function allowedToSend(mailbox: Mailbox) {
  assertInboxProviderActivationAllowed();
  assertOutboundAllowed("Email");
  if (!mailbox.sendEnabled || !mailbox.verifiedAt) throw new InboxError("OUTBOUND_PAUSED", "Email sending is paused", 423);
}
function controlledRecipients(mailbox: Mailbox, to: string[], cc: string[]) {
  if (mailbox.activationRecipient && [...to, ...cc].some(x => x !== mailbox.activationRecipient))
    throw new InboxError("CONTROLLED_TEST_ONLY", "Only the owner-approved controlled-test recipient is allowed", 423);
}
export async function replyRecipients(client: PoolClient, mailbox: Mailbox, ticketId: string, mode: "reply" | "replyAll", lock = true) {
  const ticket = await ticketForMailbox(client, mailbox, ticketId, lock);
  // Parent selection stays stable between preview and send. Latest received or
  // accepted message, excluding failed/pending local intents and private notes.
  const { rows: [parent] } = await client.query(`SELECT * FROM support_email_messages
    WHERE ticket_id=$1 AND state IN ('received','accepted') ORDER BY created_at DESC,id DESC LIMIT 1`, [ticketId]);
  if (!parent) throw new InboxError("NO_REPLY_PARENT", "No received or accepted email is available to reply to.");
  if (parent.rfc_message_id.endsWith("@gmail.invalid>"))
    throw new InboxError("MISSING_PARENT_HEADER", "The original Message-ID is missing; do not fabricate reply threading.");
  const isInbound = parent.direction === "inbound";
  const to: string[] = [...new Set<string>((isInbound
    ? parent.reply_to_addresses?.length ? parent.reply_to_addresses : [parent.from_address]
    : parent.to_addresses).filter((x: string) => x !== SUPPORT_MAILBOX))];
  const cc: string[] = mode === "replyAll" ? [...new Set<string>([
    ...(isInbound ? parent.to_addresses : []), ...parent.cc_addresses,
  ].filter((x: string) => x !== SUPPORT_MAILBOX && !to.includes(x)))] : [];
  if (!to.length || to.length + cc.length > 20 || [...to, ...cc].some(x => !emailAddress.safeParse(x).success))
    throw new InboxError("INVALID_RECIPIENTS", "Recipients need manual review", 400);
  return { parentId: parent.id, to, cc, subject: ticket.subject, from: SUPPORT_MAILBOX, replyTo: SUPPORT_MAILBOX, parent };
}
type SendPayload = {
  to: string[]; cc: string[]; subject: string; body: string; html?: string;
  attachments: StoredAttachment[]; parentRfcId?: string; references: string[];
  ticketId?: string; actorId: string; origin: "human" | "system"; context?: AutomationContext;
  environment?: string;
  customerId?: string;
};
async function insertIntent(client: PoolClient, mailbox: Mailbox, intent: string, hash: string, payload: SendPayload) {
  await ensureSharedMailbox(client, mailbox);
  const key = `support-gmail:${sharedMailboxKey}:${inboxEnvironment()}:${mailbox.generation}:${fingerprint(intent)}`;
  const { rows: [prior] } = await client.query("SELECT * FROM support_email_messages WHERE mailbox_id=$1 AND intent_key=$2",
    [sharedMailboxKey, key]);
  if (prior) {
    if (prior.payload_hash !== hash) throw new InboxError("INTENT_CONFLICT", "Send intent was already used with different content.");
    return prior;
  }
  const { rows: [older] } = await client.query(`SELECT * FROM support_email_messages
    WHERE mailbox_id=$1 AND dispatch_environment=$2 AND intent_key LIKE $3 AND intent_key<>$4 LIMIT 1`,
    [sharedMailboxKey, inboxEnvironment(), `%:${fingerprint(intent)}`, key]);
  if (older) {
    if (older.payload_hash !== hash) throw new InboxError("INTENT_CONFLICT", "Existing send identity has different content.");
    if (older.state === "accepted") return older; // Original evidence, never a new send.
    throw new InboxError("OLD_INTENT_DENIED", "A prior-generation send identity must be reviewed; it cannot be replayed.");
  }
  // Explicit old operation identities never become eligible under a new mailbox.
  if (payload.origin === "system" && (await businessPool.query("SELECT 1 FROM delivery_operations WHERE key=$1",
    [`gmail:${fingerprint(intent)}`])).rowCount)
    throw new InboxError("OLD_INTENT_DENIED", "Existing Gmail operation requires review and will not be moved or resent.");
  let ticket;
  if (payload.ticketId) ticket = await ticketForMailbox(client, mailbox, payload.ticketId);
  else {
     const { rows: [created] } = await client.query(`INSERT INTO support_tickets(mailbox_id,subject,participants,human_takeover,quote_id,link_environment,contact_id)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [sharedMailboxKey, payload.subject, JSON.stringify([...new Set([...payload.to, ...payload.cc])]),
       payload.origin === "human", payload.context?.quoteId ?? null, payload.context?.quoteId || payload.customerId ? inboxEnvironment() : null,
       payload.customerId ?? null]);
    ticket = created;
  }
  const sourceQuoteId = payload.context?.quoteId ?? payload.context?.sourceQuoteId;
  if (sourceQuoteId) {
    const { rows: [quote] } = await businessPool.query("SELECT created_at FROM quotes WHERE id=$1", [sourceQuoteId]);
    if (!quote || new Date(quote.created_at) < mailbox.cutoff) throw new InboxError("HISTORICAL_SOURCE_DENIED", "Historical quote automation is excluded.");
  }
  const rfcId = `<support-${createHash("sha256").update(key).digest("hex")}@u-storagelogistics.com>`;
  const { rows: [row] } = await client.query(`INSERT INTO support_email_messages(mailbox_id,generation,ticket_id,rfc_message_id,parent_rfc_id,
    "references",intent_key,payload_hash,origin,direction,from_address,sender_name,to_addresses,cc_addresses,reply_to_addresses,
    subject,body,attachments,state,actor_id,template_key,automation_policy,source_environment,dispatch_environment)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'outbound',$10,$11,$12,$13,$14,$15,$16,$17,'pending',$18,$19,$20,$21,$22) RETURNING *`,
    [sharedMailboxKey, mailbox.generation, ticket.id, rfcId, payload.parentRfcId ?? null, JSON.stringify(payload.references), key, hash,
      payload.origin, SUPPORT_MAILBOX, SUPPORT_SENDER_NAME, JSON.stringify(payload.to), JSON.stringify(payload.cc), JSON.stringify([SUPPORT_MAILBOX]),
      payload.subject, payload.body, JSON.stringify(payload.attachments), payload.origin === "human" ? payload.actorId : null,
      payload.context?.templateKey ?? null, payload.context?.policy ?? null, payload.environment ?? inboxEnvironment(), inboxEnvironment()]);
  await auditInbox(client, payload.actorId, "email.intent_created", row.id, { origin: payload.origin });
  return row;
}
async function dispatchIntent(id: string, payload: SendPayload, provider: GmailProvider, authorize?: (ticket: any) => void,
  authorizeRecipients?: (to: string[], cc: string[]) => Promise<void>) {
  let durableStarted = false;
  let retainedAttempt = false;
  try {
    return await mailboxTransaction(async (client, mailbox) => {
      requireMailbox(mailbox);
      const { rows: [message] } = await client.query("SELECT * FROM support_email_messages WHERE id=$1 FOR UPDATE", [id]);
      if (!message || message.mailbox_id !== sharedMailboxKey || message.dispatch_environment !== inboxEnvironment())
        throw new InboxError("NOT_FOUND", "Email intent not found in this dispatch environment", 404);
       retainedAttempt = ["accepted", "sending", "review", "cancelled"].includes(message.state);
      const ticket = await ticketForMailbox(client, mailbox, message.ticket_id);
      authorize?.(ticket);
      // Already accepted identities return evidence even if a staff member took
      // over afterward; no new dispatch occurs on this path.
      if (message.state === "accepted") return messageDto(message);
       await authorizeRecipients?.(message.to_addresses, message.cc_addresses);
      if (message.generation !== mailbox.generation || new Date(message.created_at) < mailbox.cutoff ||
          ["cancelled", "review", "sending"].includes(message.state))
        throw new InboxError("SEND_REVIEW_REQUIRED", "Intent is stale or outcome uncertain. Do not resend.");
      allowedToSend(mailbox);
      controlledRecipients(mailbox, message.to_addresses, message.cc_addresses);
      if (message.origin === "system") {
        if (message.automation_policy === "transactional" && mailbox.transactionalPolicy !== "allow")
          throw new InboxError("TRANSACTIONAL_POLICY_PAUSED", "Mandatory transactional notices are paused by the explicit mailbox policy.", 423);
        if (message.automation_policy !== "transactional") {
          const takenOver = ticket.human_takeover || (await client.query(`SELECT 1 FROM support_tickets
            WHERE mailbox_id=$1 AND human_takeover=true AND (participants ?| $2::text[]) LIMIT 1`,
            [sharedMailboxKey, message.to_addresses])).rowCount;
          if (takenOver) throw new InboxError("HUMAN_TAKEOVER", "Conversational automation is blocked by persisted human takeover.", 423);
        }
      }
      await verifyBoundProvider(mailbox, provider);
      const raw = await buildMime({ to: message.to_addresses, cc: message.cc_addresses, subject: message.subject,
        body: message.body, html: payload.html, messageId: message.rfc_message_id, parentRfcId: message.parent_rfc_id ?? undefined,
        references: message.references, attachments: message.attachments, environment: message.source_environment });
      // Stable intent exists before the provider attempt. The durable transport
      // records ambiguous acceptance independently of this transaction.
       durableStarted = true;
       const accepted = await durableDelivery("gmail", message.intent_key, { hash: message.payload_hash },
        () => classifyProviderCall(async () => {
          const result = await provider.send(raw, ticket.provider_thread_id ?? undefined);
          if (!result.id || !result.threadId) throw new Error("Gmail acceptance identifiers missing");
          return JSON.stringify(result);
        })).catch(error => {
           if (error instanceof BeforeProviderDispatch &&
               ["25006", "42501"].includes((error.cause as { code?: string })?.code ?? ""))
            throw markBeforeProviderDispatch(new InboxError("EMAIL_DELIVERY_STORAGE_RESTRICTED",
              "El registro de entregas de correo tiene restricciones de escritura. Revisa ese permiso por separado; no cambies Gmail ni desactives las protecciones de la base de negocio.", 423));
          throw error;
        });
      const result = JSON.parse(accepted);
      if (ticket.provider_thread_id && ticket.provider_thread_id !== result.threadId)
        throw new InboxError("THREAD_CONFLICT", "Accepted email returned an unexpected thread; review provider evidence.");
      await client.query("UPDATE support_tickets SET provider_thread_id=$2,updated_at=now() WHERE id=$1", [ticket.id, result.threadId]);
      const { rows: [updated] } = await client.query("UPDATE support_email_messages SET provider_id=$2,state='accepted' WHERE id=$1 RETURNING *", [message.id, result.id]);
      await auditInbox(client, payload.actorId, "email.gmail_accepted", message.id, { origin: message.origin });
      return messageDto(updated);
    });
  } catch (error) {
    // An authorization failure must not mutate another context's intent.
    if (error instanceof InboxError && ["NOT_FOUND", "INBOX_SCOPE_DENIED"].includes(error.code)) throw error;
    let evidenceUnavailable = false;
    const unavailable = () => { evidenceUnavailable = true; return { rows: [] }; };
    const { rows: [intent] } = await pool.query("SELECT intent_key FROM support_email_messages WHERE id=$1", [id]).catch(unavailable);
    const { rows: [operation] } = await businessPool.query("SELECT state FROM delivery_operations WHERE key=$1", [intent?.intent_key ?? ""]).catch(unavailable);
    // Preserve acceptance/local-write-failed as review, never a fresh intent.
    const state = evidenceUnavailable || operation?.state === "accepted" || operation?.state === "review" || operation?.state === "sending" ? "review" :
      error instanceof InboxError && ["HUMAN_TAKEOVER", "TRANSACTIONAL_POLICY_PAUSED", "SEND_REVIEW_REQUIRED"].includes(error.code) ? "cancelled" : "failed";
    await pool.query("UPDATE support_email_messages SET state=$2 WHERE id=$1 AND state NOT IN ('accepted','cancelled')", [id, state]).catch(() => {});
    if (error instanceof InboxError && ["CONNECTION_CHANGED", "WRONG_MAILBOX", "PROVIDER_PERMISSION"].includes(error.code)) {
      await pool.query(`UPDATE support_mailboxes b SET verified_at=NULL,sync_error=$2
        FROM support_email_messages m WHERE m.id=$1 AND b.id=$3 AND b.generation=m.generation AND m.dispatch_environment=$4`,
        [id, error.code, mailboxKey(), inboxEnvironment()]).catch(() => {});
    }
    if (!durableStarted && retainedAttempt) throw error;
    if (!durableStarted) throw markBeforeProviderDispatch(error);
    throw error;
  }
}
export async function sendStaffEmail(input: unknown, intent: string, actorId: string, ticketId?: string, provider: GmailProvider | (() => GmailProvider) = gmailProvider,
  authorize?: (ticket: any) => void,
  scope?: { customerId?: string; authorizeRecipients: (to: string[], cc: string[]) => Promise<void> }) {
  intentIdentity(intent);
  let payload!: SendPayload;
  const hash = fingerprint(scope?.customerId ? [input, ticketId ?? null, scope.customerId] : [input, ticketId ?? null]);
  const message = await mailboxTransaction(async (client, current) => {
    if (!current) {
      // A missing runtime row must not let invalid/out-of-scope staff requests
      // construct a provider or record an outgoing-only sender approval.
      const parsed = ticketId ? replyInput.parse(input) : newConversationInput.parse(input);
      if (ticketId) {
        const { rows: [ticket] } = await client.query(
          "SELECT * FROM support_tickets WHERE id=$1 AND mailbox_id=$2", [ticketId, sharedMailboxKey]);
        if (!ticket) throw new InboxError("NOT_FOUND", "Conversation not found", 404);
        authorize?.(ticket);
      }
      await scope?.authorizeRecipients(parsed.to, "cc" in parsed ? parsed.cc : []);
    }
    const mailbox = await outgoingMailbox(client, current, provider);
    requireMailbox(mailbox);
    if (ticketId) authorize?.(await ticketForMailbox(client, mailbox, ticketId));
    const key = `support-gmail:${sharedMailboxKey}:${inboxEnvironment()}:${mailbox.generation}:${fingerprint(intent)}`;
    const { rows: [prior] } = await client.query("SELECT * FROM support_email_messages WHERE mailbox_id=$1 AND intent_key=$2", [sharedMailboxKey, key]);
    if (prior) {
       authorize?.(await ticketForMailbox(client, mailbox, prior.ticket_id));
       if (prior.state !== "accepted") await scope?.authorizeRecipients(prior.to_addresses, prior.cc_addresses);
      if (prior.payload_hash !== hash) throw new InboxError("INTENT_CONFLICT", "Send intent was already used with different content.");
      payload = { to: prior.to_addresses, cc: prior.cc_addresses, subject: prior.subject, body: prior.body,
        references: prior.references, attachments: prior.attachments, actorId, origin: "human" };
      return prior;
    }
    allowedToSend(mailbox);
    if (ticketId) {
      if ((await client.query(`SELECT 1 FROM support_email_messages WHERE ticket_id=$1
          AND origin='human' AND state IN ('review','sending') LIMIT 1`, [ticketId])).rowCount)
        throw new InboxError("SEND_REVIEW_REQUIRED", "A previous human reply has an uncertain outcome. Reconcile provider evidence before composing another send.", 409);
      const p = replyInput.parse(input);
      const preview = await replyRecipients(client, mailbox, ticketId, p.mode);
      if (preview.parentId !== p.parentId || fingerprint(preview.to) !== fingerprint(p.to) || fingerprint(preview.cc) !== fingerprint(p.cc))
        throw new InboxError("RECIPIENT_PREVIEW_CHANGED", "Conversation changed; review refreshed recipients before sending.");
      payload = { ...p, subject: preview.subject, attachments: validateAttachments(p.attachments),
        references: [...new Set([...preview.parent.references, preview.parent.rfc_message_id])].slice(-30),
        parentRfcId: preview.parent.rfc_message_id, ticketId, actorId, origin: "human",
        environment: preview.parent.source_environment };
      await client.query("UPDATE support_tickets SET human_takeover=true WHERE id=$1", [ticketId]);
    } else {
      const p = newConversationInput.parse(input);
      payload = { ...p, cc: [], attachments: validateAttachments(p.attachments), references: [], actorId, origin: "human" };
    }
     await scope?.authorizeRecipients(payload.to, payload.cc);
    controlledRecipients(mailbox, payload.to, payload.cc);
     payload.customerId = scope?.customerId;
    return insertIntent(client, mailbox, intent, hash, payload);
  });
  return dispatchIntent(message.id, payload, typeof provider === "function" ? provider() : provider, authorize, scope?.authorizeRecipients);
}
export async function sendAutomatedSupportEmail(
  to: string, subject: string, html: string, attachment?: { filename: string; mimeType: string; data: string },
  operationId?: string, context: AutomationContext = { policy: "conversational" }, provider: GmailProvider = gmailProvider(),
) {
  emailAddress.parse(to);
  const attachments = attachment ? validateAttachments([z.object({
    filename: z.string().max(150).regex(/^[^\\/\r\n\x00-\x1f]+$/),
    mimeType: z.enum(["application/pdf", "image/png", "image/jpeg", "text/plain"]),
    data: z.string().max(7_000_000).regex(/^[A-Za-z0-9+/]*={0,2}$/),
  }).parse(attachment)]) : [];
  // Legacy callers without a business identity keep an exact-content identity
  // across local/HTTP failures. Deliberate identical repeat notices must supply
  // a new explicit operation id; uncertainty is never cured by a random retry.
  const intent = operationId ?? fingerprint([to, subject, html, attachment ?? null, context]);
  const cc = z.array(emailAddress).max(20).parse(context.cc ?? []).filter(address => address.toLowerCase() !== to.toLowerCase());
  const payload: SendPayload = { to: [to], cc, subject, body: context.plainText ?? safeMailText(html), html, attachments,
    references: [], ticketId: context.ticketId, actorId: "system", origin: "system", context };
  const hash = fingerprint([to, subject, html, attachment ?? null, context]);
  const message = await mailboxTransaction(async (client, current) => {
    const mailbox = await outgoingMailbox(client, current, provider);
    requireMailbox(mailbox);
    allowedToSend(mailbox);
    controlledRecipients(mailbox, [to], cc);
    return insertIntent(client, mailbox, intent, hash, payload);
  }).catch(error => { throw markBeforeProviderDispatch(error); });
  return dispatchIntent(message.id, payload, provider);
}
