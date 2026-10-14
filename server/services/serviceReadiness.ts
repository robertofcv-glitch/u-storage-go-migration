import { eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import { platformSecrets, stripeProfiles, emailConfig as emailConfigTable } from "@shared/schema";
import { migrationMode } from "../migrationSafety";
import { getAiProviderStatus } from "../aiProvider";
import { serviceReadiness, type CredentialPresence, type ServiceId, type ServiceReadiness } from "@shared/serviceReadiness";
import { mailboxStatus } from "./supportMailboxControl";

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

export async function getServiceReadiness() {
  const [gmail, salesforce, twilio, waConfig, profiles, emailConfig, aiConfig] = await Promise.all([
    connectorPresence("google-mail"), connectorPresence("salesforce"),
    db.select({ key: platformSecrets.key }).from(platformSecrets)
      .where(sql`${inArray(platformSecrets.key, ["twilio_account_sid", "twilio_auth_token"])} and length(${platformSecrets.value}) > 0`),
    storage.getWhatsappConfig(),
    // Only booleans leave PostgreSQL; restored key values are not diagnostics.
    db.select({
      configured: sql<boolean>`case when ${stripeProfiles.activeMode} = 'live'
        then coalesce(length(coalesce(nullif(${stripeProfiles.liveSecretKey},''),${stripeProfiles.secretKey})),0)>0 and coalesce(length(coalesce(nullif(${stripeProfiles.livePublishableKey},''),${stripeProfiles.publishableKey})),0)>0
        else coalesce(length(coalesce(nullif(${stripeProfiles.sandboxSecretKey},''),${stripeProfiles.secretKey})),0)>0 and coalesce(length(coalesce(nullif(${stripeProfiles.sandboxPublishableKey},''),${stripeProfiles.publishableKey})),0)>0 end`,
    }).from(stripeProfiles).where(eq(stripeProfiles.isActive, true)).limit(1),
    // getEmailConfig() creates a default row if absent: diagnostics must not.
    db.select().from(emailConfigTable).limit(1).then(rows => rows[0]), storage.getAiAgentConfig(),
  ]);
  const envCrm = !!(process.env.SALESFORCE_INSTANCE_URL && process.env.SALESFORCE_CLIENT_ID && process.env.SALESFORCE_CLIENT_SECRET);
  const mailbox = await mailboxStatus();
  const services: Record<ServiceId, ServiceReadiness> = {
    payments: serviceReadiness(profiles[0]?.configured || (!profiles.length && process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PUBLISHABLE_KEY) ? "present" : "missing", "active_stripe_profile_or_env", migrationMode),
    email: serviceReadiness(mailbox.identityVerified ? gmail : mailbox.configured ? "unknown" : "missing",
      "approved_dedicated_workspace_mailbox", migrationMode, mailbox.sendEnabled),
    whatsapp: serviceReadiness(twilio.length === 2 ? "present" : "missing", "platform_secret_store", migrationMode, !!waConfig?.isActive),
    crm: serviceReadiness(envCrm ? "present" : salesforce, salesforce === "present" ? "replit_salesforce"
      : envCrm ? "env_secrets" : "replit_salesforce", migrationMode),
    audio: serviceReadiness(audioConfigured() ? "present" : "missing", "replit_managed_openai", false, !!aiConfig?.active),
  };
  // Audio is on-demand and not an outbound migration action. Configuration
  // enables an attempt, not a claim of live transcription proof.
  services.audio.available = !!aiConfig?.active && getAiProviderStatus().connected && audioConfigured();
  services.audio.reason = !aiConfig?.active ? "disabled" : !audioConfigured() ? "not_configured"
    : !getAiProviderStatus().connected ? "not_configured" : "configured_unverified";
  if (!migrationMode && !waConfig?.whatsappNumber) services.whatsapp.reason = "not_configured";
  services.email.available = mailbox.sendReady;
  services.email.reason = mailbox.reason;
  return { migrationBlocked: migrationMode, services };
}
