# Detailed quote origins

See `docs/quote-origin-tagging.md` for campaign link templates, safe evidence limits,
trusted embed protocol and the source projection contract. Acquisition is
browser-supplied evidence, separate from capture mode, partner/owner identity and
employee credit. First arrival stays fixed; latest qualifying referral updates
only before submission. Explicit UTM values retain sanitized spelling/case;
classification is separate. Historical records without detailed capture are
never backfilled on resume. Generic printed `/QR` cannot identify a placement.
Managed nullable columns are declared in `shared/managedSchema.ts`; the reviewed
acquisition guard is not carried by Publish. See
`docs/quote-attribution-reliability.md` for release prerequisites and safe rollback.
No startup/request production DDL, historical rewrite or outbound sending.

# Ruku Move - Moving Services Marketplace

## Test suites and the Run button

- The Run button (and every task environment boot) starts only **Start application** and **typecheck**. Owner decision, 2026-11-10: the full set of browser suites took about 27 minutes per boot.
- Each task runs only the named test suites for the area it changed, plus the type check. A full run of every suite happens only when the owner asks (for example, before a big publish).
- Never add test suites to the Run button's group. New suites go in as their own named workflows.

## Email operations inventory

- Current runtime-path contract, read-only readiness semantics, V1 coverage and production verification handoff: `docs/email-delivery-inventory.md`.
- Use actual reachable callers, not saved template/trigger names, to identify delivery paths. Preview pauses never establish production readiness. Inventory access does not authorize provider calls, queue processing or historical replay.

## Dropdown controls

- Use platform-styled Select/Command/Popover or DropdownMenu for application-owned dropdowns, never visible HTML `<select>` pickers.
- For existing HTML option declarations use `PlatformSelect`; it preserves empty values, form validation and bubbling dirty-form events, and adds search for long lists. Keep action-menu semantics distinct from field selection.
- `npm run check` audits this rule. The only application-source native select exception is the noninteractive private form bridge. Calendar month/year dropdowns must keep the shared styled override.
- Inventory, contracts, provider-owned exclusions and regression instructions: `docs/platform-dropdowns.md`.

## Fresh launch: source-preserving development

- Current policy/runbook: `docs/fresh-launch-data-policy.md`, `docs/fresh-launch-runbook.md` and `docs/publish-readiness.md`. Launch with reusable setup and new accounts only; no historical users, customers, partners or commercial operations. No production writes/publication/outbound/domain cutover are approved.
- Connection inventory: `docs/service-connections.md`. Gmail passed a read-only connectivity check; delivery remains blocked. Google Places autocomplete/details and Routes API driving distance/time passed live checks. Managed Anthropic/OpenAI setup remains pending.
- Media readiness: `docs/media-file-readiness.md`. Local image/audio/video/document processing and deterministic CSV/Excel imports passed focused checks. Live AI perception/transcription remain unverified until managed providers are provisioned.

- Run with **Start application** (`npm run dev:launch`). Express/Vite share port 5000, backed by a separately initialized loopback clean launch database. Missing private preparation/rehearsal evidence fails closed, not back to the restored source. Never enable FRESH_LAUNCH_MODE on the live platform.
- Contact saving in the preview requires the reviewed `0078_customer_commercial_contacts.sql` prerequisite. The launcher prepares and checks it only after verifying the loopback server, exact dataset database, role and setup marker, on fresh launch and restart. It never backfills records or prepares managed development, the restored source or production. Missing table/columns in contact actions return `CONTACT_SETUP_REQUIRED`; preserve edits and retry explicitly after technical setup.
- Preparation boundaries, focused regression instructions and separate production evidence: `docs/preview-contact-saving.md`.
- **Live saving:** production (existing platform) saves normally through the main database connection; roles, permissions, ownership checks, audit history and offer/payment guards control changes. The narrow quote/account/pricing/blog-removal/page-view writers remain. Owner's republish-and-click check: `START_HERE.md` → "Live platform saving".
- Dependencies use the existing npm lockfile. Type checking/build pass; browser checks distinguish controlled-provider evidence from actual Clerk inbox verification/recovery.
- The encrypted database backup was authenticated and restored into this workspace's previously empty **development** database. All 95 public-table row counts matched the backup before testing.
- PostgreSQL connections use the standard `pg` driver, compatible with both this workspace's local PostgreSQL and the original remote PostgreSQL service.
- **Outgoing services are live (since 2026-11-06).** `MIGRATION_MODE` is no longer set in shared/production config; the original site is retired. Each service still needs its own setup: Gmail mailbox verification/release, Stripe profile (keys validated read-only; sandbox keys in production = "needs setup"), Toku approval flags, CRM approvals, Twilio for WhatsApp. Admin status (`AdminServiceReadiness`) shows each as ready / needs setup / turned off with a plain reason. Preview (`launch-preview.mjs`) and the isolated test runner still force `MIGRATION_MODE=true` as a test-only outbound pause — never re-add it to deployed config.
- **Go-live retirement:** at startup with outgoing live, queued items created before 2026-11-06T04:30Z (CRM outbox, pending pre-quote receipts, pending/failed paid confirmations) are marked `retired` with a reason — never deleted, never sent; repeat-safe. Fail-closed: outbound stays on hold and workers wait until retirement commits (auto-retry). Retired CRM leads are terminal (no re-enqueue). Held/review/uncertain records stay untouched. Owner check: `docs/service-connections.md` → "Owner checklist".
- Original assets, brand sources, documentation, and QR exports have been recovered from the authenticated supporting archive. Decrypted backups stay in ignored `.migration-private/`; private production configuration and historical agent/task files were not extracted.
- Salesforce and managed AI providers have not been reconnected/configured here. Direct Claude is configured using the workspace-scoped Anthropic credential in Secrets and the shared AI adapter. Google Places and Routes are configured; routing sends an explicit traffic-reference departure time (see `docs/service-connections.md`), not necessarily the customer's move date. Request secrets securely and prefer available Replit integrations; never invent credentials.
- Historical accounts remain only in the preserved source/archives, not in the launch dataset. Fresh Replit-managed Clerk is installed without identity copying; legacy OAuth/password/cookie paths are retired. Only the designated provider-verified address in the operator runbook can claim the transactional one-time initial admin grant. No preset account/password is created.
- Startup seeding is retired and post-merge setup never migrates the source. The clean export is private/ignored; production initialization is data-only, exact-digest approved and refuses populated/unknown targets. Publish owns production schema changes and must use an empty production database, never wholesale dirty development-data copying.
- Keep the original site/domain intact. Separate owner approvals are mandatory for production initialization, publication, outbound activation and domain cutover.

## Overview

Ruku Move is a full-stack web application designed to connect customers with professional moving and storage companies. It features a multi-user system for clients, movers, and administrators, and includes "Rukuberto," an AI-powered inventory assistant for move estimations. The platform aims to streamline the moving process by offering quote requests, bid management, and comprehensive administrative tools.

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Frontend
- **Framework:** React 18 with TypeScript, Vite for build.
- **Routing:** Wouter.
- **Dashboard navigation:** Customer, partner and admin shells live outside section loading/error boundaries. Run `npm run test:navigation` for the production-compiled synthetic-provider fixture and cache-isolation checks; see `docs/dashboard-navigation-readiness.md` for measurements and real-session limitations.
- **Partner document library:** Read `docs/partner-document-library.md` before changing document visibility, versions or retention. Operations catalogue/reviews require company-management authority; private files remain company-only. Reviewed SQL guards are required beyond ORM export.
- **State Management:** TanStack Query for server state, React hooks for UI state, React Hook Form + Zod for forms.
- **UI/Styling:** Tailwind CSS v4, Shadcn/ui (New York style), Radix UI, Framer Motion. Custom brand colors: Deep Ocean, Slate Mist, Frost Blue, Horizon Teal.
- **Admin settings layout:** Use tabs when a dense settings page has distinct topics that may grow. Within a topic, use cards only for meaningful groups of related controls, and use progressive disclosure for advanced options.
- **Internationalization:** i18next (English/Spanish).
- **Timezone Handling:** Centralized timezone utilities (`shared/timezone.ts`) with `useTimezone` hook. Default timezone: `America/Mexico_City`. Dates stored in UTC, converted to local timezone for display. Uses `date-fns-tz` with dynamic offset calculation via `Intl.DateTimeFormat` (DST-aware). Schema supports per-user and per-city timezone overrides (nullable, falls back to platform default). User timezone auto-detected from browser on login (24h throttle) via `useTimezoneDetection` hook. Admins can switch between active city timezones via Settings page. Active timezone list derived from cities table (isActive=true). User fields: `timezone`, `timezoneSource` (detected|manual|admin_override), `timezoneDetectedAt`.

### Backend
- **Runtime & Framework:** Node.js with Express.js for REST API, TypeScript, ESM modules.
- **Authentication:** Replit-managed Clerk, same-origin cookie requests, trusted provider-verified email and active-session checks; local UUID/roles/company memberships remain database-backed. App preference sessions are bound to the Clerk session and cannot authenticate users. Legacy passwords/OAuth/cookies are not alternatives. Initial-admin claims are durable and never auto-regrant after revocation. Impersonation mutation is disabled for fresh launch.
- **API Design:** RESTful endpoints, Zod for schema validation, middleware for authentication.
- **Database Layer:** Drizzle ORM for type-safe operations, Neon serverless PostgreSQL driver.
- **Core Features:**
    - **Admin Database Management:** CRUD operations on platform tables via `/admin/dashboard/database` with role-based security.
    - **Email Integration:** Gmail service via Replit connector for various notifications (password reset, admin approvals), email campaigns, and event-based triggers. Supports multiple senders and bilingual templates.
    - **Admin Quote Details:** Comprehensive view of quotes including client info, inventory, pricing, partner bids, and status history at `/admin/dashboard/quotes/:quoteId`. Includes client reassignment and PDF management.
    - **Admin Access Request System:** Workflow for requesting and managing admin access via `/admin` with approval/denial emails.
    - **Truck-Based Pricing System:** Dual estimation methodology using both weight AND volume calculations. Trucks include capacityKg, capacityM3, and usableVolumeFactor (0.85 default for packing efficiency). Inventory categories include avgWeightKg and avgVolumeM3. Response includes constrainingFactor ('weight' or 'volume') for transparency. Admin interface for managing truck capacities, pricing, and regional overrides.
      - **Optimal Truck Selection Algorithm:** Priority order: (1) Fewest trucks, (2) Smallest sizes that fit, (3) Lowest cost. Algorithm generates candidate fleets using two strategies: greedy (largest trucks first + smallest remainder) and uniform (same truck type). For each fleet, validates both weight AND volume constraints are satisfied. Selects fleet with minimum truck count, then minimum total capacity, then minimum cost. Example: 50m³ load → 1× 10-ton (40.8m³) + 1× 1.5-ton (9.9m³) = 2 trucks.
      - **Truck Breakdown Display:** Response includes `truckBreakdown` array with each truck type and count. Frontend displays separate tags for each truck type (e.g., "🚛 1× 10 Toneladas" + "🚛 1× 1.5 Toneladas") for clear visibility.
    - **Partner Landing Pages:** Custom branded landing pages (e.g., `/u-storage`) that integrate with the core quote functionality while maintaining partner-specific branding.
    - **Quote PDF Generation:** Server-side PDF generation using PDFKit, storing documents in the database, and providing download/preview/email functionalities.
    - **Lead Attribution Tracking:** Marketing attribution system that captures and persists UTM parameters, partner sources, landing pages, and referrer URLs. Stored in localStorage with 30-day TTL and saved to quotes table for analytics. Supports tracking leads from digital campaigns, partner landing pages, and organic traffic.
    - **SEO & Digital Marketing:** Dynamic meta tags (OG, Twitter Cards) via SEO component, canonical URLs, hreflang alternates (es/en), noindex on dashboard routes, sitemap.xml with language alternates, structured data (Organization, WebSite, Article, FAQ schemas), robots.txt allowing AI crawlers, llms.txt/llms-full.txt for AI assistants. Admin portal at `/admin/dashboard/seo-marketing` with Configuration (meta tags, social media, AI discoverability, analytics tracking, structured data, robots.txt) and Analytics (page views, traffic sources, UTM campaigns, partner performance, AI referrals) tabs.
    - **Page View Tracking:** Client-side telemetry via `usePageTracking` hook captures page visits with UTM attribution, referrer URLs, and session IDs. Stored in `marketing_page_views` table for analytics dashboard. Collection is on by default; `WEBSITE_TELEMETRY_DISABLED=true` is the only off switch (the old `WEBSITE_TELEMETRY_APPROVAL` fingerprint is ignored). See `docs/website-analytics.md`.
    - **Partner Status Lifecycle:** Complete partner status management system mirroring the quote workflow pattern. Status states: pending → documents_review → approved → active (can bid) | suspended | inactive. Includes admin UI with status dropdown, notes, and timeline history at `/admin/dashboard/movers/:moverId`. Only partners with 'active' status can be invited to bid on quotes. Status changes are tracked in `partner_status_history` table with actor information.
    - **Partner Document Management:** Allows partners to upload required documents (Tax ID/Constancia de Situación Fiscal, Insurance/Seguro) via `/mover/documents`. Admin can review and approve/reject documents with notes at `/admin/dashboard/movers/:moverId`. Document status flow: pending → submitted → approved/rejected. Documents stored as base64 in database. Document types are admin-configurable with Spanish/English names. Verification progress shown via progress bar in partner dashboard.
    - **Blog Management System:** SEO-optimized bilingual blog with admin CRUD interface at `/admin/dashboard/blog`. Features include: status workflow (draft/published/scheduled/archived), featured posts, bilingual content (ES/EN for all fields), comprehensive SEO meta fields (meta title, description, focus keywords, canonical URL), Open Graph social tags, view count tracking, estimated read time, and activity logging. Public blog at `/blog` with individual articles at `/blog/:slug`. Initial content seeded from static data.
    - **Salesforce Lead Mirroring (U-Storage):** Leads with `partner='u-storage'` are durably captured in a `crm_outbox` table and mirrored to Salesforce as Lead records via a background worker (60s interval, exponential backoff retry, max 8 attempts). Runs in dry-run mode when credentials are absent (payloads recorded, auto-delivered once credentials arrive — no rework). Credentials: Replit Salesforce connector (preferred) or env secrets (SALESFORCE_INSTANCE_URL/CLIENT_ID/CLIENT_SECRET, OAuth2 client credentials). Service in `server/services/salesforceService.ts`. Admin visibility: "CRM Sync" card on quote details + endpoints under `/api/admin/crm/`. Docs: `docs/salesforce-ustorage-integration.md`.
    - **WhatsApp Sales & Support Inbox:** Admin shared inbox at `/admin/dashboard/whatsapp-inbox` for managing WhatsApp conversations. Features: conversation list with filters (all/mine/unassigned/open/resolved), chat-style message thread, agent assignment, conversation status management (open/pending/resolved/closed), entity linking (users/partners/quotes), unread count badge on sidebar, and manual conversation creation. Data stored in `whatsapp_conversations` and `whatsapp_messages` tables. API endpoints under `/api/admin/whatsapp/`. Polling-based refresh (15s conversations, 10s messages, 30s unread badge). Bilingual UI (EN/ES).
    - **AI Prompt Configuration:** All AI prompts stored in `aiAgentConfig` table and editable via admin panel at `/admin/dashboard/rukuberto-ai`. Includes:
      - `imageAnalysisPrompt` / `imageAnalysisPromptEs`: For vision analysis of photos/video frames
      - `documentParsePrompt` / `documentParsePromptEs`: For parsing documents and audio transcriptions
      - Placeholder system: `{{CATEGORIES}}`, `{{ROOMS}}`, `{{CATALOG}}`, `{{CONTENT}}` get replaced at runtime with actual data
      - Admin "Sembrar Configuración" button updates prompts from `DEFAULT_AI_AGENT_CONFIG` in `server/seed.ts`
      - Multimodal File Processing: Chat and vision use Claude Sonnet 5.5 through the shared AI adapter. The user has authorized the workspace-scoped `ANTHROPIC_API_KEY` in Secrets for direct Claude, billed by Anthropic; complete Replit-managed Anthropic configuration takes precedence when available. GPT-5 fallback and `gpt-4o-transcribe` audio transcription separately require managed OpenAI configuration. Video extracts frames with ffmpeg. Do not request additional provider keys or assume Claude supplies audio transcription.
      - **Bilingual Consistency Management:** All 7 prompt pairs (greeting, systemPrompt, mission, guardrails, inventoryRules, imageAnalysisPrompt, documentParsePrompt) have side-by-side EN/ES editing with consistency tracking. `promptConsistency` JSONB field tracks sync status. On field blur, prompts user to auto-translate via the configured AI provider with placeholder preservation. Amber badges appear when translations are out of sync, with click-to-fix dialog for choosing base language. Translation endpoint: `POST /api/admin/ai-agent/translate`.

### Database Schema Design
- **Key Tables:** `users`, `user_roles`, `mover_profiles`, `quotes`, `quote_invitations`, `quote_bids`, `quote_status_history`, `partner_status_history`, `inventory_items`, `inventory_categories`, `inventory_rooms`, `inventory_catalog_items`, `inventory_category_keywords`, `inventory_room_keywords`, `services`, `add_ons`, `saved_addresses`, `sessions`, `ai_agent_config`, `website_config`, `activity_logs`, `admin_access_requests`, `truck_types`, `quote_documents`, `email_config`, `email_logs`, `email_senders`, `email_campaigns`, `email_templates`, `email_triggers`, `seo_settings`, `marketing_page_views`, `document_types`, `partner_documents`, `blog_posts`, `whatsapp_config`, `conversations`, `messages`, `conversation_assignments`, `whatsapp_conversations`, `whatsapp_messages`.
- **Inventory System:** 20 inventory categories (sofas, beds, tables, chairs, storage, electronics, appliances, boxes, fragile, outdoor, exercise, kids, other, tv_grande, tv_pequeña) with weight AND volume specifications (avgWeightKg, avgVolumeM3) for dual-methodology truck estimation. Categories are seeded from `server/seed.ts` and updated on app restart.
- **Configurable Keyword Matching:** CSV/Excel parsing uses database-stored keywords (tables `inventory_category_keywords` and `inventory_room_keywords`) instead of hardcoded values. Admins can add/remove keywords via "Keywords" tab in Admin > Inventory Management. ~190 default category keywords and ~60 room keywords seeded for Spanish/English. Keywords have language and priority fields for future optimization. Parsing fetches keywords at runtime and builds matching maps dynamically.
- **Attribution Fields on Quotes:** `partner`, `utmSource`, `utmMedium`, `utmCampaign`, `utmTerm`, `utmContent`, `landingPage`, `referrerUrl` - indexed for efficient campaign analytics.
- **Relationships:** Extensive relational model supporting multi-user roles, quote lifecycle, and detailed tracking.
- **Schema Management:** Drizzle Kit for migrations.

## External Dependencies

### Claimable client intake
New quote contacts create local unclaimed client profiles, never authenticated
ownership or implicit companies. See `docs/claimable-client-profiles.md` for the
claim/reference boundary, isolated evidence and separately approved additive
schema prerequisites. Do not backfill or merge historical accounts, migrate
production, enable outbound delivery or publish as part of profile capture.

- **Database:** Neon PostgreSQL (via `@neondatabase/serverless`).
- **Authentication:** Replit OAuth/OIDC (via `openid-client`, `passport`).
- **Development Tools (Replit-specific):**
    - `@replit/vite-plugin-runtime-error-modal`
    - `@replit/vite-plugin-cartographer`
    - `@replit/vite-plugin-dev-banner`
- **Email Service:** Gmail (via Replit connector).
- **WhatsApp Integration:** Twilio remains the default provider with its existing `/api/webhooks/whatsapp/inbound` and `/api/webhooks/whatsapp/status` endpoints. Direct Meta Cloud API is selectable in Communication Settings after the separately approved additive schema rollout. Meta uses Replit Secrets, a dedicated signed webhook, and the existing WhatsApp Inbox; manual text replies default off and never fall back to Twilio. See [the owner connection checklist](docs/whatsapp-cloud.md).
- **PDF Generation:** PDFKit library.
- **Key Packages:** `drizzle-orm`, `drizzle-kit`, `zod`, `zod-validation-error`, `bcryptjs`, `nanoid`, `date-fns`, `ws`, `twilio`.