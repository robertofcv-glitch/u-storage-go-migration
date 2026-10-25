# Native city service areas

See [city-service-areas.md](city-service-areas.md) for the additive schema review,
browser Maps restrictions, draft/published workflow, and separately approved
coverage activation. Coverage and the future intercity switch are off by default.
Polygons add a geographic requirement; they do not replace branch proximity,
official/active catalog, direction, stock, reservation or commercial safeguards.

# Restricted U-Storage launch runbook

This runbook is for the restricted U-Storage release of the quote flow. It is
an operational checklist, not permission to deploy or change production data.
Record the release commit, operator, UTC timestamps, catalog version, and
evidence links in the launch ticket. Stop on any failed **must** check.

For the migrated site's **first production copy**, complete
[`migration-data-readiness.md`](migration-data-readiness.md) first. Its fresh
source export, approved write pause, reviewed staging reconciliation, session
decision and recovery requirements take precedence over any import, migration,
catalog reconciliation or smoke-test writes below. The recorded development
comparison is in [`migration-data-evidence.md`](migration-data-evidence.md);
it does not authorize copying the current working data or processing CRM backlog.

## Release invariants

* Only the versioned workbook loaded by
  `server/data/officialBranchCatalog.ts` is an official source. Its
  `OFFICIAL_BRANCH_CATALOG_VERSION`, source path, and SHA-256 must be recorded.
* A branch is customer-eligible only when `catalogStatus=official`,
  `isActive=true`, and its verified address, Google Place ID, latitude, and
  longitude are present.
* The active subset is an explicit business approval. Import/reconciliation
  does not activate new records and deactivates records missing from the
  official catalog.
* Restricted mode means `branchMovesEnabled=true` and only the approved
  directions (`intoStorageEnabled` and/or `outOfStorageEnabled`) are enabled.
  Keep `generalMovesEnabled=false` unless the launch ticket explicitly
  approves general point-to-point service.
* Quote records persist an eligibility snapshot; CRM and dispatch consumers
  must use that snapshot rather than resolving the live catalog later.

## 1. Preflight and development/production parity (must)

1. Freeze the release commit and verify the same commit, environment variable
   names, migration set, and catalog workbook are used in development and the
   proposed production build. Do not copy production data into development.
2. In each environment, record:

   ```sh
   git rev-parse HEAD
   sha256sum attached_assets/*.xlsx
   npm run check
   ```

   Compare the output with the release ticket. The workbook checksum must equal
   `OFFICIAL_BRANCH_SOURCE_SHA256`; a mismatch is a hard stop.
3. Run the catalog loader/reconciliation in development and inspect its result:
   total, created, updated, deactivated, and `sourceVersion`. Reconciliation
   must be idempotent on a second run (all change counts zero). Production
   reconciliation is a release operation and requires the approved change
   window; it is not a casual refresh.
4. Compare development and production **read-only** responses:
   `GET /api/ustorage/service-policy` and
   authenticated `GET /api/admin/ustorage/branches`. Confirm the policy,
   catalog version, official count, and active IDs match the approved launch
   sheet. The public `GET /api/ustorage/branches` must equal the approved
   active subset (it intentionally excludes inactive/incomplete records).
5. Check that no branch is active unless it is official and complete:

   ```sql
   SELECT id, name, catalog_status, is_active, source_version,
          address, google_place_id, lat, lng
   FROM ustorage_branches
   WHERE is_active = true
     AND (catalog_status <> 'official' OR address IS NULL
          OR google_place_id IS NULL OR lat IS NULL OR lng IS NULL);
   ```

   Expected result: zero rows. Run this query read-only in both environments.

## 2. Versioned import and active subset review (must)

1. Attach the source workbook, checksum, catalog version, and generated
   branch list to the ticket. Confirm expected row count and uniqueness of
   `externalId` and `googlePlaceId`; the loader rejects incomplete geographic
   records and duplicate Place IDs.
2. Review every proposed active branch with U-Storage operations: brand/name,
   canonical address, Place ID, coordinates, source URL, and direction
   coverage. Explicitly approve the active IDs; “all imported branches” is not
   approval.
3. For a new catalog version, first import/reconcile, then review and activate
   only the approved subset through the admin U-Storage screen. Never edit the
   workbook or production rows to repair a mismatch during launch.
4. Confirm the previous version and active-ID list are preserved in the ticket
   so rollback can restore the known-good subset.

## 3. Schema and migration verification (must)

1. Inspect migration history and the release diff. The restricted storage
   schema is provided by `migrations/0004_official_storage_catalog.sql` and
   `migrations/0005_quote_service_eligibility.sql`; run the repository's
   migration procedure only under the approved change window:

   ```sh
   npm run db:migrate
   npm run check
   ```

2. Verify, read-only, that storage settings, branch catalog fields, quote
   eligibility fields/snapshot, and CRM outbox columns exist. Confirm migration
   bookkeeping contains each migration exactly once. Do not use `db:push` for
   this launch.
3. Verify application startup can load the workbook and reconcile without
   checksum, Excel, or database errors. A failed catalog load is an outage
   condition, not a reason to bypass verification.

## 4. Smoke checks (development, then production)

Use a disposable test contact and clearly mark/delete test records according to
the approved data-retention procedure. Never use a real customer or alter
production data for a smoke test.

### Customer journey (must)

* Load `/embed/u-storage?partner=u-storage`; confirm ready/resize messages,
  U-Storage branding, and no console/network errors.
* Load the policy and branch list. Select one approved branch as origin and
  destination in both supported directions. Confirm the canonical branch name,
  brand, verified address, and locked selection are shown.
* Test an inactive/unapproved branch ID and an address outside coverage.
  Confirm a clear unavailable/coverage response **before** contact collection.
* Submit a restricted quote with `partner=u-storage`; confirm the eligibility
  snapshot contains direction, branch identity, canonical address, Place ID,
  and catalog version. Confirm no client-supplied derived eligibility fields
  are accepted.
* Exercise the unavailable dependency path (without changing production
  settings): geocoding/catalog failure must produce the documented retryable
  response or the documented non-blocking address-validation behavior; it must
  never silently select an unapproved branch.

### Admin, CRM, email, PDF, and export (must)

* Admin can view the branch list, policy, active subset, and catalog sync
  result; non-admin access is denied.
* Verify the Salesforce outbox entry is created without blocking quote
  creation. Check `/api/admin/crm/status`, the quote CRM card, and (in a
  configured test environment) delivery/retry behavior. Confirm the payload
  uses the persisted `moveContext`.
* Verify quote confirmation email and PDF generation, download/preview, and
  PDF email send. Confirm failures are visible and retryable.
* Download `/api/admin/quotes/export.csv` and verify service mode, storage
  connection, direction, branch identity, canonical address, and Place ID
  columns. Confirm general moves have blank branch fields.

## 5. Observability and alerting

The server emits JSON events for the two launch-critical gaps:

* `ustorage.catalog_sync`: `catalogVersion`, total, created, updated, and
  deactivated counts.
* `ustorage.eligibility_failure`: error code/status, catalog version, route,
  method, retryable flag, and safe branch/request details (no addresses or
  contact data).

Create dashboards/alerts from the deployed log sink (or record the equivalent
queries if no sink exists):

* alert immediately on any catalog checksum/load/sync error;
* page on `ELIGIBILITY_UNAVAILABLE` or HTTP 503, and alert on a sustained
  increase in `BRANCH_UNAVAILABLE`, `BRANCH_DATA_INCOMPLETE`, or 5xx;
* alert when active branch count changes unexpectedly, when deactivations are
  non-zero outside a planned import, or when catalog versions differ across
  instances;
* watch quote creation success rate/latency, branch-list and policy 5xx,
  geocoding failures/latency, CRM outbox pending/failed/oldest age, email
  failures, PDF generation failures, and export failures;
* retain a release baseline for restricted quote conversion and endpoint
  latency, with customer-impacting alerts tied to a named on-call owner.

If the logging platform cannot query JSON fields, search exact event names and
record the counts, time range, version, and instance in the launch ticket.

## 6. Outage behavior and operator response

* **Catalog checksum/import failure:** do not activate anything. Keep the last
  known-good active subset and investigate the artifact/checksum.
* **No eligible branches:** customer branch selection must explain temporary
  unavailability; do not enable general moves as an emergency workaround.
* **Geocoding/provider outage:** treat validation as unavailable according to
  the endpoint contract; never fabricate coordinates or bypass official branch
  validation.
* **CRM/Salesforce outage:** quote capture remains available through the durable
  outbox. Monitor pending age and retry; do not manually duplicate leads.
* **Email/PDF outage:** retain the quote, expose a retryable admin error, and
  use the stored quote/PDF workflow; do not ask customers to resubmit.
* **Database/app outage:** show the standard error page, preserve the last
  known-good release, and start rollback if recovery is not within the
  incident objective.

## 7. Rehearsable rollback

Perform this rehearsal in development/staging before launch and attach its
timed evidence.

1. Declare rollback, stop the rollout, and capture logs/metrics and the active
   catalog version. Do not delete quotes, branches, or CRM outbox rows.
2. Revert application traffic to the last known-good commit/image. Verify
   its migration compatibility before starting it; never roll back schema by
   dropping columns.
3. Restore the previously approved active-ID list using the admin workflow
   (or the reviewed, auditable database change procedure). Keep the catalog
   version and source snapshot consistent; do not reactivate missing branches.
4. If the release introduced a migration, use a reviewed forward-compatible
   remediation migration. Snapshot/backup first and obtain database-owner
   approval. Do not run ad-hoc destructive SQL.
5. Smoke the policy, public branches, customer restricted quote, admin,
   outbox status, email/PDF, and export checks again. Confirm no new
   eligibility 5xx and that pending CRM entries remain intact.
6. Announce recovery, continue monitoring for one full observation window, and
   document the cause, evidence, restored version/subset, and follow-up owner.

## Evidence and sign-off

The launch ticket must contain: commit and artifact checksums; migration/check
output; development/production parity results; approved active-ID list;
catalog sync output; smoke-test quote IDs (non-production where possible);
CRM/email/PDF/export evidence; dashboard/alert links; outage and rollback
rehearsal timestamps; and explicit sign-off from engineering, U-Storage
operations, and the on-call owner.