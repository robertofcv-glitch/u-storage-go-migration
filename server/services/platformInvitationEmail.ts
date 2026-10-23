import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { getAccountDatabase } from "../db";
import { platformInvitations } from "@shared/schema";
import { isStaffEmail } from "@shared/staffAccess";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME } from "@shared/emailInbox";
import { applyUStorageGoEmailBrand } from "../emailService";
import { withPlatformInvitationPersistence } from "./platformInvitationPersistence";
import { classifyProviderCall, durableDelivery, fingerprint } from "./durableDelivery";
import { buildMime, safeMailText } from "./supportInboxMime";
import { gmailProvider, InboxError, type GmailProvider } from "./supportGmailProvider";

// Independent, owner-approved production capability. This never changes
// MIGRATION_MODE, shared mailbox activation, workers or general email policy.
export const invitationOnlyEnabled = () =>
  process.env.NODE_ENV === "production" && process.env.ADMIN_INVITATION_EMAIL_ENABLED === "true";

function settings() {
  const connectionId = process.env.ADMIN_INVITATION_GMAIL_CONNECTION_ID;
  const rawOrigin = process.env.APP_URL;
  if (!invitationOnlyEnabled() || !connectionId || !rawOrigin)
    throw new InboxError("INVITATION_EMAIL_NOT_CONFIGURED", "Invitation-only email is not configured.", 423);
  const origin = new URL(rawOrigin);
  if (origin.protocol !== "https:" || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash)
    throw new InboxError("TRUSTED_APPLICATION_ORIGIN_REQUIRED", "A trusted application origin is required.", 423);
  return { connectionId, origin: origin.origin };
}

async function verifySender(provider: GmailProvider) {
  const { connectionId } = settings();
  const connections = await provider.connections();
  if (connections.length !== 1 || connections[0].id !== connectionId)
    throw new InboxError("CONNECTION_CHANGED", "The approved Gmail binding changed.", 423);
  const profile = await provider.profile();
  if (profile.emailAddress.toLowerCase() !== SUPPORT_MAILBOX)
    throw new InboxError("WRONG_MAILBOX", "Gmail is not the approved platform sender.", 423);
}

export async function invitationOnlyReadiness(provider: GmailProvider = gmailProvider()) {
  try {
    settings();
    const result = await getAccountDatabase().$client.query(`SELECT
      to_regclass('public.platform_invitations') IS NOT NULL AND
      to_regclass('public.delivery_operations') IS NOT NULL AND
      to_regclass('public.support_mailboxes') IS NOT NULL AND
      to_regclass('public.support_tickets') IS NOT NULL AND
      to_regclass('public.support_email_messages') IS NOT NULL AS ready`);
    if (!result.rows[0]?.ready) return { ready: false, reason: "INVITATION_SETUP_REQUIRED" };
    await verifySender(provider);
    return { ready: true, reason: null };
  } catch (error) {
    return { ready: false, reason: error instanceof InboxError ? error.code : "INVITATION_EMAIL_UNAVAILABLE" };
  }
}

const escape = (value: string) => value.replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** No generic recipients, templates or payloads can use this capability. The
 * persisted invitation and its token determine the entire outgoing message. */
export async function sendInvitationOnlyEmail(
  id: string, version: number, token: string, provider: GmailProvider = gmailProvider(),
) {
  const { origin } = settings();
  return withPlatformInvitationPersistence(id, version, async () => {
    const database = getAccountDatabase();
    const [row] = await database.select().from(platformInvitations).where(eq(platformInvitations.id, id));
    if (!row || row.version !== version || row.status !== "pending" || row.deliveryStatus !== "queued" ||
        !row.issuerId || !isStaffEmail(row.email) || !row.expiresAt || row.expiresAt <= new Date() ||
        row.tokenHash !== createHash("sha256").update(token).digest("hex"))
      throw new InboxError("INVITATION_INTENT_REQUIRED", "A current explicitly approved invitation is required.", 409);
    await verifySender(provider);
    const operation = `platform-invitation:${id}:${version}`;
    const key = `platform-admin-invitation:production:${fingerprint(operation)}`;
    const messageId = `<admin-invitation.${id}.${version}@u-storagelogistics.com>`;
    const link = `${origin}/admin-invitation#${id}.${token}`;
    const subject = "U-Storage Go · Invitación de administrador / Administrator invitation";
    const html = applyUStorageGoEmailBrand(`<h1>Invitación de administrador / Administrator invitation</h1>
      <p>${escape(row.fullName)}</p><p>Rol aprobado / Preapproved role: <strong>${escape(row.roleSlug)}</strong></p>
      <p>Inicia sesión con tu correo corporativo verificado y acepta en la aplicación.
      Sign in with your verified corporate email and accept in the application.</p>
      <p><a href="${escape(link)}">Revisar invitación / Review invitation</a></p>
      <p>Caduca en 7 días. Expires in 7 days. Si no esperabas esta invitación, ignórala.
      If unexpected, ignore this invitation.</p>`);
    const body = safeMailText(html);
    const payloadHash = fingerprint([row.email, subject, html]);
    const evidenceId = `admin-invitation:${id}:${version}`;
    // Persist only this new invitation. Never scan/replay an old email queue.
    await database.transaction(async tx => {
      await tx.execute(sql`
        INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,approved_by,approval_digest)
        VALUES('email:shared',${SUPPORT_MAILBOX},${SUPPORT_SENDER_NAME},'canonical-content-only','shared',now(),
          ${row.issuerId},${fingerprint(["invitation-only", origin])}) ON CONFLICT DO NOTHING`);
      const scope = await tx.execute(sql`SELECT address FROM support_mailboxes WHERE id='email:shared'`);
      if (scope.rows[0]?.address !== SUPPORT_MAILBOX)
        throw new InboxError("WRONG_MAILBOX", "Shared email evidence belongs to a different mailbox.", 423);
      await tx.execute(sql`INSERT INTO support_tickets(id,mailbox_id,subject,participants,link_environment)
        VALUES(${evidenceId},'email:shared',${subject},${JSON.stringify([row.email])}::jsonb,'production')
        ON CONFLICT DO NOTHING`);
      await tx.execute(sql`INSERT INTO support_email_messages(
        id,mailbox_id,generation,ticket_id,rfc_message_id,intent_key,payload_hash,origin,direction,
        from_address,sender_name,to_addresses,subject,body,state,actor_id,template_key,automation_policy,
        source_environment,dispatch_environment)
        VALUES(${evidenceId},'email:shared',1,${evidenceId},${messageId},${key},${payloadHash},'system','outbound',
          ${SUPPORT_MAILBOX},${SUPPORT_SENDER_NAME},${JSON.stringify([row.email])}::jsonb,${subject},${body},
          'pending',${row.issuerId},'platform-admin-invitation','transactional','production','production')
        ON CONFLICT DO NOTHING`);
    });
    const raw = await buildMime({ to: [row.email], cc: [], subject, body, html, messageId,
      references: [], attachments: [], environment: "production" });
    try {
      const accepted = await durableDelivery("gmail", key, { hash: payloadHash }, () => classifyProviderCall(async () => {
        // Binding is rechecked immediately before the irreversible provider call.
        await verifySender(provider);
        const result = await provider.send(raw);
        if (!result?.id || !result.threadId) throw new Error("Gmail acceptance evidence is missing");
        return JSON.stringify(result);
      }));
      const result = JSON.parse(accepted) as { id: string; threadId: string };
      await database.$client.query(`UPDATE support_email_messages SET state='accepted',provider_id=$2 WHERE id=$1`,
        [evidenceId, result.id]);
      await database.$client.query(`UPDATE support_tickets SET provider_thread_id=$2 WHERE id=$1`,
        [evidenceId, result.threadId]);
      return result;
    } catch (error) {
      await database.$client.query(`UPDATE support_email_messages SET state='review' WHERE id=$1 AND state<>'accepted'`,
        [evidenceId]).catch(() => undefined);
      throw error;
    }
  });
}
