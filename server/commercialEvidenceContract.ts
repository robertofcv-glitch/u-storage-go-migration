import { getTableColumns, getTableName } from "drizzle-orm";
import {
  quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions,
  operationalServices, serviceCollections, quotePaymentReceipts,
  quoteServiceCompletions, servicePhysicalCompletions, quoteCancellations,
  quoteAdditionalChargeReceipts, quoteFinanceEvents,
} from "@shared/schema";

/** SELECT * dependencies shared by runtime readiness and read-only diagnostics. */
export const commercialEvidenceTables = [
  quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions,
  operationalServices, serviceCollections, quotePaymentReceipts,
  quoteServiceCompletions, servicePhysicalCompletions, quoteCancellations,
  quoteAdditionalChargeReceipts, quoteFinanceEvents,
];
export const commercialEvidenceIdentifiers = commercialEvidenceTables.flatMap(table =>
  Object.values(getTableColumns(table)).map(column => `${getTableName(table)}.${column.name}`));

// These are prerequisites, not a certificate of correct function bodies.
// Behavioral guard verification belongs to the disposable upgrade rehearsal.
export const commercialGuardTriggers = [
  ["quotes", "guard_quote_commercial"],
  ["quotes", "aa_quote_successful_outcome"],
  ["quotes", "quote_durable_audit"],
  ["quote_audit_events", "immutable_quote_audit"],
  ["quote_business_actions", "immutable_quote_actions"],
  ["quote_activity_log", "immutable_quote_evidence"],
  ["quote_status_history", "immutable_quote_evidence"],
  ["quote_offer_revisions", "immutable_quote_evidence"],
  ["quote_customer_decisions", "immutable_quote_evidence"],
  ["quote_final_offer_states", "final_offer_state_guard"],
  ["quote_final_offer_states", "final_offer_binding_guard"],
  ["quote_payment_receipts", "quote_receipt_guard"],
  ["quote_payment_receipts", "quote_receipt_source_guard"],
  ["quote_finance_events", "finance_event_immutable"],
  ["quote_additional_charge_receipts", "guard_additional_charge_receipt"],
  ["service_collections", "guard_confirmed_collection_evidence"],
  ["operational_services", "guard_confirmed_service_link"],
  ["quote_service_completions", "commercial_completion_guard"],
  ["service_physical_completions", "service_physical_completion_immutable"],
  ["service_physical_completions", "commercial_physical_completion_guard"],
] as const;

export const commercialGuardFunctions = [
  "platform_role_permissions(text,text)", "platform_lock_authority(text,text,text[])",
  "platform_actor_has_permission(text,text)", "platform_quote_owner_eligible(text)",
  "platform_role_guard_contract()",
  "guard_quote_commercial_write()", "quote_unresolved_initialization_allowed(quotes)",
  "quote_has_funds(character varying)", "quote_has_full_payment(quotes)",
  "quote_has_current_send(quotes)", "guard_quote_receipt()", "guard_quote_successful_outcome()",
] as const;
