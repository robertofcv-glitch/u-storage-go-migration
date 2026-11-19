import { createHash } from "node:crypto";
import type { WhatsappConfig } from "@shared/schema";
import { WHATSAPP_CLOUD_TARGET, WHATSAPP_GRAPH_VERSION, type WhatsAppCloudCheck, type WhatsAppCloudStatus } from "@shared/whatsappCloud";
import { migrationModeEnabled } from "../migrationSafety";

export const CLOUD_PROVIDER = "meta_cloud";
export const idPattern = /^[1-9]\d{4,24}$/;
export const versionPattern = /^v[1-9]\d{0,2}\.\d{1,2}$/;
export const recipientPattern = /^[1-9]\d{6,14}$/;
export const messageIdPattern = /^wamid\.[A-Za-z0-9+/_=-]{1,500}$/;

export function cloudSecrets() {
  return {
    accessToken: process.env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim() || "",
    appSecret: process.env.WHATSAPP_CLOUD_APP_SECRET?.trim() || "",
    verifyToken: process.env.WHATSAPP_CLOUD_VERIFY_TOKEN?.trim() || "",
  };
}

export function cloudIdentity(config?: WhatsappConfig) {
  if (config?.provider !== CLOUD_PROVIDER) return null;
  const { metaAppId: appId, metaWabaId: wabaId, metaPhoneId: phoneId } = config;
  const version = config.metaGraphVersion ?? WHATSAPP_GRAPH_VERSION;
  return appId && wabaId && phoneId && [appId, wabaId, phoneId].every(x => idPattern.test(x)) && versionPattern.test(version)
    ? { appId, wabaId, phoneId, version } : null;
}
type Identity = NonNullable<ReturnType<typeof cloudIdentity>>;
export const cloudIdentityKey = (config?: WhatsappConfig) => JSON.stringify(cloudIdentity(config));
const connectionKey = (identity: Identity, token: string) => createHash("sha256").update(JSON.stringify([identity, token])).digest("hex");

type Probe = {
  key: string;
  reason: string;
  lastSuccessfulCheck: WhatsAppCloudCheck | null;
};
let probe: Probe | undefined;
let inFlight: Promise<void> | undefined;
let lastStarted = -Infinity;
export function invalidateCloudCheck() { probe = undefined; }

function currentProbe(identity: Identity | null, accessToken: string) {
  return identity && accessToken && probe?.key === connectionKey(identity, accessToken) ? probe : undefined;
}

export function cloudStatus(config?: WhatsappConfig, ignoreGlobalPause = false): WhatsAppCloudStatus {
  const identity = cloudIdentity(config);
  const { accessToken, appSecret, verifyToken } = cloudSecrets();
  const checked = currentProbe(identity, accessToken);
  const lastSuccessfulCheck = checked?.lastSuccessfulCheck ?? null;
  const connectionReason = !identity ? "wa_cloud_identity_required" : !accessToken ? "wa_cloud_access_token_required"
    : checked?.reason ?? "wa_cloud_check_required";
  const receivingReason = !identity ? "wa_cloud_identity_required" : !appSecret ? "wa_cloud_app_secret_required"
    : !verifyToken ? "wa_cloud_verify_token_required" : "wa_cloud_receiving_configured";
  const outboundEnabled = config?.provider === CLOUD_PROVIDER && config.metaOutboundEnabled;
  const outboundReason = !identity ? "wa_cloud_identity_required" : !accessToken ? "wa_cloud_access_token_required"
    : !appSecret ? "wa_cloud_app_secret_required" : !verifyToken ? "wa_cloud_verify_token_required"
    : !outboundEnabled ? "wa_cloud_outbound_off" : !ignoreGlobalPause && migrationModeEnabled() ? "outbound_paused"
    // The diagnostic cache is process-local. It is neither authorization nor
    // a transport prerequisite on another autoscaling instance.
    : "wa_cloud_reply_ready";
  return { connectionReason, receivingReason, outboundReason, outboundEnabled, lastSuccessfulCheck };
}

export function cloudGraphUrl(identity: Identity, suffix = "") {
  return `https://graph.facebook.com/${identity.version}/${identity.phoneId}${suffix}`;
}

export async function boundedGraphJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("Missing Graph response");
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 32_768) {
        void reader.cancel().catch(() => {});
        throw new Error("Oversize Graph response");
      }
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { reader.releaseLock(); }
}

export async function checkCloudConnection(config?: WhatsappConfig) {
  const identity = cloudIdentity(config);
  const { accessToken } = cloudSecrets();
  if (!identity || !accessToken) return cloudStatus(config);

  // A single process-local slot and one simultaneous call, even while an
  // administrator is changing settings. Polling readiness never calls Graph.
  if (inFlight) { await inFlight; return cloudStatus(config); }
  const now = Date.now();
  const key = connectionKey(identity, accessToken);
  if (now - lastStarted < 15_000) return cloudStatus(config);
  lastStarted = now;
  const entry: Probe = {
    key, reason: currentProbe(identity, accessToken)?.reason ?? "wa_cloud_check_required",
    lastSuccessfulCheck: currentProbe(identity, accessToken)?.lastSuccessfulCheck ?? null,
  };
  probe = entry;
  inFlight = (async () => {
    try {
      const response = await fetch(`${cloudGraphUrl(identity)}?fields=id,display_phone_number,verified_name,status`, {
        method: "GET", headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        redirect: "error", signal: AbortSignal.timeout(5_000), cache: "no-store",
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        entry.reason = "wa_cloud_check_failed";
        return;
      }
      const data = await boundedGraphJson(response) as Record<string, unknown> | null;
      const display = (value: unknown) => typeof value === "string" && value.length <= 200 && value.trim() ? value : null;
      const displayPhoneNumber = display(data?.display_phone_number);
      const expected = WHATSAPP_CLOUD_TARGET.displayPhoneNumber.replace(/\D/g, "");
      if (data?.id !== identity.phoneId ||
          (identity.phoneId === WHATSAPP_CLOUD_TARGET.metaPhoneId && displayPhoneNumber &&
           ![expected, expected.replace(/^521/, "52")].includes(displayPhoneNumber.replace(/\D/g, "")))) {
        entry.reason = "wa_cloud_identity_mismatch";
        return;
      }
      entry.lastSuccessfulCheck = {
        phoneId: identity.phoneId, displayPhoneNumber, displayName: display(data.verified_name),
        numberStatus: display(data.status), checkedAt: new Date().toISOString(),
      };
      entry.reason = "wa_cloud_connected";
    } catch {
      entry.reason = "wa_cloud_check_failed";
    }
  })().finally(() => { inFlight = undefined; });
  await inFlight;
  return cloudStatus(config);
}
