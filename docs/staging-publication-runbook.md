# Superseded first-launch procedure

Use `fresh-launch-runbook.md` for the current setup-only/new-account launch.
Initial-copy/final-customer-sync assumptions below are historical and must not
be executed. Compiled staging evidence predates managed Clerk; it is not proof of
current provider signup/recovery. Separate approval is still required for Publish,
an empty-target setup import, outbound activation and domain cutover.

# Current protected-staging gate — 2026-10-12

No publication or data-copy approval was exercised. Official metadata reports
no deployment or production database **in this workspace**; there is no actual
published URL to register. Autoscale/build/start configuration and migration mode
remain unchanged. The safety-gate recovery command remains available.
Read [`release-blockers-2026-10-12.md`](release-blockers-2026-10-12.md) before using
the retained checklist below: it records unapplied schema requirements, current
data decisions, protected callback/OAuth access constraints, and distinct
publication, initial-copy, provider, worker and domain-cutover approvals.

## Earlier compiled-staging evidence and checklist

# Protected staging publication runbook

Prepared 2026-10-08. **No publication, domain change, source cutover, production
copy, custom migration, real message, payment or backlog delivery was performed.**
Technical readiness to start the build is not customer-launch approval.

## Current evidence and limits

- Strict type check and production build pass. Existing large-chunk and CJS
  `import.meta` warnings remain; no model or request parameters were changed.
  Keep Claude Sonnet 5.5 and its existing compatible parameters.
- `npm run test:staging` runs `dist/index.cjs` with `NODE_ENV=production` and
  `MIGRATION_MODE=true` on an ephemeral port in a new loopback PostgreSQL
  cluster. Current result: **31 checks pass**, recorded in
  `reports/staging-smoke/result.json`. A stale/missing build is not built by this
  command: run `npm run build` first.
- Built homepage, `/QR`, login and dashboard shells, JS/CSS assets, production
  frame headers, protected API 401 responses, database-backed public reads,
  service pause metadata, cross-origin write rejection, unchanged startup
  user/outbox counts and 12 blocked outbound requests pass.
- The runner strips inherited workspace credentials, connector settings and
  database URLs. Fixtures require a private manifest and matching database run
  marker. It never restores a backup or calls application seed functions. Only
  its newly created cluster is removed, including on test failure.
- Test-only OIDC discovery metadata is controlled in the child preload; socket
  connections are limited to the fixture PostgreSQL port. Evidence asserts no
  external provider/delivery attempts. This does **not** prove live OAuth,
  HTTPS session cookies, actual connector authorization or provider access.
  The preload is not used by `npm run start` or bundled into the app.
- HTML dashboard shells do not prove signed-in UI. Isolated signed-in journey
  evidence is in `launch-verification-matrix.md`; published real-account checks
  still require authorized access. No authentication bypass was added.
- `node --test scripts/staging-safety.test.mjs` checks the deployment contract
  and ensures merge/direct migrations stop before any database access in
  guarded modes. Production sessions do not create tables at startup.
- The compiled synthetic homepage was visually checked at 1280 × 720
  (`reports/staging-smoke/home.jpg`). Signed-in staging UI was not visually
  verified. Eight focused service-readiness/CRM regressions also pass using
  isolated fixtures and controlled transports, not real delivery.
- Deployment metadata reported no active deployment **for this task workspace**.
  That is not proof of the main project's deployment/database state.
- The latest staged-data report remains **blocked-structure**, with five
  structural failures and 13 count differences. See `migration-data-evidence.md`,
  `migration-data-readiness.md` and the launch matrix. Synthetic current-schema
  startup does not clear restored-schema differences or certify backup contents.

## Main-project configuration reconciliation — before any publication

The specialized publishing configuration callback was unavailable. Official
Replit documentation supports `[deployment]` in `.replit`; this task used the
schema-validated replacement mechanism, not an unvalidated file overwrite.
Reference: https://docs.replit.com/features/project-setup/configuration

After merge, an authorized operator must compare the **main project's** Publishing
settings, `.replit` and actual runtime environment. No claim is made that these
settings have already been applied there:

| Setting | Required value |
| --- | --- |
| Existing deployment target | `autoscale` (unchanged) |
| Build | `npm run build` |
| Run | `npm run start` (`NODE_ENV=production node dist/index.cjs`) |
| Migration isolation | Shared `MIGRATION_MODE=true`, effective in production |
| Preview | Existing `npm run dev`, port 5000; no extra workflow |
| Recovery command | `npm run start:safety-gate` |

Stop if the target or main-project configuration differs. Do not switch
deployment type to work around background jobs; workers remain deliberately
disabled. Do not add a deployment schema-push or custom migration hook.
Post-merge skips custom DDL while migration mode is true; the direct migration
runner also refuses migration/production execution.

Use the secure configuration interface for **presence-only** checks. This task's
production-scope configuration check reported shared migration mode true and
presence of `SESSION_SECRET`, `ANTHROPIC_API_KEY`, `GOOGLE_PLACES_API_KEY` and the
runtime-managed `DATABASE_URL`. This does not prove the main project's published
runtime has the right credentials, correct database target or working providers.
Do not display values, copy source-project managed credentials, or request a
personal OpenAI key. Preserve authentication; verify destination OAuth client
identity/issuer and callback origins after publication. Never copy the fixture
session secret or synthetic client identifier into release settings.

## Data approval and initial production copy — instructions only

1. Obtain owner approval to review current source evidence and the staged
   differences. Reconcile the reported membership uniqueness/nullability/type
   findings through approved development schema review, not wholesale reseeding.
   Preserve custom role policies; review a proposed diff before applying repairs.
2. Verify the authenticated encrypted archive and supporting files privately.
   Do not assume ignored backup files are available in every task environment.
   Counts alone cannot prove content equality or complete migrated media.
3. Review changes since the original October 6 export. Obtain a current source
   baseline, approve any actual test-data exclusions and copied-session policy.
   This work does not authorize deleting discrepancies.
4. Agree on a source write pause/fresh synchronization procedure and owners.
   The original site/domain remain authoritative. If source writes continue
   during protected staging, explicitly record that staging is not the final
   synchronized dataset; repeat final reconciliation before cutover.
5. Confirm destination production database status in the **main project**. If
   it already contains data or has accepted customer records, stop. Do not use
   an initial-copy procedure as permission to restore/overwrite it.
6. Only after separate approval to publish and copy the reviewed dataset, use
   Publish's **“Set up your production database with your current development
   data.”** This initializes a separate production database; later publications
   are not continuous data mirroring. Replit-managed production schema changes
   belong to Publish's reviewed schema diff. No custom production SQL migration,
   dump restore, `db:push`, deploy-build DDL or startup seeding is authorized.
7. Keep migration mode true and use the generated staging address rather than
   moving the original domain. Choose an appropriately restricted staging
   visibility/access policy before publication; migration mode blocks delivery,
   not all database writes or public page access. Avoid customer traffic.

Reference: https://docs.replit.com/features/data-and-storage/development-and-production

## Post-publication checks — pending, read-only first

Using approved production access, obtain the published URL from deployment
metadata, not development-domain variables. Start with production read-only
aggregate checks via the database interface. Record target identity, UTC/snapshot,
all required/historical table counts, columns/types/nullability, uniqueness,
critical relationships, safe configuration presence and copied backlog state
against the frozen reviewed baseline. No credentials or row-level personal data
belong in reports. Stop on missing tables, unexplained differences or orphans.

Verify `/`, `/QR` and aliases, static assets, file availability, protected
customer/mover/restricted-admin paths, real existing-account sign-in, OAuth
redirects, HTTPS cookies, CSRF, partner embed framing and production upload/proxy
limits. Obtain separate approval for any login/session/telemetry or synthetic
quote writes: browser sign-in and page visits are not strictly read-only.
Never re-label the development verification CLI as a production query.

Confirm migration mode is effective and email, WhatsApp, CRM, payments and
workers are paused. Do not send test messages, trigger charges or process copied
outbox rows just to demonstrate readiness. Google Places/Routes and direct
Anthropic have development evidence, not published-environment approval.
Metered provider checks need approval and synthetic content. Managed OpenAI /
audio are not enabled by the direct Anthropic key. Owner/provider checks in
`service-activation-checklist.md` and `service-connections.md` remain pending.

## Separate final-cutover approvals

Require named owner approvals for current source-data completeness, final
synchronization, existing-user/role access, production journeys, media,
provider costs/configuration, payment ownership, WhatsApp sender/templates,
Gmail sending, CRM deduplication and each ambiguous/restored backlog item.
Coordinate who stops the original workers and who starts destination workers,
including collection expiry; avoid two sites processing the same intent.

Only a separately authorized cutover may disable migration mode or change
domains. Preserve `https://u-storage-go.com.mx/QR`, the original site, credentials
ownership and verified recovery backups. Technical checks do not authorize
charges, delivery, live waivers, backlog release or domain transfer.

## Recovery and rollback — do not execute preemptively

- Before a publication, use the supported Publishing settings or validated
  `.replit` configuration mechanism to change only the run command to
  `["npm","run","start:safety-gate"]` (equivalent to
  `["node","scripts/migration-gate.mjs"]`); keep the target and migration mode.
  The gate starts without application/database imports. Check its setup page.
- Configuration changes affect the **next** publication; they do not stop an
  already published app. If staging is already running, restrict/halt its traffic
  and obtain approval for the recovery publication or compatible application
  rollback. Do not assume saving the gate command has stopped workers.
- Keep the original site/domain authoritative. Preserve failed-copy evidence.
  Never restore over production, drop columns, replay backlog or re-seed as a
  rollback shortcut.
- If destination writes have occurred, freeze and preserve them. Require an
  approved reverse-reconciliation plan before returning traffic to the source,
  plus schema-compatibility review for a prior application build.
- Record incident cause, recovered counts, possible lost/duplicate intents and
  owner sign-off. Restore operations need a verified backup, confirmed target
  and separate explicit approval.
