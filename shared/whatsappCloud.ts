export const WHATSAPP_GRAPH_VERSION = "v27.0";
export const WHATSAPP_CLOUD_SETTINGS = "/api/admin/whatsapp-config/cloud";
export const WHATSAPP_CLOUD_WEBHOOK = "/api/webhooks/whatsapp/cloud";
export const WHATSAPP_CLOUD_TARGET = {
  metaAppId: "984370494233384",
  metaWabaId: "328422430357420",
  metaPhoneId: "1509616512238584",
  displayPhoneNumber: "+52 1 55 2713 1187",
};

export interface WhatsAppCloudCheck {
  phoneId: string;
  displayPhoneNumber: string | null;
  displayName: string | null;
  numberStatus: string | null;
  checkedAt: string;
}

export interface WhatsAppCloudStatus {
  connectionReason: string;
  lastSuccessfulCheck: WhatsAppCloudCheck | null;
  receivingReason: string;
  outboundReason: string;
  outboundEnabled: boolean;
}

export function metaConversationPhoneId(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || !("metaPhoneId" in metadata)) return null;
  return typeof metadata.metaPhoneId === "string" ? metadata.metaPhoneId : null;
}
