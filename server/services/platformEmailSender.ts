import { SUPPORT_MAILBOX } from "@shared/emailInbox";
import { gmailProvider, InboxError, type GmailProvider } from "./supportGmailProvider";

/** The existing production sender approval is shared by explicit app emails.
 * This does not approve inbox intake, change a connector, or release a queue. */
export function platformEmailSenderSettings() {
  const connectionId = process.env.ADMIN_INVITATION_GMAIL_CONNECTION_ID;
  const rawOrigin = process.env.APP_URL;
  if (process.env.NODE_ENV !== "production" ||
      process.env.ADMIN_INVITATION_EMAIL_ENABLED !== "true" || !connectionId || !rawOrigin)
    throw new InboxError("INVITATION_EMAIL_NOT_CONFIGURED", "The approved production email sender is not configured.", 423);
  const origin = new URL(rawOrigin);
  if (origin.protocol !== "https:" || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash)
    throw new InboxError("TRUSTED_APPLICATION_ORIGIN_REQUIRED", "A trusted application origin is required.", 423);
  return { connectionId, origin: origin.origin };
}

export function canReusePlatformEmailSender() {
  if (process.env.SUPPORT_INBOX_STORE_MODE !== "replit-production-only") return false;
  try { platformEmailSenderSettings(); return true; } catch { return false; }
}

export async function verifyPlatformEmailSender(provider: GmailProvider = gmailProvider()) {
  const settings = platformEmailSenderSettings();
  const [connections, profile] = await Promise.allSettled([provider.connections(), provider.profile()]);
  if (connections.status === "rejected") throw connections.reason;
  if (connections.value.length !== 1 || connections.value[0].id !== settings.connectionId)
    throw new InboxError("CONNECTION_CHANGED", "The approved Gmail binding changed.", 423);
  if (profile.status === "rejected") throw profile.reason;
  if (profile.value.emailAddress.toLowerCase() !== SUPPORT_MAILBOX)
    throw new InboxError("WRONG_MAILBOX", "Gmail is not the approved platform sender.", 423);
  return settings;
}
