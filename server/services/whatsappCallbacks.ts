import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { conversations, messages, whatsappMessages, whatsappStatusReceipts } from "@shared/schema";
import type { InboundMessage, StatusCallback } from "./whatsappService";

export async function receiveWhatsapp(inbound: InboundMessage, contact: {
  userId?: string | null; moverProfileId?: string | null; contactName?: string | null;
} = {}) {
  if (!inbound.messageSid || !inbound.from) throw new Error("Missing callback identity");
  return db.transaction(async tx => {
    // Serialize by sender as well as SID: different simultaneous messages must
    // neither create two conversations nor lose an unread increment.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"whatsapp:phone:" + inbound.from},0))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"whatsapp:sid:" + inbound.messageSid},0))`);
    const duplicate = await tx.select({ id: messages.id }).from(messages).where(eq(messages.twilioMessageSid, inbound.messageSid)).limit(1);
    if (duplicate.length) return { duplicate: true };
    const [existing] = await tx.select().from(conversations)
      .where(and(eq(conversations.contactPhone, inbound.from), eq(conversations.channel, "whatsapp")))
      .limit(1);
    const now = new Date();
    const [conversation] = existing ? [existing] : await tx.insert(conversations).values({
      contactPhone: inbound.from, channel: "whatsapp", contactName: contact.contactName || inbound.profileName,
      userId: contact.userId, moverProfileId: contact.moverProfileId, unreadCount: 0,
    }).returning();
    await tx.insert(messages).values({
      conversationId: conversation.id, twilioMessageSid: inbound.messageSid,
      direction: "inbound", senderPhone: inbound.from, senderName: inbound.profileName,
      body: inbound.body, mediaUrls: inbound.mediaUrls.length ? inbound.mediaUrls : null,
      mediaContentTypes: inbound.mediaContentTypes.length ? inbound.mediaContentTypes : null,
      status: "delivered", sentAt: now, deliveredAt: now,
    });
    await tx.update(conversations).set({
      unreadCount: sql`coalesce(${conversations.unreadCount},0)+1`, status: "open",
      lastMessageAt: now, lastMessagePreview: inbound.body.substring(0, 100),
      contactName: inbound.profileName || conversation.contactName, updatedAt: now,
    }).where(eq(conversations.id, conversation.id));
    return { duplicate: false };
  });
}

const rank: Record<string, number> = { accepted: 0, queued: 1, sending: 2, sent: 3, failed: 4, undelivered: 4, canceled: 4, delivered: 5, read: 6 };
export function canAdvanceStatus(from: string, to: string) {
  return Object.hasOwn(rank, from) && Object.hasOwn(rank, to) && rank[to] > rank[from];
}
export async function receiveWhatsappStatus(callback: StatusCallback) {
  if (!callback.messageSid || callback.messageSid.startsWith("meta_cloud:") || !Object.hasOwn(rank, callback.messageStatus)) throw new Error("Invalid status callback");
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"whatsapp:sid:" + callback.messageSid},0))`);
    const [previous] = await tx.select().from(whatsappStatusReceipts).where(eq(whatsappStatusReceipts.sid, callback.messageSid));
    const status = previous && !canAdvanceStatus(previous.status, callback.messageStatus) ? previous.status : callback.messageStatus;
    if (!previous || status !== previous.status) {
      await tx.insert(whatsappStatusReceipts).values({ sid: callback.messageSid, status, errorCode: callback.errorCode })
        .onConflictDoUpdate({ target: whatsappStatusReceipts.sid, set: { status, errorCode: callback.errorCode || null, updatedAt: new Date() } });
    }
    const [row] = await tx.select().from(messages).where(eq(messages.twilioMessageSid, callback.messageSid)).limit(1);
    if (row && canAdvanceStatus(row.status, status)) {
      await tx.update(messages).set({
        status,
        ...(status === "delivered" ? { deliveredAt: new Date() } : {}),
        ...(status === "read" ? { readAt: new Date(), deliveredAt: row.deliveredAt || new Date() } : {}),
        ...(["failed", "undelivered", "canceled"].includes(status)
          ? { errorCode: callback.errorCode || null, errorMessage: callback.errorMessage || null }
          : { errorCode: null, errorMessage: null }),
      }).where(eq(messages.id, row.id));
    }
    const [legacy] = await tx.select({ id: whatsappMessages.id, status: whatsappMessages.status })
      .from(whatsappMessages).where(eq(whatsappMessages.twilioSid, callback.messageSid)).limit(1);
    if (legacy && canAdvanceStatus(legacy.status || "sent", status)) await tx.update(whatsappMessages).set({ status }).where(eq(whatsappMessages.id, legacy.id));
  });
}
