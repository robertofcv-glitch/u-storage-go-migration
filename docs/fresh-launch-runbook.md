# Fresh-launch operator runbook

## Scope and approval ledger

Preparation is not initialization of production. This workspace now has a
published app and an existing production database, but neither its managed
development nor production database is the clean launch target. Both contain
historical users and quotes and lack the fresh-launch identity/marker tables.
The original site and its data must remain intact.

| Action | Authority now |
|---|---|
| Read-only source inventory, private clean export, isolated rehearsal | Assigned preparation scope |
| Production data-only import to a named empty target/exact digest | **Separate owner approval required** |
| Publish/re-publish and managed production schema application | **Separate owner approval required** |
| Enable outbound providers and workers | **Separate owner approval required** |
| Domain/customer cutover | **Separate owner approval required** |

Record approvals with operator, time, target and dataset digest; do not include
credentials. An asset/export approval.json is NOT approval for any production action.

## Preparation and rehearsal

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

## Separate clean workspace selected for launch

The owner selected a separate clean workspace, not replacement of this
project's existing production data. The published app's Clerk login currently
fails at the account bridge because fresh-launch mode is off and the managed
production database has no fresh-launch tables. The managed development
database also lacks these tables, so its current Publish schema diff is empty:
republishing this project or enabling fresh-launch mode here will **not** fix
login and must not be used as a shortcut.

1. Create a separate project from the committed application code (Replit
   Remix); do not copy development or production database data. Verify that the
   new project has its own **empty** managed database before any schema changes.
   Git-ignored private archives and setup assets are not part of a code-only
   remix; do not transfer the historical source backup to the launch project.
2. Configure the new project's managed Clerk integration and required secrets
   through Replit's secure flows. Never copy Clerk keys or accounts from this
   project. Keep outbound services off and `MIGRATION_MODE=true`.
3. Apply the reviewed Drizzle schema only to that confirmed-empty new
   development database. Transfer only the approved setup-only bundle and
   referenced public assets through a private, reviewed transfer; run the
   data-only initializer there after explicit target/digest approval. Rehearse
   sign-in and the operator bootstrap against the new Clerk development tenant.
4. Publish the separate project with an empty production database (no
   development-data copy). Review the schema diff; after schema application
   obtain separate approval for data-only initialization of its named empty
   production target, including exact manifest and dataset digests. Only once
   the setup marker is verified should `FRESH_LAUNCH_MODE=true` be enabled in
   that project's production environment and the project republished.
5. Verify production sign-in and role access before any domain/cutover decision.
   The old published app, source database and original site stay unchanged.

## Before first Publish — approval required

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
   Without it, the app fails closed. Nonlaunch DB application connections are
   read-only even if someone accidentally disables migration mode.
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
