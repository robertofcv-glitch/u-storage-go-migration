# Mover vehicle creation — recovery evidence, 2026-10-29

## Status

**Source repairs, isolated verification and explicitly approved managed
development vehicle-schema preparation completed. Published repair, real
document preparation and real-session writes remain separately gated.
No production/preview schema changes, general write enablement, profile
completion, company approval, grants, outbound activation or publication
were performed.**

## Independently identified targets

| Target | Current evidence | Meaning |
| --- | --- | --- |
| Published | Deployment metadata reports a public successful autoscale build at `https://u-storage-go.com.mx` (also `https://u-storage-go-V2.replit.app`). Supplied failure at 00:44:17 UTC identifies the four absent vehicle columns; retrieved logs also show the same four missing identifiers at 00:47:15 and 00:47:17 on the admin Operations resource route. Fresh read-only inventory in `fleet-restore-production-catalog.json` confirms all four fields remain absent. | Actual published incompatibility; neither merge nor development preparation repairs it. The initial production catalog request required authenticated access; a retry after the user's approval response succeeded read-only. No production mutations. |
| Managed workspace development | Pre-preparation catalog in `fleet-restore-development-catalog.json`; committed bounded preparation and post-check evidence in `fleet-restore-development-preparation.json`. | The user explicitly approved development vehicle preparation. All four fields, the vehicle-history table, PK/FK and index are now installed. Vehicle count remains zero; history is empty; all inventoried definitions outside these additions are unchanged. The authored full vehicle projection parses/reads successfully. Document prerequisites and unrelated personnel/calendar gaps remain missing. General writes remain protected. |
| Current running preview | Verified loopback launch-preview database on port 55439 using the existing setup marker against the selected dataset; read-only queries only. All four vehicle fields and `vehicle_schedule_events` are absent. Document event tables are present. Aggregate company check: one company, zero confirmed-complete, one stale-valid, zero approved/active. | A third target, not managed development or production. An explicit authorized profile save can reconcile completion, but cannot approve this pending company, install fleet schema or enable general writes. No company identifiers/contact details were collected in this report. |
| Disposable isolated tests | Synthetic-only databases using exact authored vehicle migration and separately prepared document guards. API persistence, authorization, reload and byte retrieval passed. Browser fixtures render the actual components with synthetic responses. | Proof of application behavior and rehearsal, not proof of actual target installation or signed-in published behavior. |

The running preview starts cleanly. The unauthenticated screenshot of
`/mover/dashboard/fleet` renders the public landing page, not the protected
fleet UI. It is not signed-in UI evidence.

Deployment history reports latest successful build
`f6d3191f-0d11-4e6b-afa5-c6968568a991`, created 2026-10-28 23:26:10 UTC
and updated 23:29:14 UTC, before the reported fleet failures. No new release
was initiated here.

## Bounded preparation requiring approval

### Approved and executed: workspace development vehicles only

The user selected **“Approve bounded development preparation”** for the four
vehicle fields plus the exact existing vehicle-history table/index definitions.
Approval explicitly excluded current preview, production, document preparation
and general write enablement.

An immediate read-only preflight confirmed all four fields and the history
table were absent, the twelve baseline vehicle columns and validated resource
FK/PK definitions matched, and there were zero vehicle records. The transaction
set short lock/statement timeouts, locked/rechecked `partner_vehicles`, reused
the exact `0058` statements, compared retained vehicle row fingerprints and
counts, rejected inferred availability/identity/history, then committed.

The independent post-check verified the new definitions and that all other
inventoried columns, tables, constraints, indexes, triggers and functions were
unchanged. No vehicle, document, membership, booking or availability record was
created or edited. The retained-vehicle fingerprint and zero vehicle/history
counts are recorded in `fleet-restore-development-preparation.json`.

The remaining contract below still applies to any additional target or scope.

1. **Identify the exact approved non-production target first.** Workspace
   development and the current loopback preview must not substitute for each
   other. Recheck column definitions and retained relationships immediately
   before any approved maintenance transaction.
2. For vehicle creation/edit/reload only, reuse
   `migrations/0058_vehicle_availability.sql`: nullable text `make`/`model`,
   nullable JSONB `availability_pattern`, integer `availability_revision`
   NOT NULL DEFAULT 0, and the authored vehicle-history table with PK, vehicle
   FK and `(vehicle_id, revision)` index. Do not infer availability or identity.
   Editing uses this history table even when no availability is configured.
   Truck types, company/resource keys and reservation dependencies must retain
   their verified definitions. Stop for any unexpected existing definition.
3. The broader personnel/calendar subset already reviewed in
   `fleet-database-compatibility.md` is **not necessary to install merely for
   vehicle registration**. Do not use this narrower recovery to enable team,
   personnel, staffing, bidding or dispatch operations.
4. **Document preparation is a separate approval.** Managed development lacks
   the library target/version columns, catalogue fields, event tables, target
   uniqueness and retention/ownership/append-only guards. Reuse exact definitions
   from `0027_partner_document_library.sql` and the document-specific expansion
   in `0060_operational_personnel.sql`; do not replay those files wholesale.
   `0027` contains historical current-version selection, and `0060` also
   changes personnel objects. Any historical selection/backfill requires a
   separately reviewed decision, not automatic installation. Inspect retained
   duplicates/orphans and exact existing guards/indexes before proposing the
   bounded transaction.
5. **Writes remain separately protected.** The general connection remains
   read-only outside approved fresh-launch behavior. An approved schema addition
   is not authorization to globally enable writes or to reuse the account/quote
   writers for fleet/documents. A legitimate read-only restriction now has a
   distinct 423 response with an operator recovery path.
6. Published schema changes require the managed release path after separate
   authorization outside this task fork. Verify required functions/triggers
   independently; an ORM/schema diff alone does not prove they transferred.
   If the supported release cannot carry required guards, stop for platform
   resolution. No deploy/startup DDL, custom production migration scripts,
   replacement schema, data overwrite or unapproved published synthetic upload.

## Source changes and proof

- Read-only vehicle writes and document writes return separate actionable
  codes rather than generic database failures. Missing document tables/columns
  return 503 and a correlated privacy-safe support reference. No SQL,
  filenames, bytes, contacts or database diagnostics are exposed.
- Fleet read support references reach the UI. Vehicle save errors remain in
  the open form, preserving inputs for retry. Saving requires a selected
  official truck type and current editing eligibility.
- Document upload errors retain the server's safe recovery message/reference
  in the upload form; selecting the same allowed file retries the existing
  upload workflow. No new upload store, visibility mode or automatic approval.
- A catalogue metadata-only update no longer applies omitted Zod defaults.
  It retains required/review classification, scope, expiry and activation.
- Legacy API tests now explicitly distinguish tab-scoped request authority
  from shared session preference. Conflicting header/body is denied; an
  authorized tab keeps its own company after another tab switches. No
  application ownership/permission check was relaxed.

Passing verification, with no restored/real records used:

```sh
npm run check
node scripts/run-isolated-tests.mjs \
  server/fleetVehicleCreation.integration.test.ts \
  server/fleetCompatibility.integration.test.ts \
  server/moverSetup.integration.test.ts \
  server/partnerDocuments.integration.test.ts \
  server/services/vehicleAvailability.db.test.ts \
  server/services/partnerDocuments.db.test.ts
flock -x .local/state/browser-validation.lock \
  node scripts/run-isolated-tests.mjs \
  server/vehicleAvailability.browser.test.ts \
  server/partnerDocuments.browser.test.ts \
  server/moverSetup.browser.test.ts
```

The new real-database API test rehearses missing-schema retry, genuine empty
state, active/inactive canonical types, create/edit/reload, cross-company denial,
conflicting request scope, invalid upload, failed upload then retry, private
vehicle-linked PDF persistence and byte-for-byte authorized retrieval. It
then selects an actual read-only PostgreSQL connection and proves create,
edit and upload fail without changing the saved vehicle/file.

Existing retention/booking/availability tests preserve memberships, resources,
accepted assignments, reservations, documents and availability deductions.
Rendered tests cover missing-schema retry, vehicle create/edit/reload, retained
form inputs on read-only failure, document 423/503 retry in both languages,
company/permission switching, explicit stale-valid profile save, scheduling
conflicts and mobile layout.

## Remaining real-session checks

- Production read-only inventory is now captured; it still lacks the vehicle
  definitions and document prerequisites. No published repair is claimed.
- Separate approval/review for real document-library preparation, including
  retained-version selection and guard-transfer support.
- Separately approved release outside this fork and safe read-only
  post-release checks. Development approval does not authorize publication.
- Separate write-configuration authorization where the general connection
  remains read-only; schema readiness does not grant write capability.
- Existing eligible owner/admin sign-in: actual fleet load, create, reload/edit
  and non-production synthetic document upload/retrieval.
- Explicit profile save where stale-valid; separate platform approval where
  pending. Neither action is automatic or evidence of technical readiness.

**Do not describe this work as repaired published vehicle creation.**
