import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME } from "@shared/emailInbox";
import { gmailProvider, InboxError, type GmailProvider } from "./supportGmailProvider";
import { mailboxStatus } from "./supportMailboxControl";
import { supportStoreError } from "./supportInboxStore";

export interface GmailConnectionStatus {
  isConnected: boolean;
  primaryEmail: string | null;
  sendAsAddresses: Array<{ email: string; displayName: string; isDefault: boolean; isPrimary: boolean }>;
  sendReady: boolean;
  readReady: boolean;
  mailboxReady: boolean;
  error?: string;
}

type MailboxReadiness = {
  connectionId: string | null;
  identityVerified: boolean;
  sendReady: boolean;
  readReady: boolean;
  reason: string | null;
};

/** Connection health and application release approval are independent.
 * Read-only: never verifies a round trip, changes mailbox state, or sends mail. */
export async function inspectGmailConnection(
  provider: GmailProvider = gmailProvider(),
  readiness: () => Promise<MailboxReadiness> = mailboxStatus,
): Promise<GmailConnectionStatus> {
  const disconnected = (error: string): GmailConnectionStatus => ({
    isConnected: false, primaryEmail: null, sendAsAddresses: [],
    sendReady: false, readReady: false, mailboxReady: false, error,
  });
  try {
    const connections = await provider.connections();
    if (connections.length !== 1) return disconnected(connections.length ? "CONNECTION_AMBIGUOUS" : "CONNECTION_REQUIRED");
    const profile = await provider.profile();
    if (profile.emailAddress.toLowerCase() !== SUPPORT_MAILBOX) return disconnected("WRONG_MAILBOX");
    let status: MailboxReadiness | null = null;
    let storageError: string | undefined;
    try { status = await readiness(); } catch (error) {
      storageError = supportStoreError(error).code;
    }
    const bound = !!status?.identityVerified && status.connectionId === connections[0].id;
    return {
      isConnected: true, primaryEmail: SUPPORT_MAILBOX,
      sendAsAddresses: [{ email: SUPPORT_MAILBOX, displayName: SUPPORT_SENDER_NAME, isDefault: true, isPrimary: true }],
      mailboxReady: bound, sendReady: bound && !!status?.sendReady, readReady: bound && !!status?.readReady,
      error: !status ? storageError || "MAILBOX_SETUP_REQUIRED" :
        status.connectionId && status.connectionId !== connections[0].id ? "CONNECTION_CHANGED" :
        !bound ? status.reason || "MAILBOX_VERIFICATION_REQUIRED" :
        !status.sendReady ? status.reason || "EMAIL_SENDING_PAUSED" : undefined,
    };
  } catch (error) {
    return disconnected(error instanceof InboxError ? error.code : "CONNECTION_CHECK_UNAVAILABLE");
  }
}
