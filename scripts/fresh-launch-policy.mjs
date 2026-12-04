// Deliberately exhaustive. Never infer a new table's classification from its name.
export const keepTables = [
  "add_ons", "ancillary_service_config", "ai_agent_config", "ai_models", "ai_pricing_prompts", "cities",
  "city_truck_pricing", "countries", "document_types", "email_event_types",
  "email_senders", "email_templates", "email_triggers", "inventory_catalog_items",
  "inventory_categories", "inventory_category_keywords", "inventory_room_keywords",
  "inventory_rooms", "preset_inventory_items", "preset_inventory_sets",
  "pricing_defaults", "pricing_formula_parameters", "pricing_templates",
  "quote_workflow_statuses", "services", "truck_types", "ustorage_branches", "ustorage_settings",
];
export const transformTables = [
  "admin_workspace_sections", "platform_roles", "platform_role_modules",
  "blog_posts", "website_config", "seo_settings", "email_config", "whatsapp_config",
  "platform_secrets",
];
export const excludeTables = [
  "claude_connector_clients", "claude_connector_grants", "claude_connector_requests",
  "claude_connector_credentials", "claude_connector_access_events",
  "scheduled_closure_corrections", "scheduled_correction_installation",
  "campaign_contact_events",
  "city_service_coverage",
  "sourcing_launch", "sourcing_commitments", "sourcing_commands", "sourcing_rounds",
  "manual_sourcing_commands",
  "personnel_allocations", "personnel_events",
  "personnel_operational_profiles", "personnel_credential_decisions", "service_allocations",
  "service_vehicle_requests", "service_allocation_receipts",
  "quote_vehicle_selections",
  "partner_participation",
  "vehicle_schedule_events",
  "partner_document_events", "document_type_events",
  "platform_invitations",
  "toku_links", "toku_operations", "toku_events", "toku_transactions",
  "toku_refunds", "toku_billing_documents", "toku_reconciliation",
  "activity_logs", "admin_access_requests", "admin_permissions",
  "assignment_crews", "assignment_reservations", "assignment_vehicles",
  "companies", "company_memberships", "company_migration_markers",
  "conversation_assignments", "conversations", "crew_assignment_reservations",
  "crew_availability_windows", "crm_outbox", "dispatch_assignments", "email_campaigns",
  "email_logs", "inventory_items", "marketing_page_views", "marketing_campaign_links", "messages", "mover_profiles",
  "operational_services", "partner_calendar_exceptions", "partner_company_memberships",
  "partner_crews", "partner_documents", "partner_operating_schedules", "partner_status_history",
  "mover_lifecycle_events", "mover_document_waiver_events", "mover_document_policies", "mover_incident_events",
  "partner_vehicles", "password_reset_tokens", "quote_activity_log",
  "quote_audit_events", "quote_business_actions", "quote_cancellation_authorizations", "quote_service_completions", "assisted_draft_closures", "quote_history_references",
  "quote_payment_receipts", "quote_finance_events", "quote_offer_payment_windows",
  "quote_followup_attempts", "quote_reminder_intents", "quote_cancellations", "quote_refunds",
  "quote_additional_charges", "quote_additional_charge_receipts",
  "quote_price_adjustments", "quote_adjustment_refunds",
  "quote_add_ons", "quote_bids", "quote_customer_decisions", "quote_documents",
  "quote_intake_attachments", "dossier_entries", "service_evidence_files", "dossier_binary_objects", "quote_invitations", "quote_offer_revisions", "quote_final_offer_states", "quote_services",
  "quote_status_history", "quotes", "rating_ai_tags", "rating_comments", "rating_requests",
  "ratings", "saved_addresses", "service_activity_log", "service_checklist_items",
  "service_collection_events", "service_collections", "service_feedback_requests", "service_confirmations",
  "service_survey_versions", "service_survey_settings", "service_survey_questions", "service_survey_options",
  "service_survey_question_revisions", "service_survey_invitations", "service_survey_responses",
  "service_survey_deliveries", "service_survey_events",
  "service_timeline_events", "service_preparations", "service_execution_receipts", "service_physical_completions",
  "partner_service_evidence", "sessions", "stripe_profiles", "user_roles", "users",
  "vehicle_availability_windows", "whatsapp_conversations", "whatsapp_messages",
  "delivery_operations", "crm_release_approvals", "whatsapp_status_receipts", "worker_runs",
  "auth_identities", "initial_admin_claims",
  "client_prospects", "quote_prospects", "quote_client_intakes", "customer_commercial_contacts",
  "existing_staff_signup_exemptions", "guest_quote_submissions", "quote_access_rate_limits", "quote_abuse_budgets", "pre_quote_notifications", "admin_deletion_operations",
  "fresh_launch_state",
  "support_store_identity", "support_staff",
  "support_mailboxes", "support_switch_previews", "support_tickets", "support_email_messages",
  "support_private_notes", "support_inbox_audit", "support_sync_exclusions",
];
export function classifyTable(schema, table) {
  if (schema === "drizzle" && table === "__drizzle_migrations") return "keep-schema-history";
  if (schema !== "public") return "BLOCKED";
  if (keepTables.includes(table)) return "keep";
  if (transformTables.includes(table)) return "transform";
  if (excludeTables.includes(table)) return "exclude";
  return "BLOCKED";
}
export const redactedColumns = {
  email_config: ["provider_settings"],
};
export const overrides = {
  email_triggers: { metadata: null },
  blog_posts: { author: "U-Storage Go", view_count: 0 },
  email_config: {
    is_configured: false, functional_emails_enabled: false,
    transactional_emails_enabled: false, marketing_emails_enabled: false, provider_settings: null,
  },
  whatsapp_config: {
    is_active: false, last_connection_check: null, connection_status: "disconnected", meta_outbound_enabled: false,
  },
  seo_settings: { google_analytics_id: null, google_tag_manager_id: null, facebook_pixel_id: null },
};
