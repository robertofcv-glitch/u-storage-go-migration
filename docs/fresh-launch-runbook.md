# Fresh-launch operator runbook

## Scope and approval ledger

Preparation is not initialization of production. This workspace has a
published app and populated managed development/production databases. The owner
now requires Clerk account access on this existing platform, not a separate
workspace. Authentication repair must preserve historical records and must not
be confused with an optional future setup-only clean launch.

| Action | Authority now |
|---|---|
| Read-only source inventory, private clean export, isolated rehearsal | Assigned preparation scope |
| Production data-only import to a named empty target/exact digest | **Separate owner approval required** |
| Publish/re-publish and managed production schema application | **Separate owner approval required** |
| Enable outbound providers and workers | **Separate owner approval required** |
| Domain/customer cutover | **Separate owner approval required** |

Record approvals with operator, time, target and dataset digest; do not include
credentials. An asset/export approval.json is NOT approval for any production action.

## Optional clean-launch preparation and rehearsal

1. Preserve the restored source DB and authenticated archives. Never rerun source
   restore, backfills, destructive cleanup, wholesale copy or legacy seeding.
2. Run the four `launch:*` preparation commands in `START_HERE.md`. Review the
   protected manifest/asset-review/approval files. Unknown tables, nonnullable
   historical owners, unresolved assets and changed digests block export.
3. Read the rehearsal result: authenticated backup restore/count comparison,
   retained per-table count/fingerprint equality, FK-safe insertion and empty
   excluded tables. No provider calls or source writes are performed.
4. `npm run dev:launch` initializes a separate loopback preview once, with
   migration mode forced on. Repeated starts reuse it and cannot convenience-seed
   accounts, reset commercial counters or replace customized catalog/roles.
   Never use its synthetic/test accounts as production Clerk accounts.
   Every newly reviewed dataset gets its own disposable snapshot database;
   previous snapshots are preserved. Missing rehearsal evidence or an
   initialization-marker mismatch stops startup without using the source.

## Approved in-place Clerk authentication repair

The owner superseded the separate-workspace prerequisite and approved two
additive development tables plus a restricted binding for the existing
designated operator. No historical-data import, reset or outbound activation
is authorized by this repair.

1. Add only `auth_identities` and `initial_admin_claims` to the approved managed
   development database, matching the declarative schema. Review Publish's
   actual diff: the expected changes are these tables and their user references,
   with no deletes, truncation, historical-row copying or column replacements.
2. Stage production-only `CLERK_ACCOUNT_MODE=existing-platform`. Keep
   `MIGRATION_MODE=true` and leave fresh-launch mode disabled. Existing-platform
   readiness checks required account/session/company columns and identity
   uniqueness read-only; it does not manufacture a setup-import marker.
3. The explicitly approved operator binding is
   `CLERK_INITIAL_ADMIN_BIND_USER_ID=b1cd044f-5413-4fcf-896f-5f3fbc189977`.
   It applies only to the designated provider-verified primary address and
   validates the exact active local user and absence of a competing subject
   mapping before binding. Never change the binding as a convenience recovery
   step or point a different provider account at that user.
4. The general application database connection saves normally on the existing
   platform (owner decision: the original site is retired). Roles, permissions,
   ownership checks, audit history and offer/payment guards control changes.
   The Clerk provisioning path and the other narrow writers remain in place.
   `MIGRATION_MODE` only pauses outgoing services. Existing provider keys and
   public/site/domain configuration are unchanged. After republishing, use the
   browser checklist in `START_HERE.md` → "Live platform saving".
5. The owner clicks Publish to apply the managed production schema and new
   code/settings. **Do not select development-data overwrite.** Do not run DDL
   in production, change the build to migrate, or add startup table creation.
6. Verify actual production sign-in, local-account HTTP 200 and protected
   operator/client dashboard access. Then verify session revocation, explicit
   retry and persistence across an approved republish. Publication and live
   acceptance must be recorded separately from isolated test success.

Ordinary same-email historical collisions return HTTP 409 with
`ACCOUNT_LINK_REVIEW_REQUIRED`; they never inherit historical roles by email.
A missing reviewed schema returns HTTP 503 `ACCOUNT_SCHEMA_NOT_READY`, while
safe diagnostics record authored failure stages without provider payloads.
An already claimed/revoked bootstrap is not reset or re-granted. Existing
partner profiles remain unchanged; newly created profiles remain pending.

## Optional future clean launch

The remaining clean-dataset instructions are for a separately approved fresh
launch, not a prerequisite for this existing-platform authentication repair.
Do not use the clean initializer against the populated database. Any future
clean launch must refresh its manifest/rehearsal against the changed schema and
receive new destination/data approval before import.

## Before a separately approved clean-launch Publish

1. Refresh official deployment/database status. Select **start with an empty
   production database** in Publish. Do not select development-data seeding:
   development contains preserved historical source rows. Stop if the interface
   cannot distinguish empty schema initialization from development row copying.
2. Review managed schema changes against `shared/schema.ts`, `shared/freshLaunch.ts`
   and `shared/releaseOperations.ts`. Check auth identity/one-time claim/setup
   marker tables, delivery/approval/receipt/worker tables and unique constraints.
   Check sessions and the declarative quote-number sequence. The local preview initializes
   the sequence at 1; its production schema change requires explicit approval,
   not a deploy/startup DDL script. **Publish owns production schema changes.**
3. Source schema was intentionally not migrated. If Publish needs development
   schema materialization, stop and arrange an independently approved separate
   managed clean launch development DB/schema. Do not push DDL to the restored
   source just to satisfy publishing and do not silently replace its connection.
4. Keep `MIGRATION_MODE=true`; `FRESH_LAUNCH_MODE` is enabled only on the approved
   clean launch target. App auth startup requires an imported setup marker.
   Without it, the app fails closed.
5. Secret reconciliation is secure and independent of data export. Replit manages
   development/production Clerk keys/proxy automatically. Do not manually replace
   native keys, copy identities or enable unapproved social providers/MFA/domains.
   Preserve the selected AI model/prompts/billing source and credential scope.
   Resolve email/Stripe/WhatsApp/CRM credentials only through secure setup, never
   by opening source credential values or putting them into JSON/reports.

## Approved data-only initialization

The operator must supply a securely selected, named **empty** production target.
Do not make `DATABASE_URL` default to the restored workspace target.

`initializeSetup(client,bundle,manifest,approval)` in
`scripts/initialize-fresh-launch.mjs` performs **data only**, with an exact digest
and `initializationApproved:true` supplied by the approved operator procedure.
Approval must bind both `manifestDigest` and `datasetDigest` (the complete setup
content/fingerprint digest); table counts alone are not content approval.
It checks every target table, rejects unknown or populated targets, validates
dataset fingerprints, loads retained tables in FK order in one transaction,
verifies target fingerprints and writes its new `setup-imported` marker.
It contains no production discovery, destructive reset, schema migration or
automatic production execution. Failure rolls back all imported rows.

The quote sequence must already be schema-ready. Do not overwrite target schema
history with the archived source migration history. Never use `pg_restore` or
development-data copying for clean launch initialization.

Immediately after approved initialization, before signup, perform a read-only
audit of retained fingerprints, all excluded tables empty (except the new setup
marker), no credential payloads, asset accessibility and paused service readiness.
Check this against private rehearsal evidence and keep the original site intact.

## Verified initial admin and recovery

New identities, including staff and partners, first complete managed signup.
Admin operations edit verified profiles/roles rather than creating preset
credential accounts. Assisted guest quotes retain contacts without manufacturing
a local identity; staff can assign a verified owner later.

The sole designated bootstrap address is **moof@u-storagelogistics.com**.
It must sign up in the correct Clerk environment and verify the primary email.
No account or preset password exists beforehand.

The server fetches trusted provider session/user/verified primary email and binds
the immutable provider subject to a fresh local UUID. Browser email/role/verification
fields and old passwords/cookies cannot grant roles. Current and initial verified
emails must match the designated address. A locked transaction establishes the
existing wildcard super-admin policy, permissions and durable one-time claim.
The same transaction grants partner/mover and admin roles and creates a new
pending partner company with owner membership, so both workspaces are available.
Partner business approval and operational onboarding are not bypassed.
Concurrent requests/retries are idempotent. Inactive users cannot sign in.
An explicit later revocation does not re-elevate on login.

- Forgotten password: use Clerk's hosted recovery; never issue a local reset token.
- Failed bootstrap policy: review preserved super-admin definition, do not broaden
  customized roles automatically or create a convenience account.
- Lost provider account or intentional revocation: retain the claim. Recover
  provider ownership through supported Clerk/Replit administration, then obtain a
  separate audited authorization for any local grant repair. Do not delete the
  claim or reset the bootstrap flag to make an arbitrary visitor super admin.
- Impersonation mutation is disabled for fresh launch, including old cookies.
  Support impersonation needs a separately reviewed provider-bound audit design.

## Actual published-environment acceptance

Before customer/outbound activation, verify real English/Spanish signup, actual
email verification, recovery, sign-out, session revocation and ordinary-user
isolation; verify the designated verified admin and two data-backed protected
pages. Controlled-provider tests do not prove email delivery or real Clerk
verification. Check a catalog-based quote, anonymous draft/signup continuation,
partner onboarding, CSV/image/video inventory paths and embedding/top-level fallback.
Check canonical SEO/blog/QR references and local/remote assets in the real domain.

Then request outbound activation approval separately; no old queues exist to
replay. Test each provider without charges/messages unless separately approved.
Finally request domain/customer cutover approval and validate routing. Do not
remove the original deployment or provider records during this process.

## Rollback

Before import failure, transaction rollback leaves the target unchanged.
After an approved successful import but before signup, pause the new app and use
an approved target-only backup/restore procedure; never run a destructive
cleanup against an ambiguous/default connection.
After signup, preserve the fresh identities and local one-time claim in recovery
backups. Do not reset claims or treat recovery as a first-user bootstrap.
If publication/cutover fails, restore approved new-deployment code/config or DNS
to the original still-running site, keep outbound services paused, and audit
the target read-only. Source DB, original archives and live providers stay intact.
