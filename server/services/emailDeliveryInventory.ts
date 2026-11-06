import { sql } from "drizzle-orm";
import { db } from "../db";
import { emailTemplates, emailTriggers, emailEventTypes, emailCampaigns } from "@shared/schema";
import { emailDeliveryInventory } from "@shared/emailDeliveryInventory";
import { emailDeliveryReadiness } from "@shared/emailDeliveryReadiness";
import { mailboxStatus } from "./supportMailboxControl";
import { sharedStoreBinding, inboxProviderActivationAllowed } from "./supportInboxStore";
import { migrationModeEnabled } from "../migrationSafety";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME } from "@shared/emailInbox";

/** Explicit projections: no bodies, recipients, tokens, provider calls or writes.
 * Avoid storage.getEmailConfig(), which creates defaults as a side effect.
 */
export async function getEmailDeliveryInventory() {
  const [catalog, triggers, events, campaigns] = await Promise.all([
    db.select({
      id: emailTemplates.id, templateKey: emailTemplates.templateKey, channel: emailTemplates.channel,
      sendMode: emailTemplates.sendMode, isActive: emailTemplates.isActive, triggerId: emailTemplates.triggerId,
      spanishReady: sql<boolean>`length(trim(${emailTemplates.subjectEs})) > 0 and length(trim(${emailTemplates.bodyHtmlEs})) > 0`,
    }).from(emailTemplates),
    db.select({
      id: emailTriggers.id, eventKey: emailTriggers.eventKey, templateId: emailTriggers.templateId,
      isEnabled: emailTriggers.isEnabled, channel: emailTriggers.channel, delayMinutes: emailTriggers.delayMinutes,
    }).from(emailTriggers),
    db.select({ id: emailEventTypes.id, eventKey: emailEventTypes.eventKey,
      isActive: emailEventTypes.isActive }).from(emailEventTypes),
    db.select({ id: emailCampaigns.id, templateId: emailCampaigns.templateId,
      channel: emailCampaigns.channel, status: emailCampaigns.status, isActive: emailCampaigns.isActive }).from(emailCampaigns),
  ]);
  return {
    ...emailDeliveryInventory(catalog, triggers),
    senders: {
      support: { from: SUPPORT_MAILBOX, replyTo: SUPPORT_MAILBOX, displayName: SUPPORT_SENDER_NAME },
      invitationOnly: { from: SUPPORT_MAILBOX, replyTo: SUPPORT_MAILBOX, binding: "independent-owner-approved" },
      authentication: { provider: "clerk", identity: "provider-managed-not-inspected" },
    },
    events: events.map(event => ({ ...event, catalogDispatcher: null })),
    campaigns: campaigns.map(campaign => ({ ...campaign, dispatcher: null, executable: false })),
    readiness: await getCommunicationReadiness(),
  };
}

/** Reuse the inventory contract without granting catalog/conversation access. */
export async function getCommunicationReadiness() {
  let mailbox;
  try { mailbox = await mailboxStatus(); } catch { /* Unknown, not healthy. */ }
  return emailDeliveryReadiness({
      environment: process.env.NODE_ENV === "production" ? "production" : "development",
      binding: sharedStoreBinding(), outboundPaused: migrationModeEnabled(),
      providerActivationAllowed: inboxProviderActivationAllowed(), mailbox,
      invitationOnlyConfigured: process.env.NODE_ENV === "production" &&
        process.env.ADMIN_INVITATION_EMAIL_ENABLED === "true" &&
        !!process.env.ADMIN_INVITATION_GMAIL_CONNECTION_ID && !!process.env.APP_URL,
    });
}
