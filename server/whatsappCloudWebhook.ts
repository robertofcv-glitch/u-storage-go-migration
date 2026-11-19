import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { WHATSAPP_CLOUD_WEBHOOK } from "@shared/whatsappCloud";
import { cloudIdentity, cloudSecrets, idPattern, messageIdPattern, recipientPattern } from "./services/whatsappCloudConnection";
import { readWhatsappConfig } from "./services/whatsappConfigStore";
import { receiveCloudEvent, type CloudEvent } from "./services/whatsappCloudInbox";

const notification = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({
    id: z.string().regex(idPattern),
    changes: z.array(z.object({ field: z.string(), value: z.unknown() })).max(50),
  })).max(25),
});
const messageChange = z.object({
  messaging_product: z.literal("whatsapp"),
  metadata: z.object({ phone_number_id: z.string().regex(idPattern) }),
  messages: z.array(z.unknown()).max(100).optional(),
  statuses: z.array(z.unknown()).max(100).optional(),
  contacts: z.array(z.object({
    wa_id: z.string().regex(recipientPattern),
    profile: z.object({ name: z.string().max(200) }).optional(),
  })).max(100).optional(),
});
const text = z.object({
  type: z.literal("text"), id: z.string().regex(messageIdPattern), from: z.string().regex(recipientPattern),
  timestamp: z.string().regex(/^\d{1,11}$/), text: z.object({ body: z.string().min(1).max(4096) }),
});
const status = z.object({ id: z.string().regex(messageIdPattern), status: z.enum(["sent", "delivered", "read", "failed"]) });

function parseCloudEvents(raw: Buffer): CloudEvent[] {
  const root = notification.parse(JSON.parse(raw.toString("utf8")));
  const events: CloudEvent[] = [];
  for (const entry of root.entry) for (const change of entry.changes) {
    if (change.field !== "messages") continue;
    const value = messageChange.parse(change.value);
    const scope = { wabaId: entry.id, phoneId: value.metadata.phone_number_id };
    for (const item of value.messages ?? []) {
      const message = text.safeParse(item);
      if (!message.success) continue; // Non-text is deliberately unsupported.
      const data = message.data;
      const timestamp = new Date(Number(data.timestamp) * 1000);
      if (timestamp.getTime() <= 0 || timestamp.getTime() > Date.now()) continue;
      const name = value.contacts?.find(contact => contact.wa_id === data.from)?.profile?.name;
      events.push({ ...scope, event: { kind: "text", id: data.id, from: data.from, body: data.text.body, timestamp, name } });
    }
    for (const item of value.statuses ?? []) {
      const receipt = status.safeParse(item);
      if (receipt.success) events.push({ ...scope, event: { kind: "status", ...receipt.data } });
    }
    if (events.length > 100) throw new Error("Too many events");
  }
  return events;
}

export function validCloudSignature(body: Buffer, signature: string | undefined, secret: string) {
  if (!secret || !signature || !/^sha256=[a-fA-F0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signature.slice(7), "hex"), createHmac("sha256", secret).update(body).digest());
}

const equalToken = (left: string, right: string) =>
  timingSafeEqual(createHash("sha256").update(left).digest(), createHash("sha256").update(right).digest());

export function registerWhatsappCloudWebhook(app: Express) {
  const limit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false });
  app.get(WHATSAPP_CLOUD_WEBHOOK, limit, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { verifyToken } = cloudSecrets();
    const { "hub.mode": mode, "hub.verify_token": supplied, "hub.challenge": challenge } = req.query;
    if (!verifyToken || mode !== "subscribe" || typeof supplied !== "string" || supplied.length > 512 ||
        typeof challenge !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(challenge) || !equalToken(supplied, verifyToken))
      return res.sendStatus(403);
    try {
      if (!cloudIdentity(await readWhatsappConfig())) return res.sendStatus(403);
      return res.type("text/plain").send(challenge);
    } catch { return res.sendStatus(503); }
  });
  app.post(WHATSAPP_CLOUD_WEBHOOK, limit,
    express.raw({ type: "application/json", limit: "256kb", inflate: false }), async (req: Request, res: Response) => {
      res.set("Cache-Control", "no-store");
      const { appSecret } = cloudSecrets();
      if (!appSecret) return res.sendStatus(503);
      if (!Buffer.isBuffer(req.body)) return res.sendStatus(400);
      if (!validCloudSignature(req.body, req.get("X-Hub-Signature-256"), appSecret)) return res.sendStatus(403);
      let events: CloudEvent[];
      try { events = parseCloudEvents(req.body); }
      catch { return res.sendStatus(400); }
      try {
        for (const event of events) await receiveCloudEvent(event, appSecret);
        return res.sendStatus(200);
      } catch { return res.sendStatus(503); }
    },
    // Do not forward body-parser errors containing request data to global logging.
    (error: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
      res.set("Cache-Control", "no-store").sendStatus(error.status === 413 ? 413 : error.status === 415 ? 415 : 400);
    });
}
