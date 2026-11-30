/** Reviewed cleanup-only dependencies. Not a general feature migration list. */
export const cleanupRepairGuards = [
  { name: "guard_sourcing_packet", file: "0064_direct_sourcing.sql", hash: "ffccb3f0f825847411e7c0070fb8fc23" },
  { name: "guard_sourcing_round", file: "0065_sourcing_bidding.sql", hash: "ccc6fa8457cd3d9b83cc4871e0aa2500" },
  { name: "guard_round_bid", file: "0065_sourcing_bidding.sql", hash: "4140ad78b9e07cb3a1b6197fa970af37" },
  { name: "protect_service_confirmation_intent", file: "0059_paid_service_handoff.sql", hash: "31caa6e0d2f08e2f10fde014f54395a7" },
  { name: "retain_service_allocation_evidence", file: "0084_service_first_allocation.sql", hash: "2de9bb26b8a167820ac0224538ecd1f4" },
  { name: "invalidate_service_preparation", args: "character varying,text,text", file: "0062_service_execution.sql", hash: "0d160c10aa9710432716d4ed49272945" },
] as const;

export const cleanupRepairBindings = [
  ["sourcing_commitments", "sourcing_packet_guard", "guard_sourcing_packet", 27, "UPDATE OR DELETE"],
  ["sourcing_rounds", "sourcing_round_guard", "guard_sourcing_round", 27, "UPDATE OR DELETE"],
  ["quote_bids", "sourcing_bid_guard", "guard_round_bid", 31, "INSERT OR UPDATE OR DELETE"],
  ["service_confirmations", "service_confirmation_immutable", "protect_service_confirmation_intent", 27, "UPDATE OR DELETE"],
  ["service_allocation_receipts", "allocation_receipt_retained", "retain_service_allocation_evidence", 27, "UPDATE OR DELETE"],
  ["personnel_credential_decisions", "credential_decision_retained", "retain_service_allocation_evidence", 27, "UPDATE OR DELETE"],
] as const;

export const cleanupRepairColumns: Record<string, readonly string[]> = {
  // The financial/delivery report reads this even when crm_outbox has no rows.
  // An empty approval store grants no delivery authority; a missing one is not
  // proof that no approvals exist.
  crm_release_approvals: ["outbox_id", "approved_by", "evidence_reference", "approved_payload", "approved_at", "revoked"],
  service_confirmations: ["id", "service_id", "quote_id", "status", "payload", "reservation", "created_at"],
  service_allocation_receipts: ["id", "scope", "key", "fingerprint", "result", "created_at"],
  service_allocations: ["assignment_id", "company_id", "version", "draft", "confirmed"],
  service_vehicle_requests: ["id", "assignment_id", "company_id", "vehicle_ids", "status"],
  quote_vehicle_selections: ["quote_id", "version", "selection"],
  personnel_credential_decisions: ["id", "crew_id", "company_id", "function", "status", "evidence"],
  personnel_operational_profiles: ["crew_id", "company_id", "capabilities"],
  service_preparations: ["service_id", "version", "approvals"],
  service_timeline_events: ["service_id", "type", "note", "metadata"],
  sourcing_commitments: ["id", "current", "status", "responded_by", "membership_id", "response_note", "responded_at"],
  sourcing_rounds: ["id", "quote_id", "current", "status", "deadline", "selected_bid_id", "selected_by", "selected_at"],
  quote_invitations: ["id", "round_id", "mover_profile_id", "status"],
  quote_bids: ["id", "round_id", "quote_id", "invitation_id", "mover_profile_id"],
};
