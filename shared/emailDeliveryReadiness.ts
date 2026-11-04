import type { MailboxStatus } from "./emailInbox";

export type EmailGate = { state: "configured" | "blocked" | "unknown"; reason: string };
const gate = (value: boolean, reason: string): EmailGate => ({ state: value ? "configured" : "blocked", reason });
const unknown = (reason: string): EmailGate => ({ state: "unknown", reason });

/** Stored control metadata, not a provider probe or per-message send permission. */
export function emailDeliveryReadiness(input: {
  environment: string; migrationBlocked: boolean; providerActivationAllowed: boolean;
  mailbox?: MailboxStatus; binding: string;
  invitationOnlyConfigured: boolean;
}) {
  const m = input.mailbox;
  const controls = m?.storeReady ? m : undefined;
  const scoped = !!m?.sendReady && !!m.generalReleaseApproved && !m.controlledRecipient &&
    m.transactionalPolicy === "allow" && !input.migrationBlocked && input.providerActivationAllowed;
  return {
    version: 1 as const, observedEnvironment: input.environment, binding: input.binding,
    observedAt: new Date().toISOString(), authority: "diagnostic-only" as const,
    safeguards: { migrationBlocked: input.migrationBlocked, providerActivationAllowed: input.providerActivationAllowed },
    gates: {
      storage: m ? m.storeReady ? gate(true, "metadata_and_privileges_only_not_commit_proof")
        : ["production_only_paused", "prelaunch_paused", "shared_store_required", "shared_store_schema_required", "shared_store_permission_required"].includes(m.reason)
          ? gate(false, m.reason) : unknown("storage_metadata_unavailable") : unknown("metadata_unavailable"),
      mailboxIdentity: controls ? gate(controls.identityVerified, "stored_identity_verification_not_live_provider_probe") : unknown("metadata_unavailable"),
      binding: unknown("current_provider_binding_not_probed"),
      intake: controls ? gate(controls.readReady, "stored_intake_gates_not_mailbox_sync_proof") : unknown("metadata_unavailable"),
      sendAuthorization: controls ? gate(controls.sendReady && input.providerActivationAllowed && !input.migrationBlocked,
        "stored_send_gates_not_provider_acceptance") : unknown("metadata_unavailable"),
      transactionalRelease: controls ? gate(scoped, "general_release_and_transactional_policy_required") : unknown("metadata_unavailable"),
      workerEligibility: unknown("per_intent_state_cutoff_generation_financial_and_expiry_checks_required"),
      invitationOnly: gate(input.invitationOnlyConfigured, "separate_capability_configuration_only_not_binding_or_delivery_proof"),
      providerAcceptance: unknown("message_specific_evidence_not_inspected"),
      externalReceipt: unknown("controlled_recipient_verification_required"),
      visualRendering: unknown("real_client_verification_required"),
    },
    controlledTestOnly: controls ? !!controls.controlledRecipient : null,
    storedRoundTripRecorded: controls ? controls.roundTripVerified : null,
    production: input.environment === "production"
      ? { state: "observed_here" as const, reason: "only_current_runtime_metadata" }
      : { state: "unknown" as const, reason: "preview_cannot_establish_published_runtime_gates" },
    approvalsRequired: controls ? [
      ...(!controls.identityVerified ? ["verify_current_mailbox_identity_and_binding"] : []),
      ...(!controls.readReady ? ["approve_intake_for_current_scope"] : []),
      ...(!controls.sendReady ? ["approve_controlled_sending"] : []),
      ...(!controls.generalReleaseApproved ? ["record_controlled_round_trip_and_general_release"] : []),
      ...(controls.transactionalPolicy !== "allow" ? ["approve_transactional_policy"] : []),
    ] : ["inspect_runtime_control_metadata_before_determining_approvals"],
    immutableBoundary: "No held, expired, suppressed, review or uncertain intent is promoted or replayed",
  };
}
