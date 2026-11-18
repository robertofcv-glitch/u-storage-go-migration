# Reviewed setup-only data policy

The authoritative **private** manifest is generated from live metadata/counts
under repeatable-read/read-only isolation. It includes columns, nullable-owner
transformations, FK dependencies and an exact approval digest. Its complete
classification is implemented by `scripts/fresh-launch-policy.mjs`; unknown
tables/schemas are BLOCKED, never implicitly retained. Classification applies
also to database-only tables not represented in Drizzle.

## Keep reusable setup

`add_ons`, `ai_agent_config`, `ai_models`, `ai_pricing_prompts`, `cities`,
`city_truck_pricing`, `countries`, `document_types`, `email_event_types`,
`email_senders`, `email_templates`, `email_triggers`, `inventory_catalog_items`,
`inventory_categories`, `inventory_category_keywords`, `inventory_room_keywords`,
`inventory_rooms`, `preset_inventory_items`, `preset_inventory_sets`,
`pricing_defaults`, `pricing_formula_parameters`, `pricing_templates`,
`quote_workflow_statuses`, `services`, `truck_types`, `ustorage_branches`,
`ustorage_settings`.

Stable catalog/pricing/workflow IDs, names, keys, languages, quantities and
relationships survive. Nullable `updated_by` references on pricing/AI definitions
are cleared. Email trigger definition metadata is cleared, not recipient/
campaign state. Branch source/catalog provenance is configuration, not a customer
reservation or an availability proof. Quote-specific proofs are not retained.

Partner document catalogue definitions (`document_types`) remain reusable.
Uploaded versions (`partner_documents`), review/change evidence
(`partner_document_events`) and catalogue actor/change history
(`document_type_events`) are excluded. See `docs/partner-document-library.md`
for the additive migration and privacy/retention boundaries.

Individual personnel profiles, explicit schedules, dated allocations and
personnel change/replacement evidence are operational identity/history data,
not reusable setup. `personnel_allocations` and `personnel_events` are explicitly
excluded alongside existing crews/windows, document versions and reservation
history. Personnel document **type definitions** remain reusable catalogue
configuration; their uploads do not. See `docs/operational-personnel.md`.

## Explicitly transform

- `admin_workspace_sections`: keep layout/order, clear historical editor.
- `platform_roles`, `platform_role_modules`: keep customized definitions and
  policy modules unchanged; clear old authors/editors. No role assignments remain.
  Bootstrap requires an active reviewed wildcard super-admin definition; it never
  repairs a restricted policy to make itself succeed.
- `blog_posts`: retain content/SEO/publication and IDs; clear old author/editor
  user FKs; use organization attribution, zero historical view counters.
- `website_config`: retain branding, translations and website configuration.
- `seo_settings`: keep SEO content/schema/organization configuration; clear editor
  and tracking IDs. Historical analytics are excluded; choosing future tracking
  destinations requires activation review, not a reset of shared provider counters.
- `email_config`: retain non-secret sender/provider/definition configuration;
  select provider settings as NULL in SQL (never read credential payloads);
  reset configured and send-enable flags to false.
- `whatsapp_config`: retain reusable number configuration; clear historical editor,
  cached connection status/check time and deactivate.
- `platform_secrets`: **only** documented `anthropic_credential_source` values
  `anthropic_direct` / `replit_managed` can be exported, with old editor cleared.
  SQL filters out credential rows before fetching values. An invalid preference
  blocks preparation. When absent, the existing direct-key default is unchanged.
  Other credential storage is not read/copied; use native provisioning/Secrets
  and a separate secure reconciliation. No chosen AI billing source is switched.

Required non-null FKs to excluded history block preparation. No fake historical
owner or old user is kept to satisfy a constraint.

## Exclude history and operations

Vehicle-specific recurring patterns, dated windows and identity details are
operational data on `partner_vehicles`/`vehicle_availability_windows`, not reusable
catalogue setup. `vehicle_schedule_events` is excluded with those resources.
The additive vehicle scheduling migration assigns no opening pattern to any
vehicle, does not infer make/model, and does not alter existing windows or
reservation identities. It must be reviewed/applied through the approved
release process; startup never applies it to customer or production data.

`activity_logs`, `admin_access_requests`, `admin_permissions`,
`assignment_crews`, `assignment_reservations`, `assignment_vehicles`,
`companies`, `company_memberships`, `company_migration_markers`,
`conversation_assignments`, `conversations`, `crew_assignment_reservations`,
`crew_availability_windows`, `crm_outbox`, `dispatch_assignments`,
`email_campaigns`, `email_logs`, `inventory_items`, `marketing_page_views`, `marketing_campaign_links`,
`messages`, `mover_profiles`, `operational_services`, `partner_calendar_exceptions`,
`partner_company_memberships`, `partner_crews`, `partner_documents`,
`partner_operating_schedules`, `partner_status_history`, `partner_vehicles`,
`password_reset_tokens`, `quote_activity_log`, `quote_add_ons`, `quote_bids`,
`quote_customer_decisions`, `quote_documents`, `quote_intake_attachments`,
`quote_invitations`, `quote_offer_revisions`, `quote_services`,
`quote_status_history`, `quotes`, `rating_ai_tags`, `rating_comments`,
`rating_requests`, `ratings`, `saved_addresses`, `service_activity_log`,
`service_checklist_items`, `service_collection_events`, `service_collections`,
`service_feedback_requests`, `service_timeline_events`, `sessions`,
`stripe_profiles`, `user_roles`, `users`, `vehicle_availability_windows`,
`whatsapp_conversations`, `whatsapp_messages`.

Also exclude new-schema `delivery_operations`, `crm_release_approvals`,
`whatsapp_status_receipts`, `worker_runs`, `auth_identities`,
`initial_admin_claims`, `fresh_launch_state` from source copying. New initialization
and bootstrap create their own state, never historical receipts/claims.

Campaigns include historical recipient/status state and are wholly excluded;
reusable email templates/triggers remain. Provider probes, delivery approvals/
receipts and worker/migration completion assumptions are not initialization data.
Essential `drizzle.__drizzle_migrations`, when present, is classified as schema
history: preserved in the private preparation but **never overwrites the target's
Publish-managed schema history**.

## Storage outside PostgreSQL

- Reviewed `client/public` generic brand/website runtime assets: private copy with
  SHA-256 and sizes, including related local image references.
- Reviewed public Unsplash blog image references: checked image responses and
  private immutable copies with checksums. Deploy must check accessibility again.
- `attached_assets`, original `brand` sources, `exports`, encrypted/decrypted
  migration/support archives: preserved at source, not imported wholesale.
  Personal customer/partner/quote uploads are excluded with their tables.
- Browser storage/cookies: not exported. Clerk and app preferences use fresh stores.
- Gmail, Stripe, Twilio, CRM and other live providers: no records copied/deleted,
  historical queues released or shared counters reset.

New or shared unreviewed references, missing images and symlinks block preparation.
Private output is chmod-restricted and ignored by Git and deployment.
