# Unified Mover supply: validation and target-readiness packet

## Disposition and evidence boundary

This packet validates the unified supply workspace, not production activation.
Run date: 2026-10-29. The repeatable command is `npm run test:mover-supply`.
It uses the existing isolated runner: a fresh marker-verified loopback database
per file, synthetic identities/documents, stripped workspace credentials and
blocked upstream transports. No real invitations, uploads, payments, payouts,
production queries, migrations, backfills or release settings are authorized.

There are two complementary types of evidence:

- Database/API journeys prove persistence, live authorization, concurrency,
  immutable commitments and shared identity. Test-only identity adapters live in
  fixture servers, not shipping authentication.
- Chromium journeys render the actual components with synthetic API responses.
  They prove UI behavior, not a real identity-provider session or a single browser
  journey driving every backend endpoint. A public preview screenshot cannot
  verify protected workspace pages.

## Repeatable verification

```sh
npm run check
npm run build
npm run test:mover-supply
node --import tsx --test shared/moverLifecycle.test.ts \
  shared/partnerParticipation.test.ts shared/partnerDocuments.test.ts \
  client/src/lib/workspaceCatalog.test.ts
# Compiled persistent-shell navigation, bounded to the relevant admin workspace:
flock -x .local/state/browser-validation.lock \
  env NAV_PARTNERS_ONLY=1 node --import tsx --test server/dashboardNavigation.browser.test.ts
```

The packet's explicit file manifest is `scripts/validate-mover-supply.mjs`.
The connected supply identity fixture also runs in the existing named
`mover-lifecycle` validation, alongside its original lifecycle/document checks.
It serializes browser work with the existing validation lock and delegates all
database creation/cleanup and outbound denial to `run-isolated-tests.mjs`.
Do not run these files directly against a development or restored database.
Do not infer installation from the runner's ORM export: suites explicitly install
reviewed SQL guards in their own disposable databases where needed.

### Evidence matrix

All paths below are relative to `server/`.

| Supply scenario | Executable evidence | Assertions / limits |
| --- | --- | --- |
| Same identity from application to opportunity | `moverSupply.integration.test.ts` | Internal and external journeys: concurrent retry of authenticated application creates one profile/company/owner relationship; lifecycle review → requested changes → review; document changes → renewal → approval; superadmin-only scoped waiver; activation with no resources; later declared vehicle/person; direct and bid eligibility; exact accepted direct commitment; admin/self-service facts and finance source identity agree; deactivation, revoked waiver, blocked reactivation and deliberate new waiver/reactivation preserve the original commitment and assets. No booking/hold is invented. |
| Applicant, owner and operator access | `membershipOnboarding.integration.test.ts`, `membershipOnboarding.browser.test.ts`, `moverSetup.integration.test.ts`, `moverSetup.browser.test.ts`, `partnerTeam.integration.test.ts`, `companyAuthorization.test.ts` | Authenticated, retry-safe creation; forged approval/internal flag rejected at public adapter; profile completion is not approval; membership-derived access, selected company, operator functions versus access, revocation and invitations with synthetic transports. |
| Lifecycle/reviewer/restricted admin/superadmin | `services/moverLifecycle.db.test.ts`, `operationsPartners.integration.test.ts` | Expected-version conflicts; live locked authority and selected-role definitions; module-only reviewers cannot activate or waive; no impersonated command; activation without fleet; deliberate reactivation; append-only history; sourcing/deactivation serialization. |
| Documents and waiver boundaries | `partnerDocuments.integration.test.ts`, `services/partnerDocuments.db.test.ts`, `partnerDocuments.browser.test.ts`, `sourcing.integration.test.ts` | Private bytes/metadata/history denied to staff and foreign companies including compatibility routes; real file endpoints with synthetic bytes; exact-version review; request changes/renewal; concurrent scoped grants; unknown/forbidden/stale policies; expiry at the exact boundary, revocation and catalogue changes stop future eligibility, not history. Missing storage/guards stays unavailable. |
| Later resource readiness and conflicts | `operationsResources.integration.test.ts`, `fleetVehicleCreation.integration.test.ts`, `services/personnel.db.test.ts`, `services/vehicleAvailability.db.test.ts`, `services/vehicleAvailability.migration.test.ts`, `vehicleAvailability.integration.test.ts`, `services/dispatchService.integration.test.ts` | Same canonical resource IDs, optimistic edit tokens, company scope, booked-resource protection, blackout/turnaround deductions, simultaneous crew proposals with one winner, no cross-company roster reuse. Resource presence is not exact job fit. |
| Direct and optional bidding | `sourcing.integration.test.ts`, `sourcingBidding.integration.test.ts`, their browser suites | Shared company/membership, independent method gates, internal fleet not auto-accepted, explicit reviewed preliminary range, separate bid/compensation/customer price, exact retries, deadline/version/job drift, selection/fallback/deactivation races and private partner packets. Bidding disabled does not disable the direct path. |
| Paid allocated work and frozen obligations | Same sourcing integration suites, `services/finalOffers.db.test.ts`, `services/quoteFinance.db.test.ts`, `moverWork.integration.test.ts`, `partnerJobs.integration.test.ts` | Real synthetic review-to-paid internal/external journeys; one final revision/send/receipt/service under retries; one staffed assignment and confirmed vehicle/person reservation; current and allocated service history use that same service, not extra jobs for invitations/bids/commitments. Later supply failure preserves sent offer/funds; expiry does not revoke an already paid confirmed reservation. Service reports, authority/reassignment/cancellation races retain scoped immutable history. |
| Missing and partial environments | `fleetCompatibility.integration.test.ts`, `sourcingCompatibility.integration.test.ts`, lifecycle/document/workspace/finance/quality integration suites | Downgrade only disposable schema to observed legacy shapes; fail visibly, not fabricated empty/zero; missing schema, absent SQL guards, source unavailability and lack of permissions remain separate from incomplete onboarding. Additive rehearsal preserves retained assets, windows, accepted assignments and confirmed reservations. |
| Unified deep links and shell | `moverWorkspace.browser.test.ts`, `moverWork.browser.test.ts`, `partnerDocuments.browser.test.ts`, compiled navigation command above | ES/EN desktop/mobile workspace links, reload, keyboard navigation, general profile, documents/scoped queue/exact review return, personnel, fleet, availability, jobs, finance restriction, quality and activity source links. Scope/role changes retire drafts, queries and stale responses; unavailable optional sections do not disable unrelated general fields. |
| Financial visibility, not payouts | `moverFinance.integration.test.ts`, `moverFinance.browser.test.ts` | Separate finance authority, company-scoped source inspection, filtered CSV, session/company switch, denied/loading/empty/unavailable states. Missing earning/due/commission/settlement/net bases stay null with explanations, never a made-up zero or total. |
| Quality and activity | `moverQuality.integration.test.ts`, `moverQuality.browser.test.ts`, `partnerJobs.browser.test.ts` | Evidence denominators and legacy gaps explicit; versioned internal incident follow-up; no automatic penalties/lifecycle/financial effects. Retained incident references after reassignment do not grant successor job access or transfer performance attribution. Unavailable outcomes do not imply perfect performance. |

The connected supply fixture intentionally stops at accepted supply without
fabricating payment. The sourcing/finance persisted journey is the evidence for
later paid service allocation. This is connected contract coverage across
isolated fixtures, not a claim that every scenario used the same database.

## Target-specific readiness: recorded evidence, not a new inspection

No actual target was inspected or prepared by this validation task. The following
reconciles existing target reports; their timestamps and approval boundaries must
be rechecked before release. Source merge is never evidence of installed schema.

| Exact target class | Last recorded evidence and applicable blockers | Disposition |
| --- | --- | --- |
| Managed workspace development | `fleet-vehicle-recovery.md` records explicitly approved and completed **vehicle-only** preparation on 2026-10-29: four fields plus vehicle-history table/PK/FK/index. This supersedes the earlier development vehicle gaps in `fleet-database-compatibility.md`, not its personnel/calendar/team/document findings. Retained vehicle/history counts stayed zero. | Do not repeat that preparation or call the whole workspace ready. Document preparation, personnel/calendar/team guard verification, lifecycle/waiver/quality readiness, permissions and general write safety require their own exact-target preflight/approval. |
| Running loopback launch preview | Vehicle recovery report records a separate marker-verified preview lacking the vehicle fields/history, with pending/incomplete company setup. That is not managed development. This task starts the existing preview workflow only; it installs no additional preparation. | Missing schema is technical unavailability; stale profile completion is a separate authorized profile-save issue; neither authorizes approval, fleet capacity, release or write enablement. Re-identify the preview before any future action. |
| Published environment | Vehicle recovery's 2026-10-29 read-only catalog and logs record missing vehicle fields; fleet compatibility records separate personnel/calendar/team/document gaps. This task does not refresh those observations or assert they remain current. | Published repair remains unverified. Independently identify serving revision and target, obtain release approval, review additive deltas and verify actual guards after that release. Development preparation and passing tests are not production repair. |
| Disposable validation databases | Fresh ORM structures plus explicitly installed guard migrations; intentional old/partial-schema cases. No restored data. | Verified synthetic behavior/rehearsal only; these databases cannot establish any real target's readiness or authorizations. |

### Independent gates for each proposed target/cohort

Record target identity, environment, serving revision, inspection timestamp,
reviewer and evidence location for **each** row. Do not carry green checks from
one target to another.

- [ ] **Schema/read contract:** compare actual types/defaults/nullability/FKs/
  uniqueness to authored definitions; resource/company/membership/calendar reads
  use different dependencies. Use the existing
  `docs/fleet-compatibility-catalog.sql` inventory and bounded manifest in
  `fleet-database-compatibility.md`; reconcile already completed vehicle-only
  development preparation before selecting any delta.
- [ ] **Database guards/write contract:** verify enabled trigger definitions,
  append-only/projection protections and scoped uniqueness, not names alone.
  Review `0027`, `0058`, `0060`, team-access, service-evidence, `0064`, `0065`,
  `0069`, `0070` and quality prerequisites only for the approved feature scope.
  ORM export or a managed schema diff is insufficient evidence of installed SQL
  functions/triggers. Stop on mismatched definitions, orphans or ambiguous identity.
- [ ] **Storage:** documents need the authored bytes/metadata/version/history
  columns and guards. Existing storage is authenticated PostgreSQL base64, not a
  newly provisioned external store. Confirm 10 MiB decoded ingress limits,
  backups/restore, retained version growth, access and capacity. Do not upload real
  files, relabel private history or install document preparation under fleet approval.
- [ ] **Authorization:** inspect active selected role/module/capability definitions,
  non-impersonating lifecycle authority, superadmin-only waivers, independent
  finance access and same-company owner/operator memberships. Missing permission
  is denied, not incomplete onboarding. No automatic grants.
- [ ] **Company onboarding:** profile fields and actual company-document approval/
  effective scoped waiver; responsible contact, explicit stage history/reason.
  Company activation does not require resources and never implies legal compliance.
- [ ] **Opportunity participation and job fit:** explicit method opt-in/reviewer,
  independent direct/bidding launch gates, current requirement evidence, actual
  vehicle/personnel suitability and availability at the job window. No directory
  count is a dispatchability promise. No pre-payment holds are approved here.
- [ ] **Retained work reconciliation:** before any separately approved preparation,
  record company/resource/commitment/assignment/service/offer/receipt identities,
  states and reservation windows read-only. Afterward compare unchanged identity,
  counts, frozen terms, confirmed reservations and blackout deductions. Never
  drop/recreate, auto-cancel, auto-release, infer account bindings or backfill a
  modern bid/commitment. A readiness loss routes to Commercial/Operations review.
- [ ] **Launch controls:** keep migration/read-only, outbound/mailbox, provider
  and payment controls independently protected. Old suppressed/ambiguous intents
  cannot be replayed just because a future gate opens.

### Existing approval items remain distinct

1. **Vehicle-only development preparation:** already approved/executed as recorded
   in `fleet-vehicle-recovery.md`; not permission for preview/production or documents.
2. **Broader fleet/personnel/calendar read recovery:** bounded manifest in
   `fleet-database-compatibility.md`; not a wholesale replay, team write activation,
   sourcing release or historical identity repair.
3. **Document preparation:** `partner-document-library.md` plus the vehicle
   recovery report's separate document item; inspect retained versions and storage/
   target/retention guards first. Not bundled into resource recovery.
4. **Lifecycle, waiver and quality preparation/permissions:** reviewed independently
   under `mover-lifecycle-readiness.md` and the authored quality migration/guards.
   Existing approval never becomes inferred audit evidence.
5. **Direct fleet release and optional bidding:** separate owner/target/cohort
   authority, rollout and acceptance/validity decisions in
   `shared-partner-sourcing-verification.md`. Passing both methods does not enable
   either method, mail delivery or resource holds.

## Unsupported financial bases

Preliminary range, submitted bid, explicit compensation, final customer price,
verified customer payment and physical completion are distinct facts.
No approved formula converts them into Mover earnings/payable/commission/net or
proves Mover settlement. Internal fleet costs do not become external commission.
Customer reversals/refunds remain context, not automatic Mover deductions.
The deliberate synthetic amounts in the sourcing suites approve no rate, tax,
currency conversion or payout policy. Provider fixture acceptance is not real
delivery, acknowledgment, settlement or provider approval.

## Separately authorized real-session acceptance

- [ ] Name the target/cohort and permitted accounts before testing. Include an
  applicant, external owner/operator, internal fleet acceptance authority,
  document reviewer, restricted admin, finance reader and superadmin.
- [ ] Verify real sign-in/selected role/company and all protected deep links in
  Spanish and English, desktop/mobile and keyboard navigation. Confirm forbidden
  sections, cross-company/private file/history URLs and revoked sessions remain
  denied. A synthetic header is never an acceptable real-session mechanism.
- [ ] Verify first application/profile completion, request changes, current
  document review and superadmin waiver only with separately approved real writes/
  files; use read-only observation otherwise and leave these checks incomplete.
- [ ] Confirm one Mover's existing resources/work/frozen obligations appear
  consistently in admin, self-service, Commercial and shared services. Do not
  create a real booking, invitation or payout merely to test navigation.
- [ ] Exercise allowed session/company/role changes and denied stale tabs without
  exposing another company's HR/files or replaying historical provider intents.
- [ ] Obtain separate authority for any actual acceptance, send, upload or payment
  verification. Capture exact provider/revision/recipient evidence without claiming
  synthetic fixtures prove real-provider readiness.

Real signed-in protected UI and real-provider operations remain **not verified**.
The owner can accept the synthetic code packet independently from authorizing any
environment preparation or pilot.

## Current workspace execution results

- `npm run check`: passed (TypeScript and platform-dropdown audit).
- `npm run build`: passed. Existing large-bundle and CommonJS `import.meta`
  warnings remain; they confer no release/provider authority.
- The four pure contract/catalog files listed above: **22 tests passed**,
  no failures or skips.
- Existing application workflow started cleanly on port 5000. An unauthenticated
  capture of `/admin/dashboard/partners` rendered the public landing rather
  than protected content; real signed-in UI was not verified.
- `npm run test:mover-supply`: **37 files / 207 tests passed**, with zero
  failures, skips or cancellations. This includes the new connected internal/
  external fixture and the existing paid-service, privacy, concurrency,
  partial-schema and bilingual browser suites.
- Bounded compiled persistent-shell navigation: **1 test passed**, no failures
  or skips. This is a synthetic provider fixture, despite its test title
  “production dashboard navigation fixture”; no production session was used.
- Overall: **230 passing tests across 42 files** in the full packet, four pure
  contract/catalog files and bounded compiled-navigation run. The earlier
  focused run of the connected fixture is not double-counted.
- No runtime application behavior, financial basis, production schema/data,
  provider operation, permission grant or launch setting was changed. Only
  verification code/registration and the evidence handoff were added.
