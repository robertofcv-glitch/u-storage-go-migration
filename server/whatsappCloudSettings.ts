import type { Express } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { whatsappConfig, type WhatsappConfig } from "@shared/schema";
import { serviceReasonText } from "@shared/serviceReadiness";
import { WHATSAPP_CLOUD_SETTINGS, WHATSAPP_GRAPH_VERSION } from "@shared/whatsappCloud";
import { db } from "./db";
import { getCallerUserId } from "./authMiddleware";
import { checkCloudConnection, cloudIdentityKey, cloudStatus, idPattern, invalidateCloudCheck, versionPattern } from "./services/whatsappCloudConnection";
import { lockWhatsappConfig, readWhatsappConfig, whatsappCloudSchemaReady } from "./services/whatsappConfigStore";

const numberId = z.string().regex(idPattern).nullable();
const settings = z.object({
  provider: z.enum(["twilio", "meta_cloud"]),
  metaAppId: numberId, metaWabaId: numberId, metaPhoneId: numberId,
  metaGraphVersion: z.string().regex(versionPattern).nullable(),
}).strict().refine(input => input.provider !== "meta_cloud" || (input.metaAppId && input.metaWabaId && input.metaPhoneId));
const outbound = z.object({ enabled: z.boolean(), identity: z.string().max(320) }).strict();

function settingsDto(config: WhatsappConfig | undefined, schemaReady: boolean) {
  return {
    provider: config?.provider ?? "twilio",
    metaAppId: config?.metaAppId ?? null, metaWabaId: config?.metaWabaId ?? null,
    metaPhoneId: config?.metaPhoneId ?? null, metaGraphVersion: config?.metaGraphVersion ?? null,
    defaultGraphVersion: WHATSAPP_GRAPH_VERSION, schemaReady, identity: cloudIdentityKey(config),
    cloud: cloudStatus(config),
  };
}

/** Register after the shared /whatsapp-config Communication Settings guard. */
export function registerWhatsappCloudSettings(app: Express) {
  app.get(WHATSAPP_CLOUD_SETTINGS, async (_req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const [config, ready] = await Promise.all([readWhatsappConfig(), whatsappCloudSchemaReady()]);
      return res.json(settingsDto(config, ready));
    } catch { return res.status(503).json({ message: "WhatsApp settings could not be loaded." }); }
  });

  app.put(WHATSAPP_CLOUD_SETTINGS, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const input = settings.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Enter valid Meta IDs and a Graph API version such as v27.0." });
    try {
      const config = await db.transaction(async tx => {
        const existing = await lockWhatsappConfig(tx, true);
        if (!await whatsappCloudSchemaReady(tx)) return null;
        const identityChanged = !existing || input.data.provider !== existing.provider ||
          input.data.metaAppId !== existing.metaAppId || input.data.metaWabaId !== existing.metaWabaId ||
          input.data.metaPhoneId !== existing.metaPhoneId || input.data.metaGraphVersion !== existing.metaGraphVersion;
        const patch = { ...input.data, metaOutboundEnabled: !identityChanged && input.data.provider === "meta_cloud" && !!existing?.metaOutboundEnabled,
          updatedAt: new Date(), updatedBy: getCallerUserId(req) };
        if (identityChanged) invalidateCloudCheck();
        const [saved] = existing ? await tx.update(whatsappConfig).set(patch).where(eq(whatsappConfig.id, existing.id)).returning()
          : await tx.insert(whatsappConfig).values(patch).returning();
        return saved;
      });
      if (!config) return res.status(409).json({ message: "The WhatsApp Cloud database setup is not installed." });
      return res.json(settingsDto(config, true));
    } catch { return res.status(503).json({ message: "WhatsApp settings could not be saved." }); }
  });

  app.post(`${WHATSAPP_CLOUD_SETTINGS}/check`, async (_req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const status = await db.transaction(async tx => {
        const config = await lockWhatsappConfig(tx, false);
        const ready = await whatsappCloudSchemaReady(tx);
        if (ready) await checkCloudConnection(config);
        return settingsDto(config, ready);
      });
      return res.json(status);
    } catch { return res.status(503).json({ message: "WhatsApp connection could not be checked." }); }
  });

  app.put(`${WHATSAPP_CLOUD_SETTINGS}/outbound`, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const input = outbound.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Invalid outbound setting." });
    try {
      const result = await db.transaction(async tx => {
        const config = await lockWhatsappConfig(tx, true);
        if (!config || config.provider !== "meta_cloud" || !await whatsappCloudSchemaReady(tx) ||
          cloudIdentityKey(config) !== input.data.identity) return { reason: "wa_cloud_identity_required" } as const;
        if (input.data.enabled) {
          const state = cloudStatus({ ...config, metaOutboundEnabled: true });
          if (state.outboundReason !== "wa_cloud_reply_ready") return { reason: state.outboundReason };
        }
        const [saved] = await tx.update(whatsappConfig).set({
          metaOutboundEnabled: input.data.enabled, updatedAt: new Date(), updatedBy: getCallerUserId(req),
        }).where(eq(whatsappConfig.id, config.id)).returning();
        return { saved };
      });
      if (!result.saved) return res.status(409).json({ message: serviceReasonText(result.reason, false), reason: result.reason });
      return res.json(settingsDto(result.saved, true));
    } catch { return res.status(503).json({ message: "WhatsApp reply permission could not be saved." }); }
  });
}
