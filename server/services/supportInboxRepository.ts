import type { PoolClient } from "pg";
import { inboxPool as pool, sharedMailboxKey, sharedStoreConfigured } from "./supportInboxStore";
import { supportMailboxes } from "@shared/emailInboxSchema";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { InboxError, type Mailbox } from "./supportGmailProvider";
import { withCurrentPlatformPolicyLease } from "../platformAccessPolicy";

export const inboxEnvironment = () => process.env.NODE_ENV === "production" ? "production" : "development";
export const mailboxKey = () => `email:${inboxEnvironment()}`;
export async function activeMailbox(): Promise<Mailbox | null> {
  if (!sharedStoreConfigured()) return null;
  const client = await pool.connect();
  try {
    const [mailbox] = await drizzle(client).select().from(supportMailboxes).where(eq(supportMailboxes.id, mailboxKey()));
    return mailbox ?? null;
  } finally { client.release(); }
}
export async function sharedContentMailbox(): Promise<Mailbox | null> {
  if (!sharedStoreConfigured()) return null;
  const client = await pool.connect();
  try {
    const [mailbox] = await drizzle(client).select().from(supportMailboxes).where(eq(supportMailboxes.id, sharedMailboxKey));
    return mailbox ?? null;
  } finally { client.release(); }
}
export const staffIdentity = (userId: string) => `${inboxEnvironment()}:${userId}`;
export async function ensureSharedMailbox(client: PoolClient, mailbox: Mailbox) {
  const { rows: [current] } = await client.query("SELECT address,cutoff,label_id FROM support_mailboxes WHERE id=$1", [sharedMailboxKey]);
  if (current && (current.address !== mailbox.address || new Date(current.cutoff).getTime() !== mailbox.cutoff.getTime() ||
      current.label_id !== (mailbox.labelId ?? null)))
    throw new InboxError("SHARED_SCOPE_CONFLICT", "Both environments must use the same approved mailbox cutoff and intake label.", 423);
  await client.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,label_id,approved_by,approval_digest)
    VALUES($1,$2,$3,'canonical-content-only','shared',$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [sharedMailboxKey, mailbox.address, mailbox.senderName, mailbox.cutoff, mailbox.labelId ?? null, mailbox.approvedBy, mailbox.approvalDigest]);
}
/** All switch/pause/activation, sync and dispatch paths share this lock.
 * Locks span provider calls; never release early on a raced timeout. */
export async function mailboxTransaction<T>(fn: (client: PoolClient, mailbox: Mailbox | null) => Promise<T>): Promise<T> {
  return withCurrentPlatformPolicyLease(() => mailboxTransactionWithPolicy(fn));
}
async function mailboxTransactionWithPolicy<T>(fn: (client: PoolClient, mailbox: Mailbox | null) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Fail fast rather than filling the pool with lock waiters while durable
    // acceptance recording needs its own connection.
    const { rows: [lock] } = await client.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired", [`support:${sharedMailboxKey}`]);
    if (!lock.acquired) throw new InboxError("MAILBOX_BUSY", "Mailbox operation is in progress. Refresh before retrying.", 409);
    const [mailbox] = await drizzle(client).select().from(supportMailboxes).where(eq(supportMailboxes.id, mailboxKey()));
    const result = await fn(client, mailbox ?? null);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
export const auditInbox = (client: PoolClient, actor: string, action: string, entityId?: string, metadata: object = {}) =>
  client.query("INSERT INTO support_inbox_audit(actor_id,action,entity_id,metadata) VALUES($1,$2,$3,$4)",
    [actor, action, entityId ?? null, JSON.stringify(metadata)]);
/** Content reads need no exclusive dispatch lock. Repeated GUI/API reads must
 * not turn healthy conversations into persistent MAILBOX_BUSY query errors. */
export async function mailboxRead<T>(fn: (client: PoolClient, mailbox: Mailbox) => Promise<T>): Promise<T> {
  const mailbox = await sharedContentMailbox();
  requireMailbox(mailbox);
  const client = await pool.connect();
  try { return await fn(client, mailbox); } finally { client.release(); }
}
export async function ticketTransaction<T>(fn: (client: PoolClient, mailbox: Mailbox) => Promise<T>): Promise<T> {
  return mailboxTransaction(async (client) => {
    const [mailbox] = await drizzle(client).select().from(supportMailboxes).where(eq(supportMailboxes.id, sharedMailboxKey));
    requireMailbox(mailbox);
    return fn(client, mailbox);
  });
}
export async function ticketForMailbox(client: PoolClient, mailbox: Mailbox, id: string, lock = true) {
  const { rows: [ticket] } = await client.query(
    `SELECT t.*,ARRAY(SELECT DISTINCT source_environment FROM support_email_messages WHERE ticket_id=t.id) AS environments
      FROM support_tickets t WHERE id=$1 AND mailbox_id=$2${lock ? " FOR UPDATE" : ""}`, [id, sharedMailboxKey]);
  if (!ticket) throw new InboxError("NOT_FOUND", "Conversation not found", 404);
  return ticket;
}
export function requireMailbox(mailbox: Mailbox | null): asserts mailbox is Mailbox {
  if (!mailbox) throw new InboxError("MAILBOX_NOT_CONFIGURED", "Dedicated mailbox has not been authorized and approved.", 423);
}
export function ticketDto(row: any) {
  return {
    id: row.id, channel: row.channel, subject: row.subject, participants: row.participants,
    status: row.status, assignedTo: row.assigned_to, humanTakeover: row.human_takeover,
    updatedAt: row.updated_at, quoteId: row.quote_id, contactId: row.contact_id,
    environments: row.environments?.length ? row.environments : ["unclassified"], linkEnvironment: row.link_environment ?? null,
  };
}
export function messageDto(row: any) {
  return {
    id: row.id, ticketId: row.ticket_id, origin: row.origin, direction: row.direction,
    from: row.from_address, senderName: row.sender_name, to: row.to_addresses, cc: row.cc_addresses,
    subject: row.subject, body: row.body, createdAt: row.created_at, state: row.state,
    actorId: row.actor_id,
    environment: row.source_environment ?? "unclassified",
    attachments: (row.attachments ?? []).map(({ data: _data, ...attachment }: any) => attachment),
  };
}
