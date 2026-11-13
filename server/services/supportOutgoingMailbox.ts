import type { PoolClient } from "pg";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME } from "@shared/emailInbox";
import { InboxError, type GmailProvider, type Mailbox } from "./supportGmailProvider";
import { canReusePlatformEmailSender, verifyPlatformEmailSender } from "./platformEmailSender";
import { auditInbox, ensureSharedMailbox, inboxEnvironment, mailboxKey } from "./supportInboxRepository";
import { fingerprint } from "./durableDelivery";
import { assertOutboundAllowed } from "../migrationSafety";
import { supportMailboxes } from "@shared/emailInboxSchema";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";

/** Called only by an explicit send, under the existing mailbox lock. Status
 * reads never install approvals. An existing runtime policy always wins,
 * including an explicit pause or a controlled-recipient restriction. */
export async function outgoingMailbox(client: PoolClient, mailbox: Mailbox | null, provider: GmailProvider | (() => GmailProvider)) {
  if (mailbox || !canReusePlatformEmailSender()) return mailbox;
  assertOutboundAllowed("Email");
  const { connectionId } = await verifyPlatformEmailSender(typeof provider === "function" ? provider() : provider);
  const { rows: [content] } = await client.query(
    "SELECT address,cutoff,label_id FROM support_mailboxes WHERE id='email:shared'");
  if (content && content.address !== SUPPORT_MAILBOX)
    throw new InboxError("WRONG_MAILBOX", "Shared email evidence belongs to a different mailbox.", 423);
  // Reuse the historical scope exactly; do not import history or turn on reads.
  // A new generation fences every previously retained support send intent.
  await client.query(`INSERT INTO support_mailboxes(
      id,address,sender_name,connection_id,environment,cutoff,label_id,generation,
      read_enabled,send_enabled,verified_at,transactional_policy,approved_by,approval_digest)
    VALUES($1,$2,$3,$4,$5,COALESCE($6::timestamptz,now()),$7,
      (SELECT COALESCE(MAX(generation),0)+1 FROM support_email_messages WHERE dispatch_environment=$5),
      false,true,now(),'allow','existing-platform-sender',$8)`,
  [mailboxKey(), SUPPORT_MAILBOX, SUPPORT_SENDER_NAME, connectionId, inboxEnvironment(),
    content?.cutoff ?? null, content?.label_id ?? null, fingerprint(["existing-platform-sender", connectionId])]);
  const [created] = await drizzle(client).select().from(supportMailboxes).where(eq(supportMailboxes.id, mailboxKey()));
  await ensureSharedMailbox(client, created);
  await auditInbox(client, "system", "email.existing_sender_reused", created.id,
    { generation: created.generation, readEnabled: false, queuedWorkReleased: false });
  return created;
}
