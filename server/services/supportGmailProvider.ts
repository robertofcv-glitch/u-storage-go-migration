import { ReplitConnectors } from "@replit/connectors-sdk";
import type { supportMailboxes } from "@shared/emailInboxSchema";
import { SUPPORT_MAILBOX } from "@shared/emailInbox";

export class InboxError extends Error {
  constructor(public code: string, message: string, public status = 409) { super(message); }
}
export type Mailbox = typeof supportMailboxes.$inferSelect;
export type ProviderMessage = {
  id: string; threadId: string; internalDate: string; sizeEstimate?: number;
  labelIds?: string[]; raw?: string;
  payload?: { headers?: Array<{ name: string; value: string }> };
};
export interface GmailProvider {
  connections(): Promise<Array<{ id: string; name: string }>>;
  profile(): Promise<{ emailAddress: string; historyId: string }>;
  list(input: { q: string; pageToken?: string; maxResults: number }): Promise<{ messages?: Array<{ id: string }>; nextPageToken?: string }>;
  history(input: { startHistoryId: string; pageToken?: string; maxResults: number }): Promise<{
    historyId: string; nextPageToken?: string;
    history?: Array<{ messagesAdded?: Array<{ message: { id: string } }>; labelsAdded?: Array<{ message: { id: string } }> }>;
  }>;
  get(id: string, format: "metadata" | "raw"): Promise<ProviderMessage>;
  send(raw: string, threadId?: string): Promise<{ id: string; threadId: string }>;
}

/** No cached token/client. Proxy chooses the attached connector, so explicitly
 * reject ambiguous bindings and re-verify primary identity for every operation.
 * This does not claim the SDK can isolate or change workspace authorizations. */
export function gmailProvider(): GmailProvider {
  // Construct only after mailbox approval gates reach an actual provider call.
  // Paused/missing-mailbox paths must work even without connector credentials.
  const connector = () => new ReplitConnectors();
  async function request(path: string, method = "GET", body?: unknown) {
    const sdk = connector();
    // SDK owns credentials; no OAuth values are requested or cached. Use its
    // public proxy headers so every request has a real transport deadline and
    // sends are never retried by a generic connector helper.
    const response = await fetch(`${sdk.getProxyUrl()}/gmail/v1/users/me/${path}`, {
      method, headers: { ...await sdk.getProxyHeaders("google-mail"), "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const error = new InboxError(
        response.status === 429 ? "RATE_LIMITED" : response.status === 404 ? "CURSOR_EXPIRED" :
          [401, 403].includes(response.status) ? "PROVIDER_PERMISSION" : "PROVIDER_UNAVAILABLE",
        "Gmail request failed; no automatic resend", response.status);
      throw error;
    }
    return response.json();
  }
  const query = (input: Record<string, string | number | undefined>) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(input)) if (value !== undefined) params.set(key, String(value));
    return params.toString();
  };
  return {
    connections: async () => {
      const sdk = connector();
      const response = await fetch(`${sdk.getProxyUrl().replace(/\/proxy$/, "/connection")}?include_secrets=false&connector_names=google-mail`, {
        headers: await sdk.getProxyHeaders("google-mail"), signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) throw new InboxError("CONNECTION_UNAVAILABLE", "Connection metadata unavailable", 503);
      const result = await response.json();
      if (!Array.isArray(result.items)) throw new InboxError("CONNECTION_UNAVAILABLE", "Connection metadata unavailable", 503);
      return result.items.map((item: any) => ({ id: item.id, name: item.connector?.display_name || "Gmail" }));
    },
    profile: () => request("profile"),
    list: input => request(`messages?${query(input)}`),
    history: input => request(`history?${query({ ...input, historyTypes: "messageAdded" })}&historyTypes=labelAdded`),
    get: (id, format) => request(`messages/${encodeURIComponent(id)}?format=${format}${format === "metadata" ? "&metadataHeaders=from&metadataHeaders=to&metadataHeaders=cc" : ""}`),
    send: (raw, threadId) => request("messages/send", "POST", { raw, ...(threadId ? { threadId } : {}) }),
  };
}
export async function verifyBoundProvider(mailbox: Mailbox, provider: GmailProvider) {
  const connections = await provider.connections();
  if (connections.length !== 1 || connections[0].id !== mailbox.connectionId)
    throw new InboxError("CONNECTION_CHANGED", "Attached Gmail binding does not match the approved mailbox. Services remain paused.");
  const profile = await provider.profile();
  if (profile.emailAddress.toLowerCase() !== SUPPORT_MAILBOX || profile.emailAddress.toLowerCase() !== mailbox.address)
    throw new InboxError("WRONG_MAILBOX", "Gmail authorization is not the approved primary mailbox.");
  return profile;
}
