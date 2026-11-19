import { inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import { platformSecrets } from "@shared/schema";
import type { MailboxStatus } from "@shared/emailInbox";
import { goLiveHoldState, migrationModeEnabled } from "../migrationSafety";
import { getAiProviderStatus } from "../aiProvider";
import { serviceEntry, serviceReasonText, type CredentialPresence, type ServiceId, type ServiceReadiness } from "@shared/serviceReadiness";
import { mailboxStatus } from "./supportMailboxControl";
import { checkStripeReadiness, type StripeProbe } from "./stripeReadiness";
import { runtimeGate } from "./toku/adapter";
import { cloudSecrets, cloudStatus, CLOUD_PROVIDER } from "./whatsappCloudConnection";

export function audioConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(env.AI_INTEGRATIONS_OPENAI_API_KEY && env.AI_INTEGRATIONS_OPENAI_BASE_URL);
}

/** Read connector metadata only. Never acquire OAuth tokens or run a provider write. */
export async function connectorPresence(name: string): Promise<CredentialPresence> {
  const hostname = process.env.REPLIT_CONNECTORS_HOSTNAME;
  const identity = process.env.REPL_IDENTITY
    ? `repl ${process.env.REPL_IDENTITY}`
    : process.env.WEB_REPL_RENEWAL ? `depl ${process.env.WEB_REPL_RENEWAL}` : null;
  if (!hostname || !identity) return "unknown";
  try {
    const response = await fetch(`https://${hostname}/api/v2/connection?include_secrets=false&connector_names=${encodeURIComponent(name)}`, {
      headers: { Accept: "application/json", "X_REPLIT_TOKEN": identity },
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return "unknown";
    const data = await response.json();
    if (!Array.isArray(data.items)) return "unknown";
    return data.items.length ? "present" : "missing";
  } catch { return "unknown"; }
}

const EMAIL_TURNED_OFF = new Set(["production_only_paused", "prelaunch_paused", "sending_approval_required"]);

export function emailService(mailbox: MailboxStatus | undefined, gmail: CredentialPresence): ServiceReadiness {
  const source = "approved_dedicated_workspace_mailbox";
  const credentials: CredentialPresence = mailbox?.identityVerified ? gmail : mailbox?.configured ? "unknown" : "missing";
  if (!mailbox) return serviceEntry("needs_setup", "mailbox_unavailable", "unknown", source);
  if (mailbox.sendReady) return serviceEntry("ready", mailbox.controlledRecipient ? "email_controlled_recipient" : "email_ready", credentials, source);
  // Verified and approved, but the owner has not switched sending on.
  const reason = mailbox.reason === "configured_unverified_delivery" || (mailbox.identityVerified && !mailbox.sendEnabled && mailbox.storeReady)
    ? "sending_approval_required" : mailbox.reason;
  return serviceEntry(EMAIL_TURNED_OFF.has(reason) ? "turned_off" : "needs_setup", reason, credentials, source);
}

export function notificationsService(email: ServiceReadiness, mailbox: MailboxStatus | undefined): ServiceReadiness {
  const source = "support_mailbox_release";
  if (!email.available || !mailbox) return serviceEntry("needs_setup", "notifications_email_not_ready", email.credentials, source);
  if (!mailbox.generalReleaseApproved || mailbox.controlledRecipient)
    return serviceEntry("needs_setup", "notifications_release_required", email.credentials, source);
  if (mailbox.transactionalPolicy !== "allow") return serviceEntry("turned_off", "notifications_turned_off", email.credentials, source);
  return serviceEntry("ready", "notifications_ready", email.credentials, source);
}

export function tokuService(env: NodeJS.ProcessEnv = process.env): ServiceReadiness {
  const gate = runtimeGate({ ...env, MIGRATION_MODE: undefined });
  const credentials: CredentialPresence = env.TOKU_API_KEY ? "present" : "missing";
  const reason = gate === "missing_key" ? "toku_not_configured" : gate === "activation_required" ? "toku_approval_required"
    : gate === "account_setup" ? "toku_account_setup" : "toku_ready";
  return serviceEntry(gate ? "needs_setup" : "ready", reason, credentials, "toku_env_settings");
}

export function crmService(presence: CredentialPresence, source: string, env: NodeJS.ProcessEnv = process.env): ServiceReadiness {
  if (presence === "missing") return serviceEntry("needs_setup", "salesforce_not_connected", presence, source);
  if (presence === "unknown") return serviceEntry("needs_setup", "salesforce_connection_unknown", presence, source);
  const approved = env.CRM_WORKER_APPROVED === "true" && env.CRM_MAPPING_APPROVED === "true" &&
    /^[A-Za-z][A-Za-z0-9_]*__c$/.test(env.SALESFORCE_EXTERNAL_ID_FIELD || "");
  return serviceEntry(approved ? "ready" : "needs_setup", approved ? "crm_ready" : "crm_approval_required", presence, source);
}

/** Outbound services report ready / needs setup / turned off with a plain reason.
 * Diagnostics only: each send still applies its own credential, approval,
 * release, duplicate-protection and frozen-evidence checks. */
export async function getServiceReadiness(options: { stripeProbe?: StripeProbe } = {}) {
  const paused = migrationModeEnabled();
  const pausedReason = paused && process.env.MIGRATION_MODE !== "true" && goLiveHoldState() !== "none"
    ? "go_live_retirement_pending" : "outbound_paused";
  const [gmail, salesforce, twilio, waConfig, aiConfig, mailbox] = await Promise.all([
    connectorPresence("google-mail"), connectorPresence("salesforce"),
    db.select({ key: platformSecrets.key }).from(platformSecrets)
      .where(sql`${inArray(platformSecrets.key, ["twilio_account_sid", "twilio_auth_token"])} and length(${platformSecrets.value}) > 0`),
    storage.getWhatsappConfig(),
    storage.getAiAgentConfig(),
    mailboxStatus().catch(() => undefined),
  ]);
  const envCrm = !!(process.env.SALESFORCE_INSTANCE_URL && process.env.SALESFORCE_CLIENT_ID && process.env.SALESFORCE_CLIENT_SECRET);
  const twilioPresence: CredentialPresence = twilio.length === 2 ? "present" : "missing";
  const whatsappCloud = waConfig?.provider === CLOUD_PROVIDER ? cloudStatus(waConfig, true) : undefined;
  const metaCredentials: CredentialPresence = Object.values(cloudSecrets()).every(Boolean) ? "present" : "missing";

  const email = emailService(mailbox, gmail);
  const services: Record<ServiceId, ServiceReadiness> = {
    email,
    notifications: notificationsService(email, mailbox),
    whatsapp: whatsappCloud ? serviceEntry(
      whatsappCloud.outboundReason === "wa_cloud_reply_ready" ? "ready" : whatsappCloud.outboundReason === "wa_cloud_outbound_off" ? "turned_off" : "needs_setup",
      whatsappCloud.outboundReason, metaCredentials, "replit_secrets",
    ) : waConfig && waConfig.provider !== "twilio" ? serviceEntry("needs_setup", "wa_cloud_identity_required", "unknown", "replit_secrets")
      : twilioPresence === "missing" ? serviceEntry("needs_setup", "twilio_not_configured", twilioPresence, "platform_secret_store")
      : !waConfig?.whatsappNumber ? serviceEntry("needs_setup", "whatsapp_number_missing", twilioPresence, "platform_secret_store")
        : !waConfig.isActive ? serviceEntry("turned_off", "whatsapp_turned_off", twilioPresence, "platform_secret_store")
          : serviceEntry("ready", "whatsapp_ready", twilioPresence, "platform_secret_store"),
    // Stripe is probed read-only (cached) and skipped entirely while paused.
    payments: paused ? serviceEntry("turned_off", pausedReason, "unknown", "active_stripe_profile_or_env")
      : await checkStripeReadiness({ probe: options.stripeProbe }).then(s =>
        serviceEntry(s.state, s.reason, s.source ? "present" : "missing", s.source === "environment" ? "env_secrets" : "active_stripe_profile")),
    toku: tokuService(),
    crm: crmService(envCrm ? "present" : salesforce, envCrm ? "env_secrets" : "replit_salesforce"),
    // Audio is on-demand, not outbound messaging.
    audio: !aiConfig?.active ? serviceEntry("turned_off", "audio_turned_off", audioConfigured() ? "present" : "missing", "replit_managed_openai")
      : !audioConfigured() || !getAiProviderStatus().connected ? serviceEntry("needs_setup", "audio_not_configured", audioConfigured() ? "present" : "missing", "replit_managed_openai")
        : serviceEntry("ready", "audio_ready", "present", "replit_managed_openai"),
  };
  if (paused) for (const id of ["email", "notifications", "whatsapp", "toku", "crm"] as const)
    services[id] = serviceEntry("turned_off", pausedReason, services[id].credentials, services[id].credentialSource);
  return { outboundPaused: paused, services,
    ...(whatsappCloud ? { whatsappCloud: paused ? { ...whatsappCloud, outboundReason: pausedReason } : whatsappCloud } : {}) };
}

export type ServiceReadinessReport = Awaited<ReturnType<typeof getServiceReadiness>>;

const SERVICE_LABELS: Record<ServiceId, string> = {
  email: "Email", notifications: "Automatic notifications", whatsapp: "WhatsApp", payments: "Payments",
  toku: "Toku", crm: "CRM (Salesforce)", audio: "Audio",
};

/** Clear refusal for an action whose service is not ready; null when it may proceed. */
export async function serviceRefusal(id: ServiceId, readiness?: ServiceReadinessReport) {
  const { services } = readiness ?? await getServiceReadiness();
  const item = services[id];
  if (item.available) return null;
  return {
    status: 423 as const,
    body: {
      code: item.state === "turned_off" ? "SERVICE_TURNED_OFF" : "SERVICE_NEEDS_SETUP",
      service: id, state: item.state, reason: item.reason,
      message: `${SERVICE_LABELS[id]} ${item.state === "turned_off" ? "is turned off" : "needs setup"}: ${serviceReasonText(item.reason, false)} Nothing was sent.`,
    },
  };
}

export function requireServiceReady(id: ServiceId) {
  return async (_req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) => {
    try {
      const refusal = await serviceRefusal(id);
      if (refusal) return res.status(refusal.status).json(refusal.body);
      next();
    } catch {
      res.status(503).json({ code: "READINESS_UNAVAILABLE", service: id, message: "Service readiness could not be checked. Nothing was sent." });
    }
  };
}
