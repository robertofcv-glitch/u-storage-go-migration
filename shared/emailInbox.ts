import { z } from "zod";

/** Owner-confirmed primary mailbox. No aliases, personal accounts or fallback. */
export const SUPPORT_MAILBOX = "hola-go@u-storagelogistics.com";
export const SUPPORT_SENDER_NAME = "U-Storage Go";
export type MessageEnvironment = "production" | "development" | "unclassified";
export const emailAddress = z.string().trim().toLowerCase().email().max(254)
  .refine(value => !/[\r\n<> ,;]/.test(value), "Use a single email address");
export const attachmentInput = z.object({
  filename: z.string().min(1).max(150).regex(/^[^\\/\r\n\x00-\x1f]+$/),
  mimeType: z.enum(["application/pdf", "image/png", "image/jpeg", "text/plain"]),
  data: z.string().max(7_000_000).regex(/^[A-Za-z0-9+/]*={0,2}$/),
}).strict();
export const replyInput = z.object({
  body: z.string().trim().min(1).max(100_000),
  mode: z.enum(["reply", "replyAll"]),
  // Server computes recipients; client echoes preview to prevent surprise sends.
  to: z.array(emailAddress).min(1).max(20),
  cc: z.array(emailAddress).max(20).default([]),
  parentId: z.string().uuid(),
  attachments: z.array(attachmentInput).max(3).default([]),
}).strict();
export const newConversationInput = z.object({
  to: z.array(emailAddress).min(1).max(20),
  subject: z.string().trim().min(1).max(250).refine(v => !/[\r\n]/.test(v)),
  body: z.string().trim().min(1).max(100_000),
  attachments: z.array(attachmentInput).max(3).default([]),
}).strict();
export type InboxAttachment = {
  id: string; filename: string; mimeType: string; size: number; downloadable: boolean;
};
export type InboxTicket = {
  id: string; channel: "email"; subject: string; participants: string[];
  status: "open" | "pending" | "resolved"; assignedTo: string | null;
  humanTakeover: boolean; updatedAt: string; quoteId: string | null; contactId: string | null;
  environments: MessageEnvironment[]; linkEnvironment: string | null;
  customer?: { id: string; name: string | null; email: string | null } | null;
  quote?: { id: string; number: string | null } | null;
  capabilities?: { reply: boolean; privateNotes: boolean; assignment: boolean; status: boolean; attachments: boolean };
};
export type InboxMessage = {
  id: string; ticketId: string; origin: "customer" | "human" | "system" | "mailbox";
  direction: "inbound" | "outbound"; from: string; senderName: string | null;
  to: string[]; cc: string[]; subject: string; body: string; createdAt: string;
  state: "pending" | "sending" | "accepted" | "received" | "review" | "failed" | "cancelled";
  attachments: InboxAttachment[]; actorId: string | null;
  environment: MessageEnvironment;
};
export type InboxNote = { id: string; body: string; actorId: string; createdAt: string };
export type InboxDetail = { ticket: InboxTicket; messages: InboxMessage[]; notes: InboxNote[] };
export type MailboxStatus = {
  approvedAddress: string; senderName: string; from: string; replyTo: string;
  configured: boolean; connectionId: string | null; environment: string;
  shared: boolean; storeReady: boolean;
  readReady: boolean; sendReady: boolean; identityVerified: boolean;
  readEnabled: boolean; sendEnabled: boolean; cutoff: string | null; labelId: string | null;
  lastSyncedAt: string | null; syncError: string | null; retryAt: string | null;
  generation: number | null; transactionalPolicy: "allow" | "pause";
  controlledRecipient: string | null; roundTripVerified: boolean; generalReleaseApproved: boolean;
  reason: string; ownerCanConfigure: boolean;
};
export type SwitchPreview = {
  id: string; digest: string; address: string; senderName: string; connectionId: string;
  environment: string; cutoff: string; labelId: string | null;
  affectedBindings: Array<{ app: string; environment: string }>;
  sharingEvidence: string; bindingIsolationVerified: boolean;
  oldOperations: Array<{ state: string; count: number }>;
  expiresAt: string; rollback: string;
};
