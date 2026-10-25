# Threat Model — Ruku Move

## Project Overview

Ruku Move is a full-stack moving-services marketplace. Node.js/Express (TypeScript, ESM) REST backend, React 18 + Vite frontend, Drizzle ORM over PostgreSQL (Neon serverless / `pg`). It connects customers, movers (partners/companies), and administrators; supports quote requests, partner bidding, AI inventory assistant ("Rukuberto"), PDF quotes, blog/SEO, WhatsApp inbox, and Salesforce lead mirroring. Deployed on Replit as a public autoscale deployment.

The project is in a controlled "fresh launch" state: `MIGRATION_MODE=true` in production skips seeding and CRM/expiry workers, **blocks Stripe API routes**, and disables outbound email/WhatsApp/CRM delivery. This materially reduces the live attack surface and must be considered when judging reachability.

## Assets

- **User accounts, sessions, roles** — Clerk-backed identity, local UUID/roles/company memberships. Compromise enables impersonation and privilege escalation.
- **Quotes, bids, inventory, PDFs** — customer PII (name, email, phone, addresses), pricing, partner bids. Cross-tenant exposure is the primary business risk.
- **Partner/company data & documents** — tax IDs, insurance docs (stored base64 in DB), memberships.
- **Admin/platform capabilities** — DB browser CRUD, role/permission management, deletions, invitations, AI/SEO/email config.
- **Application secrets** — Clerk keys, Anthropic/OpenAI keys, Twilio, Salesforce, Google Places/Routes, DATABASE_URL, SESSION_SECRET.

## Trust Boundaries

- **Browser → API** — all `/api/*` traffic. `server/clerkAuth.ts` validates the Clerk session (revocation + email-verified) and provisions `req.clerkLocalUserId` before handlers run. Legacy email/password/OAuth endpoints return HTTP 410.
- **API → PostgreSQL** — Drizzle ORM + parameterized `pg` queries. A dedicated writer pool is used for privileged deletion.
- **API → external services** — Clerk, Anthropic/OpenAI, Twilio, Salesforce, Gmail, Google APIs. Most outbound targets are fixed or env-configured, not request-controlled.
- **Public vs authenticated vs admin** — public: landing pages, blog (published only), quote intake, webhooks. Authenticated: client/partner workspaces. Admin/platform: gated by `requireAdmin` + `requireAdminPermission`/`requirePlatformPermission`.
- **User vs partner vs admin** — company membership scoping (`server/companyAuthorization.ts`) enforces tenant isolation; platform roles gate admin modules.

## Scan Anchors

- **Entry points:** `server/routes.ts` (~13k lines, main API), modular routers: `adminDeletion/`, `opportunityTimelineRouter.ts`, `staffAccess.ts`, `platformInvitations.ts`, `operationsPartnersRouter.ts`, `companyRouter.ts`, `partnerTeamRouter.ts`, `partnerDocumentRouter.ts`, `sourcingRouter.ts`, `serviceOperationsRouter.ts`, `quoteSubmission.ts`. Webhooks: `/api/webhooks/whatsapp/*`, Toku refunds.
- **AuthZ core:** `server/authMiddleware.ts`, `server/clerkAuth.ts`, `server/adminAccess.ts`, `server/companyAuthorization.ts`. Platform permissions in `@shared/platformAdmin`.
- **Highest-risk areas:** admin DB browser CRUD, deletion service, platform invitations/role mgmt, partner document download, quote/bid IDOR surfaces, service webhooks, AI/media file processing.
- **Dev-only / ignore unless proven reachable:** `*.test.ts`, `scripts/migration-verifier.mjs`, `server/privateLogging.test.ts`, `.migration-private/`.

## Threat Categories

### Spoofing / Improper Authentication
Clerk owns authentication; the `/api` middleware rejects revoked sessions and unverified emails and binds app-preference sessions to the Clerk session. Webhooks (WhatsApp/Toku) verify provider signatures. Guarantee: every protected endpoint must resolve a trusted `clerkLocalUserId`; no legacy cookie/password path may authenticate.

### Tampering / Mass Assignment
Profile and membership writes whitelist privilege fields; quote/bid mutations are ownership/membership scoped. Guarantee: identity, role, ownership, status, and verification fields must never be accepted directly from request bodies.

### Information Disclosure / Broken Object-Level Authorization
Primary risk class. Quote, bid, document, and partner reads must be scoped to the caller's ownership, invitation/bid linkage, or company membership. Current review found read/write paths enforce these relationships; list/export endpoints must not over-return across tenants. Private partner documents are company-scoped with personnel docs further restricted.

### Elevation of Privilege / Broken Function-Level Authorization
Admin/platform mutations require `requireAdmin` plus the mapped module permission; platform-role changes and deletions require effective super-admin. DB-browser role mutations restrict admin/platform-role assignment. Guarantee: no admin/platform action reachable without the correct server-side permission.

### Injection / SSRF
Queries are parameterized/ORM-based; `adminDeletion` sanitizes identifiers via `ident()` (SAST concat flag is a confirmed false positive). ffmpeg is spawned without a shell on generated temp paths; upload filenames are not used in command/path construction. Outbound URLs are fixed/env-configured. Guarantee: keep all queries parameterized and all outbound targets allowlisted.

### Denial of Service
Deletion uses statement/lock timeouts; uploads are size-bounded. Public quote/webhook endpoints should retain rate limiting.
