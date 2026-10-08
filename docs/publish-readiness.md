# Publishing readiness review

Review date: 2026-10-07 UTC.

## Verdict

**Latest journey verification (2026-10-08):** see
[`launch-verification-matrix.md`](launch-verification-matrix.md) for isolated
signed-in customer, mover and restricted-admin evidence, release commands and
the refreshed read-only migration report. The numbered failures below are the
historical October 7 review, not the current code gate: type/build, admin
authorization, workflow expectations and private logging have since been
repaired. Provider attachment does not authorize live delivery. Staged data
still requires review before copying, and published-environment checks remain
outstanding.

**Not ready for live customer use.** The restored development database and built
application are in good enough condition for continued staging work, but the
release blockers below need resolution before publishing the customer-facing app.
No publication, domain change, original-database restore, or production overwrite
was performed during this review.

## Database migration

**Current scoped comparison (2026-10-08):** the read-only verifier now reports
94 distinct current code tables and 95 historical table counts, 13 count
differences, and schema/unique-index differences requiring review. See
[`migration-data-evidence.md`](migration-data-evidence.md) and the mandatory
[`migration-data-readiness.md`](migration-data-readiness.md) synchronization
checklist. The database bullets below describe the older October 7 check, not
the current staged dataset. Do not use their unchanged quote count as current
copy approval.

- The authenticated backup was exported at **2026-10-06 22:47:18 UTC**.
- All **95** code-defined tables have corresponding development tables and
  columns; no missing or extra columns were found.
- All 95 tables were compared with the verified post-restore row-count baseline.
  Differences were limited to page-view telemetry, sessions, and one quote
  activity record. These differences need review before the initial production
  data copy; this working database is no longer a byte-for-byte untouched backup.
- Core restored counts remain: **28 users, 37 user-role records, 13 quotes,
  9 mover profiles, 206 inventory items, 4 CRM outbox records, and 1 Stripe
  profile**. The source baseline also contained no quote documents.
- No inventory items reference a missing quote. No public-schema constraints
  are marked unvalidated.
- There are 16 password-account records and 3 admin-account records. Password
  values were not inspected or changed, and successful sign-in with existing
  customer/admin credentials was not verified.
- No users matching the integration tests' synthetic email patterns remained
  after the test run. Customer/quote counts still matched the restored baseline.
  These checks do not prove every existing row is content-identical to its backup.
- Integration tests create and clean up temporary records in development.
  They can advance sequences and leave audit/session/telemetry changes, so an
  isolated test database is preferable for further database-writing tests.
- Payment credential **presence only** was checked: the restored Stripe profile
  contains both sandbox and live credential fields. Their values were not
  inspected and their validity was not tested. Missing Stripe environment secrets
  does not mean there are no stored live credentials.
- The original site's current data was not available for comparison. This
  initial backup must not be assumed to contain records created after export.
- Deployment metadata reported no active publication for this workspace. The
  previous production-database check reported no production database. An initial
  production data copy has therefore not been verified.

## Passing checks

1. `npm run build` passed.
2. The compiled `dist/index.cjs` started with `NODE_ENV=production` and
   `MIGRATION_MODE=true` on an isolated temporary port, then was stopped.
3. The compiled server served built frontend assets and returned 200 for `/`,
   `/QR`, website configuration, U-Storage branches, and inventory categories.
4. Anonymous user/admin API requests returned 401.
5. Stripe API requests returned 503 while migration mode was enabled.
6. Existing QR browser checks passed at 1280, 390, and 320 pixels, covering aliases,
   refresh, languages, touch targets, keyboard behavior, phone, sample WhatsApp,
   and quote links.
7. Homepage/login/protected-dashboard browser checks passed at 1280 and 390 pixels
   without uncaught browser errors or horizontal overflow. Signed-out admin and
   mover dashboards redirected to login.
8. Invalid quote and inventory schema input was rejected without a runtime
   exception.
9. Migration delivery guards were verified during setup to block email, both
   WhatsApp send paths, and CRM processing before delivery.

## Release blockers and unresolved checks

### 1. Publishing still starts the safety page

The `.replit` deployment run command remains
`node scripts/migration-gate.mjs`. Publishing with that setting will not start the
actual website. Once staging prerequisites have been resolved, configure the
production command through the supported deployment configuration mechanism to
run the built app (`npm run start`), and verify it before asking the user to
publish. Keep the existing deployment target unless a separate deployment
decision is required.

### 2. Essential services are not ready

Managed AI credentials are absent; the AI inventory assistant cannot be certified
as functional. WhatsApp, CRM, and live
payments were not reauthorized or tested.

**Subsequent connection review:** the existing Gmail authorization has now been
attached and the app's read-only connection check passed; sending remains blocked.
The Google key was subsequently added securely and live autocomplete/place-details
checks passed. The legacy distance implementation was then replaced with Routes
API; the subsequent weekday 08:00 Mexico City traffic baseline returned
5.97 km and 29 minutes with source `google_maps`. Real driving distance/time pass in development;
published-environment verification remains outstanding.
Both managed LLM providers are still unconfigured. See
`docs/service-connections.md` for the complete inventory, Google Legacy API
compatibility concern, and the 17 passing LLM unit checks.

`MIGRATION_MODE=true` is shared with production. It intentionally skips startup
seeding and CRM/collection-expiry workers, blocks Stripe API routes, and blocks
email, WhatsApp, and CRM delivery. Do not remove it merely to make the website
appear active: the restored profile includes live payment credential fields and
the outbox contains records. Reconcile settings and services with the original
site to avoid duplicate delivery or processing.

### 3. Admin authorization regression needs resolution

The full test run had **129 passing and 3 failing tests**. The failing
`excluded modules return 403 for direct URLs and API requests` test received 204
for an admin users URL where it expected 403.

The restored role definitions include `super_admin` but lack `accounting` and
`operations`. `getPlatformAdminAccess` can fall back to broad legacy admin access
when no recognized platform-role definition exists. Determine the intended
permissions and safely reconcile role definitions without resetting customer
data or running the entire startup seeder blindly. Verify the intended restricted
roles against both UI and API routes.

The test failure is demonstrated against the restored configuration; successful
signed-in UI checks with real accounts remain outstanding.

### 4. Workflow contracts/tests are inconsistent

- `dispatch lifecycle reserves, rejects overlap, releases, and confirms multiple
  vans`: expected `assignment_pending_partner`, received
  `accepted_pending_booking_payment`.
- `QuoteWizard uses endpoint selectors and never submits derived classification
  fields`: the source assertion rejects the current `storageBranchId` occurrence.

Review these against the intended product behavior. They may involve stale test
expectations, implementation issues, or both; do not weaken tests simply to make
the run green.

### 5. Production logging needs to exclude sensitive data

The password-reset email-failure path logs a full reset URL, including its token.
The API logger serializes complete JSON response bodies, which can include
personal or sensitive admin data. Remove reset-token logging and replace
unrestricted response-body logging with safe request metadata/redaction before
live use. No real password-reset request was made in this review.

### 6. Type-check gate fails

The most recent completed `npm run check` reports **82 errors**:

| Area | Errors |
| --- | ---: |
| `shared/schema.ts` | 51 |
| `server/routes.ts` | 22 |
| `client/src/pages/admin/AdminCommunications.tsx` | 3 |
| `server/seed.ts` | 3 |
| `server/services/ustorageAvailabilityService.ts` | 2 |
| `server/productionSeed.ts` | 1 |

The schema errors involve Drizzle/Zod type compatibility; the remaining errors
include outdated field references and incomplete form state. A passing build does
not establish that affected workflows work correctly. Resolve the type errors
without blanket suppressions.
A subsequent full check timed out before producing diagnostics. The media-file
review's focused tests, build and compiled startup passed; live AI checks remain
blocked by missing managed connections. See `docs/media-file-readiness.md`.

## Additional concerns

- `npm run check:brand` fails on one obsolete color in
  `client/src/components/ui/address-autocomplete.tsx`. This is not a database or
  functional release blocker.
- The build warns about large frontend chunks and CommonJS `import.meta` usage.
  The tested compiled startup nevertheless passed.
- `scripts/run-migrations.ts` still uses the Neon WebSocket driver, whereas the
  application uses `pg` for local PostgreSQL compatibility. The post-merge hook
  invokes that script. Review this before relying on future task merges; it was
  not executed as part of this audit.
- The session store has `createTableIfMissing: true`. The restored sessions table
  exists, but production schema changes should belong to Publish rather than
  startup-time table creation.
- A sample WhatsApp link remains visible on `/QR`; verify the intended support
  destination before live release.

## Safe release sequence

1. Fix the permission regression, unsafe logs, type errors, and workflow/test
   discrepancies. Verify existing customer, mover, and admin sign-in without an
   auth bypass or replacement passwords.
2. Configure managed AI, then verify the complete quote/inventory flow. Places
   and Routes have passed focused live development checks.
3. Reconcile role/service settings selectively; do not re-seed the restored
   database wholesale.
4. Confirm where the user previously published: this workspace currently reports
   no active deployment. Do not overwrite an existing production database if that
   status changes or it has received customer records.
5. Coordinate a final source write pause and fresh synchronization if the original
   site has continued receiving data. Review/remove only confirmed test records
   and decide whether to invalidate copied login sessions before the initial copy.
6. Configure production to start the built app. Keep migration mode enabled for
   protected staging until outbound-service checks are complete.
7. The user publishes using **“Set up your production database with your current
   development data.”** This is an initial copy into a separate production
   database, not continuous data mirroring.
8. After publishing, use read-only production queries to compare all required
   table counts and verify critical relationships/settings. Test the published
   app, including role-specific paths. Do not add custom production schema
   migrations or a deploy-time schema-push hook.
9. Only after explicit approval and coordinated service switchover should
   migration safeguards be disabled and the live domain transferred. Preserve
   `https://u-storage-go.com.mx/QR`, the original site, and recovery backups.
