/**
 * Discovery contract, never dispatch authority. IDs identify delivery paths,
 * not similarly named database templates. Keep source references beside paths.
 */
export type EmailPath = {
  id: string;
  purpose: string;
  audience: string;
  action: string;
  identity: string;
  sender: "support-mailbox" | "invitation-only-binding" | "clerk";
  contentSource: string;
  editability: "system-code" | "catalog" | "human" | "provider";
  dispatcher: string | null;
  reachability: "reachable" | "guarded-legacy" | "no-caller" | "provider-managed";
  language: "spanish-system-preserve-input" | "human-verbatim" | "provider-owned";
  evidenceSource: string;
  sourceRefs: string[];
};

const system = (
  id: string, purpose: string, audience: string, action: string, identity: string,
  contentSource: string, dispatcher: string, evidenceSource: string, sourceRefs: string[],
): EmailPath => ({
  id, purpose, audience, action, identity, contentSource, dispatcher, evidenceSource, sourceRefs,
  sender: "support-mailbox", editability: "system-code", reachability: "reachable",
  language: "spanish-system-preserve-input",
});

export const EMAIL_DELIVERY_PATHS: readonly EmailPath[] = [
  system("quote.intake-receipt", "Pre-cotización acknowledgement, not a booking", "customer/prospect",
    "Successful public or assisted submission transaction; pending-only worker",
    "pre-quote:{quoteId}:email", "shared/preQuoteCommunications.ts (not catalog)",
    "processPreQuoteNotifications", "pre_quote_notifications + support_email_messages + delivery_operations",
    ["server/quoteSubmission.ts", "server/services/preQuoteNotifications.ts", "server/routes.ts"]),
  system("quote.final-offer", "Reviewed final offer and matching frozen Spanish PDF", "customer",
    "Authorized prepare, then explicit final-offer send", "final-offer:{offerRevisionId}",
    "finalOffers + finalOfferPdf + outgoingPdf (not catalog)", "sendFinalOffer",
    "quote_final_offer_states.providerEvidence + support_email_messages + delivery_operations",
    ["server/finalOfferRouter.ts", "server/services/finalOffers.ts", "server/services/finalOfferPayments.ts", "server/finalOfferPdf.ts"]),
  system("service.paid-confirmation", "Payment-backed service confirmation, not guaranteed assignment", "customer",
    "Verified-payment handoff queues; serviceOperations collection worker processes pending rows",
    "service-confirmation:{confirmationId}", "paidServiceConfirmation frozen payload (no attachment)",
    "processServiceConfirmations / dispatchServiceConfirmation",
    "service_confirmations + support_email_messages + delivery_operations",
    ["server/services/quoteFinance.ts", "server/services/paidServiceConfirmation.ts", "server/services/serviceOperations.ts"]),
  system("quote.payment-followup", "Operator-requested payment follow-up, no automatic cadence", "customer",
    "Authorized queue reminder, then explicit dispatch; financial/window checks repeated",
    "quote-reminder:{reminderId}", "sentQuoteFollowup.message (not catalog)", "dispatchSentReminder",
    "quote_reminder_intents + quote_finance_events + support_email_messages + delivery_operations",
    ["server/services/sentQuoteFollowup.ts", "server/serviceOperationsRouter.ts"]),
  system("company.team-invitation", "Client-company team invitation", "invited company member",
    "Explicit invitation creation with sendInvitation requested", "company-invitation:{membershipId}",
    "companyInvitationDelivery", "deliverCompanyInvitation",
    "support_email_messages + delivery_operations; helper result is not external receipt",
    ["server/companyRouter.ts", "server/services/companyInvitationDelivery.ts"]),
  system("mover.team-invitation", "Private Mover team invitation", "invited Mover team member",
    "Explicit partner-team invite/resend with send requested", "company-invitation:{membershipId}",
    "companyInvitationDelivery (shared composer)", "deliverCompanyInvitation",
    "support_email_messages + delivery_operations",
    ["server/partnerTeamRouter.ts", "server/services/companyInvitationDelivery.ts"]),
  system("admin.invitation", "Reviewed administrator role invitation", "approved corporate staff",
    "Explicit superadmin send/resend of current invitation version", "platform-invitation:{id}:{version}",
    "platformInvitationMessage (not catalog)", "sendPlatformInvitation via invitationDelivery",
    "platform_invitations + staff_access_audit + support_email_messages + delivery_operations",
    ["server/platformInvitations.ts", "server/services/platformInvitationMessage.ts"]),
  {
    ...system("admin.invitation-only", "Narrow independent administrator email capability", "approved corporate staff",
      "Production-only approved capability selected by invitationDelivery; no general mailbox activation",
      "platform-admin-invitation:production:{fingerprint(platform-invitation:id:version)}",
      "platformInvitationMessage (same composer)", "sendInvitationOnlyEmail",
      "platform_invitations + support_email_messages + delivery_operations",
      ["server/platformInvitations.ts", "server/services/platformInvitationEmail.ts"]),
    sender: "invitation-only-binding",
  },
  system("sourcing.bid-invitation", "Reviewed sourcing-round bid opportunity", "selected Mover",
    "Explicit current-round invitation send; not legacy bidding routes", "bid-invitation:{invitationId}",
    "sourcingBidding frozen invitation evidence", "sendBidInvitation",
    "quote_invitations.emailStatus/deliveryEvidence + support_email_messages + delivery_operations",
    ["server/sourcingRouter.ts", "server/services/sourcingBidding.ts"]),
  system("quote.legacy-estimate-pdf", "Non-dispatch estimate PDF; never establishes final-offer delivery", "customer",
    "Explicit send-pdf; dispatch quotes and frozen final offers rejected",
    "supplied idempotency-key or quote-pdf:[quote,offer,review,proposal,recipient,es]",
    "emailService.sendQuotePdfEmail + newly generated pdfService Spanish PDF",
    "sendQuotePdfEmail", "support_email_messages + delivery_operations; quote document is not send evidence",
    ["server/routes.ts", "server/emailService.ts", "server/pdfService.ts"]),
  {
    ...system("catalog.manual", "Manual catalog message, including custom entries", "selected clients/admins/Movers",
      "POST email-templates/send-manual; email only; saved active/sendMode are not automation",
      "idempotency-key:recipient or exact-content fingerprint", "composeCatalogEmail from stored template",
      "manual-send route + sendEmail", "email_logs (legacy sent means accepted) + support_email_messages + delivery_operations",
      ["server/routes.ts", "server/services/catalogEmail.ts"]),
    editability: "catalog",
  },
  {
    ...system("inbox.human", "Human reply/reply-all or new conversation", "reviewed conversation recipients",
      "Explicit staff send with Idempotency-Key and current recipient preview", "staff Idempotency-Key",
      "Human free text and supplied attachments", "sendStaffEmail",
      "support_email_messages + support_inbox_audit + delivery_operations",
      ["server/supportInboxRouter.ts", "server/services/supportInboxSend.ts"]),
    editability: "human", language: "human-verbatim",
  },
  ...([
    ["welcome", "sendWelcomeEmail", "guarded-legacy", "Registration caller shadowed by Clerk 410"],
    ["password-reset", "sendPasswordResetEmail", "guarded-legacy", "Forgot-password caller shadowed by Clerk 410"],
    ["admin-approval", "sendAdminApprovalEmail", "no-caller", "Export/import only; no invocation"],
    ["admin-denied", "sendAdminAccessDeniedEmail", "no-caller", "Export/import only; no invocation"],
    ["quote-received", "sendQuoteConfirmationEmail", "no-caller", "Superseded by submitted pre-quote receipts"],
    ["bid-invitation", "sendQuoteInvitationEmail", "guarded-legacy", "Legacy bidding mutation middleware returns 409"],
    ["bid-received", "sendBidReceivedEmail", "no-caller", "Export/import only; no invocation"],
    ["bid-accepted", "sendBidAcceptedEmail", "guarded-legacy", "Legacy bidding mutation middleware returns 409"],
    ["quote-status", "sendQuoteStatusUpdateEmail", "no-caller", "Export/import only; no invocation"],
  ] as const).map(([key, fn, reachability, action]): EmailPath => ({
    ...system(`legacy.${key}`, `Legacy ${key} helper, not current automation`, "legacy user/customer/Mover",
      action, "exact-content fingerprint when no explicit operation ID", `emailService.${fn}, not stored catalog`,
      fn, "Historical records only; no current delivery established", ["server/emailService.ts", "server/routes.ts", "server/clerkAuth.ts"]),
    reachability,
  })),
  ...(["verification", "sign-in-code", "password-recovery"] as const).map((kind): EmailPath => ({
    id: `auth.clerk.${kind}`, purpose: `Clerk ${kind}`, audience: "customer/admin/Mover account",
    action: "Clerk frontend/provider authentication flow", identity: "provider-managed challenge",
    sender: "clerk", contentSource: "Clerk environment-specific provider configuration, not application templates",
    editability: "provider", dispatcher: null, reachability: "provider-managed", language: "provider-owned",
    evidenceSource: "Provider authentication evidence; app catalog and Gmail logs do not prove delivery",
    sourceRefs: ["server/clerkAuth.ts", "client/src/pages/ManagedSignIn.tsx"],
  })),
];

export const EMAIL_CATALOG_DEFAULT_KEYS = [
  "welcome", "password_reset", "admin_approval", "quote_confirmation", "quote_invitation",
  "bid_received", "bid_accepted", "quote_status_update", "rating_request_client",
  "rating_request_partner", "rating_reminder",
] as const;

export type CatalogDefinition = {
  id: string; templateKey: string; channel: string; sendMode: string | null; isActive: boolean | null;
  triggerId: string | null; spanishReady: boolean;
};
export type TriggerDefinition = {
  id: string; eventKey: string; templateId: string | null; isEnabled: boolean | null;
  channel: string; delayMinutes: number | null;
};
export function emailDeliveryInventory(catalog: CatalogDefinition[], triggers: TriggerDefinition[]) {
  return {
    version: 1 as const, paths: EMAIL_DELIVERY_PATHS,
    defaults: EMAIL_CATALOG_DEFAULT_KEYS.map(key => ({ key,
      stored: catalog.some(item => item.templateKey === key), automaticDispatcher: null })),
    catalog: catalog.map(item => ({ ...item, id: `catalog:${item.id}`, recordId: item.id,
      deliveryPathId: item.channel === "email" ? "catalog.manual" : null,
      automaticDispatcher: null, editability: "catalog",
      runtimeSender: item.channel === "email" ? "support-mailbox" : null,
      purpose: "Operator-defined catalog content; not an installed business event",
      audience: "Explicitly selected clients/admins/Movers",
      action: "Manual email send only; non-email catalog channels have no dispatcher",
      identity: "recordId identifies content, not a send operation",
      contentSource: "Stored localized fields; manual composition requires Spanish subject and HTML",
      language: "spanish-system-preserve-input",
      evidence: "Not inspected; a saved template is not send evidence",
    })),
    triggers: triggers.map(item => ({ ...item, dispatcher: null, executable: false })),
    evidencePolicy: {
      synthetic: "Composition/transport fixture success only",
      providerAccepted: "Durable provider identifier; not external receipt, reading or visual rendering",
      externalReceipt: "Separate controlled recipient evidence required",
      rendering: "Separate real-client HTML/PDF review required",
    },
  };
}
