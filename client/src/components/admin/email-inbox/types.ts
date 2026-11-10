import type { InboxAttachment, InboxDetail, InboxMessage, InboxNote, InboxTicket, MailboxStatus, SwitchPreview } from "../../../../../shared/emailInbox";

export const EMAIL_INBOX_API = "/api/admin/email-inbox";
export const ALLOWED_ATTACHMENT_TYPES = ["application/pdf", "image/png", "image/jpeg", "text/plain"];
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export type AttachmentDraft = { filename: string; mimeType: string; data: string; size: number };
export type ReplyRecipients = { parentId: string; to: string[]; cc: string[]; subject: string; from: string; replyTo: string };
export type InboxStaff = { id: string; name: string };
export type InboxConnection = { id: string; name: string };
export type InboxTicketPage = { tickets: InboxTicket[]; hasMore: boolean };
export type InboxScope = { customerId?: string; quoteId?: string; serviceId?: string; customerContextQuoteId?: string };

export type {
  InboxAttachment,
  InboxDetail,
  InboxMessage,
  InboxNote,
  InboxTicket,
  MailboxStatus,
  SwitchPreview,
};

export async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", ...init });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try { message = (await response.json()).message || message; } catch { /* response may be empty */ }
    throw new Error(message);
  }
  return response.json();
}

/** Adds the trusted UI context to every inbox request; the server remains authoritative. */
export function inboxScopedUrl(url: string, scope?: InboxScope): string {
  if (!scope) return url;
  const [path, query = ""] = url.split("?");
  const params = new URLSearchParams(query);
  for (const key of ["customerId", "quoteId", "serviceId", "customerContextQuoteId"] as const) {
    const value = scope[key]?.trim();
    if (value) params.set(key, value);
  }
  return `${path}?${params.toString()}`;
}

export function inboxScopeKey(scope?: InboxScope): string {
  return ["customerId", "quoteId", "serviceId", "customerContextQuoteId"]
    .map((key) => `${key}=${encodeURIComponent(scope?.[key as keyof InboxScope]?.trim() || "")}`)
    .join("&");
}

export function dateLabel(date: string, locale: string, time = false) {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleString(locale, time
    ? { dateStyle: "medium", timeStyle: "short" }
    : { dateStyle: "medium" });
}

export function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("Could not read attachment"));
    reader.readAsDataURL(file);
  });
}
