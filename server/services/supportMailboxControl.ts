import { randomUUID } from "node:crypto";
import { z } from "zod";
import { pool as businessPool } from "../db";
import { inboxPool as pool, sharedMailboxKey, inspectSupportStore, supportStoreError, inboxProviderActivationAllowed, assertInboxProviderActivationAllowed } from "./supportInboxStore";
import type { PoolClient } from "pg";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME, emailAddress, type MailboxStatus, type SwitchPreview } from "@shared/emailInbox";
import { migrationModeEnabled } from "../migrationSafety";
import { fingerprint } from "./durableDelivery";
import { activeMailbox, sharedContentMailbox, auditInbox, inboxEnvironment, mailboxKey, mailboxTransaction, requireMailbox, ensureSharedMailbox } from "./supportInboxRepository";
import { gmailProvider, InboxError, verifyBoundProvider, type GmailProvider } from "./supportGmailProvider";
import type { Mailbox } from "./supportGmailProvider";
import { canReusePlatformEmailSender, verifyPlatformEmailSender } from "./platformEmailSender";

/** Provider records, not proof of external delivery. Owner receipt/routing
 * evidence and release approval are a distinct, subsequent action. */
export async function hasRecordedRoundTrip(mailbox: Mailbox, client: { query: (text: string, values?: any[]) => Promise<any> } = pool) {
  const result = await client.query(`SELECT 1 FROM support_email_messages s
    JOIN support_email_messages c ON c.ticket_id=s.ticket_id AND c.created_at>=s.created_at
    JOIN support_email_messages h ON h.ticket_id=s.ticket_id AND h.created_at>=c.created_at
    WHERE s.mailbox_id=$1 AND s.generation=$2 AND s.dispatch_environment=$4
      AND s.origin='system' AND s.state='accepted' AND s.to_addresses ? $3
      AND c.origin='customer' AND c.state='received' AND c.from_address=$3
      AND h.origin='human' AND h.state='accepted' AND h.generation=$2 AND h.dispatch_environment=$4 LIMIT 1`,
    [sharedMailboxKey, mailbox.generation, mailbox.activationRecipient, inboxEnvironment()]);
  return !!result.rowCount;
}

// Known pre-switch authorization is never a permitted target. Do not revoke it.
export const OLD_GMAIL_CONNECTION = "conn_google-mail_01M46SYGFRKM7WWZV3ZMVCBA6M";
export const previewInput = z.object({
  connectionId: z.string().min(5).max(200).regex(/^[a-zA-Z0-9_-]+$/),
  cutoff: z.string().datetime({ offset: true }),
  labelId: z.string().max(100).regex(/^[a-zA-Z0-9_-]+$/).nullable().optional(),
  affectedBindings: z.array(z.object({
    app: z.string().trim().min(1).max(200), environment: z.enum(["development", "production"]),
  }).strict()).min(1).max(30),
  sharingEvidence: z.string().trim().min(20).max(2000),
  bindingIsolationVerified: z.literal(true),
}).strict();
export async function mailboxStatus(ownerCanConfigure = false, provider?: GmailProvider): Promise<MailboxStatus> {
  const store = await inspectSupportStore();
  let m: Mailbox | null = null, content: Mailbox | null = null;
  let storeReason = store.reason;
  if (store.ready) {
    try { m = await activeMailbox(); content = await sharedContentMailbox(); }
    catch (error) { storeReason = supportStoreError(error).code.toLowerCase(); m = null; content = null; }
  }
  const scopeMatches = !!m && !!content && m.address === content.address &&
    m.address === SUPPORT_MAILBOX && m.cutoff.getTime() === content.cutoff.getTime() && m.labelId === content.labelId;
  let outgoingSender: { connectionId: string } | null = null;
  let senderReason: string | null = null;
  if (store.ready && !storeReason && !m && canReusePlatformEmailSender()) {
    try {
      if (content && content.address !== SUPPORT_MAILBOX) throw new InboxError("WRONG_MAILBOX", "Wrong mailbox.");
      outgoingSender = await verifyPlatformEmailSender(provider);
    } catch (error) {
      senderReason = error instanceof InboxError ? error.code.toLowerCase() : "provider_unavailable";
    }
  }
  const outgoingReady = !!outgoingSender && !migrationModeEnabled();
  return {
    approvedAddress: SUPPORT_MAILBOX, senderName: SUPPORT_SENDER_NAME, from: SUPPORT_MAILBOX, replyTo: SUPPORT_MAILBOX,
    configured: !!m, connectionId: m?.connectionId ?? outgoingSender?.connectionId ?? null, environment: inboxEnvironment(),
    shared: process.env.SUPPORT_INBOX_STORE_MODE !== "replit-production-only", storeReady: store.ready && !storeReason,
    readReady: inboxProviderActivationAllowed() && !!m?.readEnabled && !!m.verifiedAt && scopeMatches,
    // Provider acceptance is unverified until the approved round-trip.
    sendReady: outgoingReady || (inboxProviderActivationAllowed() && !!m?.sendEnabled && !!m.verifiedAt && !migrationModeEnabled() && scopeMatches),
    identityVerified: !!m?.verifiedAt || !!outgoingSender, readEnabled: m?.readEnabled ?? false, sendEnabled: m?.sendEnabled ?? !!outgoingSender,
    cutoff: m?.cutoff.toISOString() ?? content?.cutoff.toISOString() ?? null, labelId: m?.labelId ?? content?.labelId ?? null,
    lastSyncedAt: m?.lastSyncedAt?.toISOString() ?? null, syncError: m?.syncError ?? null,
    retryAt: m?.retryAt?.toISOString() ?? null, generation: m?.generation ?? null,
    transactionalPolicy: m?.transactionalPolicy === "allow" || outgoingSender ? "allow" : "pause",
    controlledRecipient: m?.activationRecipient ?? null,
    roundTripVerified: !!m?.roundTripEvidence || (!!m && await hasRecordedRoundTrip(m)),
    generalReleaseApproved: !!m?.roundTripEvidence && !m.activationRecipient,
    reason: storeReason || senderReason || (outgoingSender ? (outgoingReady ? "outgoing_sender_ready" : "outbound_paused") : !inboxProviderActivationAllowed() ? "prelaunch_paused" : !m ? "owner_authorization_required" :
      !scopeMatches ? "shared_scope_conflict" : !m.verifiedAt ? "identity_verification_required" :
      !m.readEnabled ? "intake_approval_required" : migrationModeEnabled() ? "outbound_paused" :
      !m.sendEnabled ? "sending_approval_required" : "configured_unverified_delivery"),
    ownerCanConfigure,
  };
}
export async function createSwitchPreview(input: unknown, actorId: string): Promise<SwitchPreview> {
  const p = previewInput.parse(input);
  if (p.connectionId === OLD_GMAIL_CONNECTION) throw new InboxError("OLD_CONNECTION_DENIED", "Authorize the NEW mailbox separately; the old authorization cannot be reused.", 400);
  // No historical launch: cutoff can be slightly in the future, never in the past.
  const content = await sharedContentMailbox();
  const matchesShared = !!content && content.cutoff.getTime() === new Date(p.cutoff).getTime() && content.labelId === (p.labelId ?? null);
  if ((!matchesShared && new Date(p.cutoff).getTime() < Date.now()) || new Date(p.cutoff).getTime() > Date.now() + 7 * 86400_000)
    throw new InboxError("FRESH_CUTOFF_REQUIRED", "Choose a future activation cutoff within seven days.", 400);
  if (content && !matchesShared)
    throw new InboxError("SHARED_SCOPE_CONFLICT", "Use the existing shared cutoff and label. Changing shared intake scope needs a separate reviewed global approval.", 423);
  const operations = (await businessPool.query(
    "SELECT state,count(*)::int AS count FROM delivery_operations WHERE provider='gmail' GROUP BY state")).rows;
  const payload = { ...p, address: SUPPORT_MAILBOX, senderName: SUPPORT_SENDER_NAME, environment: inboxEnvironment(),
    oldOperations: operations, rollback: "Pause this app's email intake and sending. Retain mailbox-scoped messages, operation evidence and cursors. Restore only an explicitly approved NEW-mailbox binding with a new generation; do not restore the old sender, replay queues, revoke shared access, or import history." };
  const id = randomUUID(), digest = fingerprint(payload), expiresAt = new Date(Date.now() + 30 * 60_000);
  await pool.query("INSERT INTO support_switch_previews(id,digest,payload,actor_id,expires_at) VALUES($1,$2,$3,$4,$5)",
    [id, digest, JSON.stringify(payload), actorId, expiresAt]);
  return { id, digest, ...payload, labelId: p.labelId ?? null, expiresAt: expiresAt.toISOString() };
}
export async function applySwitch(input: unknown, actorId: string, provider: GmailProvider = gmailProvider()) {
  const p = z.object({ previewId: z.string().uuid(), digest: z.string().length(64), impactApproved: z.literal(true) }).strict().parse(input);
  await mailboxTransaction(async (client, old) => {
    const { rows: [preview] } = await client.query("SELECT * FROM support_switch_previews WHERE id=$1 FOR UPDATE", [p.previewId]);
    if (!preview || preview.actor_id !== actorId || preview.digest !== p.digest || preview.used_at ||
        new Date(preview.expires_at).getTime() < Date.now())
      throw new InboxError("PREVIEW_EXPIRED", "Review a fresh connection-switch preview.");
    const payload = preview.payload;
    if (payload.environment !== inboxEnvironment() || payload.address !== SUPPORT_MAILBOX ||
        payload.connectionId === OLD_GMAIL_CONNECTION || !payload.bindingIsolationVerified)
      throw new InboxError("SWITCH_DENIED", "Mailbox switch is not approved for this environment.");
    // App config only: authorization/binding must already be changed through the
    // supported owner flow. There is no disconnect/revoke endpoint in this app.
    const candidate = { ...(old ?? {}), id: mailboxKey(), address: SUPPORT_MAILBOX, connectionId: payload.connectionId } as any;
    await verifyBoundProvider(candidate, provider);
    if (old && (old.readEnabled || old.sendEnabled)) throw new InboxError("PAUSE_FIRST", "Pause intake and dispatch before switching.");
    await client.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,label_id,approved_by,approval_digest)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT(id) DO UPDATE SET connection_id=excluded.connection_id,sender_name=excluded.sender_name,
      cutoff=excluded.cutoff,label_id=excluded.label_id,generation=support_mailboxes.generation+1,
      read_enabled=false,send_enabled=false,history_id=NULL,page_token=NULL,bootstrap_history_id=NULL,
      verified_at=NULL,last_synced_at=NULL,sync_error=NULL,retry_at=NULL,activation_recipient=NULL,
      round_trip_evidence=NULL,transactional_policy='pause',approved_by=excluded.approved_by,approval_digest=excluded.approval_digest`,
      [mailboxKey(), SUPPORT_MAILBOX, SUPPORT_SENDER_NAME, payload.connectionId, inboxEnvironment(), payload.cutoff, payload.labelId ?? null, actorId, p.digest]);
    // Never promote/replay in-flight or restored intents. Accepted evidence stays.
    await client.query(`UPDATE support_email_messages SET state=CASE WHEN state='sending' THEN 'review' ELSE 'cancelled' END
      WHERE mailbox_id=$1 AND dispatch_environment=$2 AND state IN ('pending','sending','failed')`, [sharedMailboxKey, inboxEnvironment()]);
    await ensureSharedMailbox(client, { ...candidate, senderName: SUPPORT_SENDER_NAME, cutoff: new Date(payload.cutoff),
      labelId: payload.labelId ?? null, approvedBy: actorId, approvalDigest: p.digest });
    await client.query("UPDATE support_switch_previews SET used_at=now() WHERE id=$1", [p.previewId]);
    await businessPool.query("UPDATE email_senders SET is_default=false,is_active=false,updated_at=now()");
    const { rows: [sender] } = await businessPool.query(`INSERT INTO email_senders(email,display_name,is_default,is_active)
      VALUES($1,$2,true,true) ON CONFLICT(email) DO UPDATE SET display_name=excluded.display_name,
      is_default=true,is_active=true,updated_at=now() RETURNING id`, [SUPPORT_MAILBOX, SUPPORT_SENDER_NAME]);
    await businessPool.query(`UPDATE email_config SET sender_name=$1,sender_email=$2,reply_to_email=$2,
      default_sender_id=$3,is_configured=false,functional_emails_enabled=false,transactional_emails_enabled=false,
      marketing_emails_enabled=false,provider_settings=NULL,updated_at=now()`, [SUPPORT_SENDER_NAME, SUPPORT_MAILBOX, sender.id]);
    await auditInbox(client, actorId, "mailbox.switch_approved", mailboxKey(), { generation: (old?.generation ?? 0) + 1 });
  });
  return mailboxStatus(true);
}
export async function verifyMailbox(actorId: string, provider: GmailProvider = gmailProvider()) {
  await mailboxTransaction(async (client, m) => {
    requireMailbox(m);
    await ensureSharedMailbox(client, m);
    await verifyBoundProvider(m, provider); // profile proves identity/read, not send.
    await client.query("UPDATE support_mailboxes SET verified_at=now(),sync_error=NULL WHERE id=$1", [m.id]);
    await auditInbox(client, actorId, "mailbox.identity_verified", m.id);
  });
  return mailboxStatus(true);
}
export const activationInput = z.object({
  generation: z.number().int().positive(), readEnabled: z.boolean(), sendEnabled: z.boolean(),
  transactionalPolicy: z.enum(["pause", "allow"]),
  controlledRecipient: emailAddress.optional(), approvalConfirmed: z.literal(true),
}).strict();
export async function activateMailbox(input: unknown, actorId: string, provider: GmailProvider = gmailProvider()) {
  assertInboxProviderActivationAllowed();
  const p = activationInput.parse(input);
  await mailboxTransaction(async (client, m) => {
    requireMailbox(m);
    if (m.generation !== p.generation || !m.verifiedAt) throw new InboxError("STALE_APPROVAL", "Verify the current mailbox generation before activation.");
    if (p.sendEnabled && migrationModeEnabled()) throw new InboxError("MIGRATION_PAUSED", "Outgoing services are paused in this environment.", 423);
    if (p.sendEnabled && !p.controlledRecipient && !m.roundTripEvidence) throw new InboxError("CONTROLLED_RECIPIENT_REQUIRED", "An owner-approved controlled-test recipient is required.", 400);
    await ensureSharedMailbox(client, m);
    await verifyBoundProvider(m, provider);
    await client.query(`UPDATE support_mailboxes SET read_enabled=$2,send_enabled=$3,transactional_policy=$4,
      activation_recipient=$5,activated_by=$6 WHERE id=$1`,
      [m.id, p.readEnabled, p.sendEnabled, p.transactionalPolicy, p.controlledRecipient ?? null, actorId]);
    await auditInbox(client, actorId, "mailbox.activation_approved", m.id,
      { generation: m.generation, readEnabled: p.readEnabled, sendEnabled: p.sendEnabled, transactionalPolicy: p.transactionalPolicy });
  });
  return mailboxStatus(true);
}
export async function pauseMailbox(actorId: string) {
  await mailboxTransaction(async (client, m) => {
    if (!m) return;
    await client.query("UPDATE support_mailboxes SET read_enabled=false,send_enabled=false WHERE id=$1", [m.id]);
    await client.query(`UPDATE support_email_messages SET state='cancelled' WHERE mailbox_id=$1 AND dispatch_environment=$2 AND state IN ('pending','failed')`,
      [sharedMailboxKey, inboxEnvironment()]);
    await auditInbox(client, actorId, "mailbox.paused", m.id);
  });
  return mailboxStatus(true);
}
