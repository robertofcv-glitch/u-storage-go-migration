import { and, desc, eq, sql } from "drizzle-orm";
import { whatsappConversations, whatsappMessages, whatsappStatusReceipts, type WhatsappConversation } from "@shared/schema";
import { metaConversationPhoneId } from "@shared/whatsappCloud";
import { db } from "../db";
import { assertOutboundAllowed } from "../migrationSafety";
import { canAdvanceStatus } from "./whatsappCallbacks";
import { lockWhatsappConfig, readWhatsappConfig } from "./whatsappConfigStore";
import { boundedGraphJson, cloudGraphUrl, cloudIdentity, cloudIdentityKey, cloudSecrets, cloudStatus, messageIdPattern, recipientPattern } from "./whatsappCloudConnection";
import { DefinitiveRejection, DeliveryNeedsReview, durableDelivery, fingerprint } from "./durableDelivery";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type MetaMessage = { kind: "text"; id: string; from: string; body: string; timestamp: Date; name?: string };
type MetaStatus = { kind: "status"; id: string; status: "sent" | "delivered" | "read" | "failed" };
export type CloudEvent = { wabaId: string; phoneId: string; event: MetaMessage | MetaStatus };

const receiptKey = (phoneId: string, id: string) => `meta_cloud:${phoneId}:${id}`;
const scopedMessage = (phoneId: string, id: string) =>
  and(eq(whatsappMessages.metaPhoneId, phoneId), eq(whatsappMessages.metaMessageId, id));
const advisory = (tx: Tx, key: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);

export async function receiveCloudEvent({ wabaId, phoneId, event }: CloudEvent, verifiedSecret: string) {
  return db.transaction(async tx => {
    const identity = cloudIdentity(await lockWhatsappConfig(tx, false));
    if (!identity || identity.wabaId !== wabaId || identity.phoneId !== phoneId ||
        cloudSecrets().appSecret !== verifiedSecret) return;

    const sid = receiptKey(phoneId, event.id);
    await advisory(tx, sid);
    if (event.kind === "status") {
      const [stored] = await tx.select().from(whatsappStatusReceipts).where(eq(whatsappStatusReceipts.sid, sid));
      const status = stored && !canAdvanceStatus(stored.status, event.status) ? stored.status : event.status;
      if (!stored || status !== stored.status) {
        await tx.insert(whatsappStatusReceipts).values({ sid, status }).onConflictDoUpdate({
          target: whatsappStatusReceipts.sid, set: { status, updatedAt: new Date() },
        });
      }
      const [message] = await tx.select({ id: whatsappMessages.id, status: whatsappMessages.status })
        .from(whatsappMessages).where(and(scopedMessage(phoneId, event.id), eq(whatsappMessages.direction, "outbound")));
      if (message && canAdvanceStatus(message.status ?? "accepted", status))
        await tx.update(whatsappMessages).set({ status }).where(eq(whatsappMessages.id, message.id));
      return;
    }

    const [duplicate] = await tx.select({ id: whatsappMessages.id }).from(whatsappMessages).where(scopedMessage(phoneId, event.id));
    if (duplicate) return;
    await advisory(tx, `meta_cloud:conversation:${phoneId}:${event.from}`);
    const [conversation] = await tx.select().from(whatsappConversations).where(and(
      eq(whatsappConversations.contactPhone, event.from), sql`${whatsappConversations.metadata}->>'metaPhoneId' = ${phoneId}`,
    )).limit(1);
    const now = new Date();
    const [target] = conversation ? [conversation] : await tx.insert(whatsappConversations).values({
      contactPhone: event.from, contactName: event.name ?? null, metadata: { metaPhoneId: phoneId },
    }).returning();
    await tx.insert(whatsappMessages).values({
      conversationId: target.id, direction: "inbound", body: event.body, senderPhone: event.from,
      senderName: event.name ?? null, metaPhoneId: phoneId, metaMessageId: event.id, providerTimestamp: event.timestamp, status: "delivered",
    });
    await tx.update(whatsappConversations).set({
      unreadCount: sql`${whatsappConversations.unreadCount}+1`, lastMessageAt: now,
      lastMessagePreview: event.body.slice(0, 100), status: "open", updatedAt: now,
      contactName: event.name ?? target.contactName,
    }).where(eq(whatsappConversations.id, target.id));
  });
}

export const CLOUD_WINDOW_MS = 24 * 60 * 60_000;
export function cloudWindowOpen(inboundAt: Date | null | undefined, now = Date.now()) {
  const timestamp = inboundAt?.getTime() ?? NaN;
  return timestamp <= now && now - timestamp < CLOUD_WINDOW_MS;
}

async function latestInbound(connection: Tx | typeof db, conv: WhatsappConversation, phoneId: string) {
  const [row] = await connection.select({ at: whatsappMessages.providerTimestamp }).from(whatsappMessages)
    .where(and(eq(whatsappMessages.conversationId, conv.id), eq(whatsappMessages.direction, "inbound"),
      eq(whatsappMessages.senderPhone, conv.contactPhone), eq(whatsappMessages.metaPhoneId, phoneId),
      sql`${whatsappMessages.metaMessageId} is not null and ${whatsappMessages.providerTimestamp} is not null`))
    .orderBy(desc(whatsappMessages.providerTimestamp)).limit(1);
  return row?.at;
}

export async function inboxReplyReason(conv: WhatsappConversation) {
  const config = await readWhatsappConfig();
  const phoneId = metaConversationPhoneId(conv.metadata);
  if (config?.provider === "meta_cloud") {
    if (!phoneId || phoneId !== config.metaPhoneId) return "wa_cloud_wrong_thread";
    const reason = cloudStatus(config).outboundReason;
    if (reason !== "wa_cloud_reply_ready") return reason;
    return cloudWindowOpen(await latestInbound(db, conv, phoneId)) ? reason : "wa_cloud_window_closed";
  }
  return phoneId ? "wa_cloud_wrong_thread" : null;
}

export class CloudReplyBlocked extends DefinitiveRejection {
  constructor(public reason: string) { super("WhatsApp Cloud reply blocked"); }
}

export async function sendCloudInboxReply(conv: WhatsappConversation, body: string, agentId: string, intent: string) {
  const config = await readWhatsappConfig();
  const identity = cloudIdentity(config);
  const phoneId = metaConversationPhoneId(conv.metadata);
  if (!identity || !phoneId || phoneId !== identity.phoneId || !recipientPattern.test(conv.contactPhone))
    throw new CloudReplyBlocked("wa_cloud_wrong_thread");
  const token = cloudSecrets().accessToken;
  const binding = cloudIdentityKey(config);
  const payload = { binding, conversationId: conv.id, agentId, to: conv.contactPhone, body };
  // Never allow a replay of a single intent to change provider account or content.
  const key = `meta_cloud:${fingerprint([conv.id, agentId, intent])}`;
  const messageId = await durableDelivery("meta_cloud", key, payload, () => db.transaction(async tx => {
    const current = await lockWhatsappConfig(tx, false);
    if (cloudIdentityKey(current) !== binding || cloudSecrets().accessToken !== token)
      throw new CloudReplyBlocked("wa_cloud_identity_required");
    const reason = cloudStatus(current).outboundReason;
    if (reason !== "wa_cloud_reply_ready") throw new CloudReplyBlocked(reason);
    if (!cloudWindowOpen(await latestInbound(tx, conv, phoneId))) throw new CloudReplyBlocked("wa_cloud_window_closed");
    // The global hold can change while the DB lookup is in flight.
    try { assertOutboundAllowed("WhatsApp"); } catch { throw new CloudReplyBlocked("outbound_paused"); }
    const response = await fetch(cloudGraphUrl(identity, "/messages"), {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: conv.contactPhone,
        type: "text", text: { body, preview_url: false } }),
      signal: AbortSignal.timeout(7_000), redirect: "error",
    }).catch(() => { throw new DeliveryNeedsReview(); });
    if (!response.ok) {
      const rejected = [400, 401, 403, 404, 429].includes(response.status)
        ? await boundedGraphJson(response).catch(() => null) as { error?: { code?: unknown } } | null
        : null;
      if (!response.bodyUsed) void response.body?.cancel().catch(() => {});
      if (typeof rejected?.error?.code === "number")
        throw new DefinitiveRejection();
      throw new DeliveryNeedsReview();
    }
    const result = await boundedGraphJson(response).catch(() => null) as { messages?: { id?: unknown }[] } | null;
    const id = result?.messages?.[0]?.id;
    if (typeof id !== "string" || !messageIdPattern.test(id)) throw new DeliveryNeedsReview();
    return id;
  }));

  return db.transaction(async tx => {
    const sid = receiptKey(phoneId, messageId);
    await advisory(tx, sid);
    const [receipt] = await tx.select({ status: whatsappStatusReceipts.status }).from(whatsappStatusReceipts)
      .where(eq(whatsappStatusReceipts.sid, sid));
    const [existing] = await tx.select().from(whatsappMessages).where(scopedMessage(phoneId, messageId));
    if (existing) {
      if (existing.conversationId !== conv.id || existing.direction !== "outbound" || existing.body !== body || existing.agentId !== agentId)
        throw new DeliveryNeedsReview();
      return existing;
    }
    const [message] = await tx.insert(whatsappMessages).values({
      conversationId: conv.id, direction: "outbound", body, agentId, metaPhoneId: phoneId, metaMessageId: messageId,
      status: receipt?.status ?? "accepted",
    }).returning();
    await tx.update(whatsappConversations).set({
      lastMessageAt: message.createdAt, lastMessagePreview: body.slice(0, 100), updatedAt: message.createdAt,
    }).where(and(eq(whatsappConversations.id, conv.id), sql`coalesce(${whatsappConversations.lastMessageAt}, '-infinity') <= ${message.createdAt.toISOString()}::timestamp`));
    return message;
  });
}
