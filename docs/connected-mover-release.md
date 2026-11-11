# Connected Mover: bounded release and acceptance packet

## Sourcing eligibility prerequisite — 2026-11-10 23:34 UTC

The sourcing-only preparation is documented in
[sourcing recovery and production checkpoints](sourcing-recovery-release.md).
Actual managed development now includes the reviewed participation table as
well as the four sourcing tables, all eight indexes and all five exact enabled
guards. Preparation preserved all 150 retained public tables and inserted no
participation, launch or commercial records. Both sourcing modes remain disabled.

This is independent of the seven already verified personnel/service-number
production protections below; **do not reinstall those seven** as part of
sourcing recovery. The last supplied production inspection had sourcing tables
but lacked participation and the five sourcing guards. Fresh production catalog
access in the sourcing task required authentication and was unavailable.
Production participation/guard installation and authorized read-only screen
acceptance remain unverified and separately approval-gated.

## Approved production protections verified — 2026-11-10

The authorized owner executed the reviewed protection block in the production
SQL console. The console had rejected the explicit outer transaction commands;
after the owner was instructed to remove only the outer `BEGIN` and `COMMIT`
and run the remaining selected batch, the Database panel displayed a generic
“Something went wrong” error. That panel failure was not a database rollback.
Its underlying cause was not established.

Independent read-only production inspection confirms all seven reviewed
function bodies match the source exactly. All seven triggers are enabled,
attached to the intended tables/functions, have the expected event types,
and have no unexpected arguments or conditional predicates. The service-number
allocator is owned by the schema owner, uses SECURITY DEFINER with the reviewed
fixed search path, and does not grant PUBLIC execution.

Counts and canonical row digests for all 15 retained relations still match the
pre-publication baseline. No real business command was used for verification.
Do not rerun the installation. The bounded database installation is verified;
signed-in quote-review and Mover-screen acceptance remains unverified.

## Approved production structural rollout verified — 2026-11-10

The owner approved the bounded coordinated production repair and performed the
Publish operation. A fresh read-only inspection of production `neondb` confirms
all 14 repair columns, both allocation/history tables, the numbering sequence
and all four selected indexes. Inspected supporting constraints are validated.
Counts and canonical row digests for all 15 retained relations match the
pre-publication baseline, excluding only each relation's newly added columns.

At this structural-only checkpoint, the seven custom protection functions
were absent, as expected from Publish. The repair was partially installed.
The owner is acting as the
authorized console operator and requested step-by-step guidance. Keep affected
business actions inactive until manual installation and verification pass.
No production DDL was executed through the Agent's read-only database tool.

## Main-workspace development repair verified — 2026-11-10

A fresh main-workspace inspection after merge contradicted the earlier
development-preparation handoff: both managed development and production still
lacked the reviewed repair, and the Publish diff was empty. The reason for that
earlier preparation not being present was not established. The owner then
explicitly approved **Prepare development only** again.

- Matched the supported development query channel and the workspace connection
  to `heliumdb` and the same pre-change catalog fingerprint.
- Created a new encrypted private development archive, decrypted it in memory,
  verified byte equality and checked all 15 retained relations in its catalogue.
  No backup or customer payload was exposed. A full restore was not rehearsed.
- Applied the previously reviewed statement digest
  `5b307a0136e08d171f6867bed7aa2364203f6111cd3d0049d09636c9daf8715b`
  using the supported development SQL operation, in a single transaction with
  five-second lock and 30-second statement timeouts. Fresh catalog/identity and
  retained-relationship stop conditions preceded DDL.
- Canonical complete-row digests and counts for all 15 retained relations
  matched before and after inside that transaction, excluding only each
  relation's newly added columns. The transaction committed successfully.
- A separate read-only process verified the actual commercial read prerequisite,
  four resource read checks, all three personnel command-catalog checks, seven
  exact reviewed function bodies and seven enabled triggers. No inspected
  constraints were unvalidated, and no real business command was executed.
- The three focused recovery/readiness test files passed on disposable
  databases. These are not real signed-in route acceptance.
- A new read-only Publish comparison now reports the expected additive repair:
  14 columns, two tables, the numbering sequence and supporting constraints and
  indexes, with no dropped/truncated structures or unrelated changes. It does
  not include the seven custom functions/triggers.

Production was not changed or published. The separate running preview was not
switched to managed development. Production guard installation and authenticated
acceptance remain separate prerequisites; the console being visible is not
installation approval. Private backup and one-off development preparation
material remain under ignored `.migration-private/review-mover-recovery/`.

## Owner-requested merge handoff

After the development preparation, the owner requested merging what is ready
and a walkthrough of the remaining published-site steps. The merge deliverable
is therefore the verified development preparation, bounded rehearsal and
handoff, **not completed production recovery**. Remaining production guard
installation and real-session acceptance must stay explicitly tracked.
See [merge and live-site steps](connected-mover-publish-steps.md).
The earlier instruction below not to close the original end-to-end recovery on
development evidence alone remains the acceptance rule for that remaining work;
it does not prohibit the owner's later request to merge this bounded portion.

## Approved development preparation applied — 2026-11-10 21:02 UTC

**Managed development `heliumdb` was repaired; production and the separate
loopback preview were not changed. The overall recovery remains incomplete.**
The owner selected “Prepare development” for the exact bounded scope below.
This did not authorize publication, production installation or real business
commands.

### Target, recovery point and transaction

- Independently matched the supported development query channel and the
  configured development connection to `heliumdb`, schema fingerprint
  `7808672d4e5f958548e7612f82c662cb`, before backup/preparation.
- Created an encrypted, private pre-change PostgreSQL custom archive under
  ignored `.migration-private/review-mover-recovery/`. Decryption and archive
  catalogue inspection succeeded; required quote/resource/membership/service/
  offer data sections were present. No backup contents were printed or exposed
  as an asset. **A full restore was not rehearsed.** The first streaming archive
  inspection encountered an early-consumer pipe closure; inspecting the fully
  decrypted private archive succeeded, and the temporary plaintext was deleted.
- Re-inspected the target: all 14 approved columns, two tables, seven functions,
  four named indexes and number sequence were still absent. No unexpected
  existing repair object was overwritten.
- Applied the exact selected statement digest
  `5b307a0136e08d171f6867bed7aa2364203f6111cd3d0049d09636c9daf8715b`
  through the supported **development** SQL operation in one transaction with
  five-second lock and 30-second per-statement timeouts.
- Locked retained relations, checked target/schema and the ten retained-data
  stop conditions, and compared counts and sorted canonical row digests
  before/after **inside the same transaction**. Only newly added columns were
  excluded from each relation's comparison. All **15 relations matched** before
  COMMIT: quotes, services, personnel, vehicles, both membership relations,
  crew/vehicle rosters, assignments, crew/vehicle reservations, crew/vehicle
  windows, offer revisions and final-offer states.
- The first transaction stopped before permanent DDL because a generic
  preservation query assumed every relation had an `id` column. Rollback and
  the unchanged schema/missing repair objects were independently verified.
  Retrying with canonical row-digest ordering committed successfully. No
  business records were selected as winners or repaired.

### Post-change evidence on the actual development database

- Fresh catalog confirms all 14 columns, both empty tables, four indexes,
  number sequence and seven enabled, correctly attached row triggers.
- All seven installed function bodies were compared to the exact reviewed
  migration bodies and matched. New PK/FK/CHECK constraints are validated;
  allocation has its five FKs/five CHECKs, events has four FKs, and the membership
  personnel FK uses the reviewed `ON DELETE RESTRICT`.
- A separate read-only application-process inspection confirmed target
  `heliumdb` and `transaction_read_only=on`, then successfully ran the actual
  personnel, personnel-availability, allocation and calendar read checks and
  all three personnel command-catalog checks. Complete row reads of personnel,
  windows, allocations, history and services succeeded with zero rows.
- The actual commercial read-schema check now passes; the missing
  `operational_services.service_number` warning prerequisite is resolved in
  development. Number compatibility reports allocator and sequence installed,
  zero services, and `automaticHistoricalAssignment=false`.
- Existing development role-helper gaps remain separately reported. Personnel
  command-catalog success is not blanket approval/readiness for commercial,
  provider, team, payment or service commands. No real command was run.

Evidence is stored locally under ignored
`generated-artifacts/review-mover-recovery/`, including the before/after catalogs
and successful transaction result. The application source/schema declaration,
startup, launch-preview script, post-merge script, roles, outbound settings and
production database were not modified by this preparation.

### Remaining acceptance and release blockers

The current preview URL still serves the separate loopback rehearsal, **not**
`heliumdb`; it was not switched to make development acceptance appear complete.
Real authenticated En revisión, Mover personnel/availability/allocation and
Services journeys are unverified. Read-only service checks are not screenshots
or full route acceptance.

Production `neondb` still needs its own approved rollout. Managed Publish can
transfer approved structural changes, but not the seven custom guard functions/
triggers. The agent has only a read-only production query channel. A separately
authorized supported database-owner installation channel remains required; no
production DDL workaround or user-run query instruction was created. This task
must not be marked complete or the published tools reported fixed on the
strength of development preparation alone.

## Production access restored and bounded rehearsal — 2026-11-10 20:43 UTC

This section supersedes the access blocker in the 20:37 refresh below.
**No environment repair has been applied.** The owner asked to continue, which
authorized continuing investigation, not the target-specific mutations below.

- Authenticated managed production catalog access now succeeds: database
  `neondb`, catalog role `neondb_owner`, inspection at 20:39:52 UTC. This is
  distinct from managed development `heliumdb` and the loopback preview.
  A deployed authenticated session/runtime target association is still pending.
- Production confirms the eight missing personnel fields, allocation/history
  tables and personnel/identity guards, plus the missing service-number
  column, sequence, allocator and guard. The same supporting column gaps listed
  in the 20:37 development report are retained in the catalog.
- Current commercial read inspection reports **one missing column**:
  `operational_services.service_number`. Unlike development, all inspected
  current-role SQL helpers are installed in production. Do not install the old
  commercial compatibility manifest or copy development's helper state.
- Aggregate preflight on each managed target finds zero legacy crew/account
  links, orphan crew companies/accounts, orphan membership companies, orphan
  personnel windows, invalid personnel intervals, invalid roster relationships,
  duplicate service/quote groups, orphan services and unvalidated constraints
  on the five affected existing relations checked. These checks do not certify
  every retained relationship or override definition comparison.
- Production counts: 46 quotes, zero services, zero personnel, one vehicle,
  zero offer revisions, two partner memberships. Identity and complete-row
  digests for the nonempty quote/vehicle/membership relations were captured
  without returning row payloads. Empty service/offer tables make this a
  stronger synthetic preservation rehearsal than the current production data.
  Catalog/safety/digest evidence is local and ignored under
  `generated-artifacts/review-mover-recovery/`.

### Proposed exact scope — approval pending

The disposable-only selector `server/testSupport/reviewMoverPreparation.ts`
reuses reviewed statements; it cannot select or install into a live target.
The selected statement SHA-256 is:

`5b307a0136e08d171f6867bed7aa2364203f6111cd3d0049d09636c9daf8715b`

| Group | Selected objects |
| --- | --- |
| Personnel columns | `partner_crews.identity_kind` (non-null `legacy_team` default), nullable `phone`, `email`, `license_class`, `license_expires_on`, `operational_notes`, `weekly_hours`, `account_binding_id`; `crew_availability_windows.removed_at`; `assignment_crews.vehicle_id`, `source` (non-null `manual` default). |
| Supporting reads and identity | Nullable `dispatch_assignments.sourcing_commitment_id`, `partner_company_memberships.personnel_id`; existing invitation expiry is left unchanged. |
| New empty history/allocation tables | Exact `personnel_allocations` and `personnel_events` definitions from `0060`, including PKs/FKs/CHECKs and `personnel_allocations_person_time`. |
| Team identity protections | `fk_partner_membership_personnel`, `uq_partner_individual_account`, `uq_partner_pending_personnel`, `guard_partner_personnel_identity()`, `guard_partner_membership_identity()` and their two reviewed triggers from `0061`. Preserve existing generalized membership synchronization. |
| Personnel protections | Four reviewed functions/triggers: `personnel_owner_guard`, `personnel_history_guard`, `personnel_window_guard`, `personnel_allocation_guard`. |
| Service reference | Nullable `operational_services.service_number`, unique index `operational_services_service_number_unique`, bigint sequence `operational_service_number_seq`, `allocate_operational_service_number()` and `operational_service_number_guard`, from `0081`. Existing historical rows remain unnumbered. |

No vehicle-history repair, document changes, participation/sourcing tables,
commercial historical initialization, role changes, historical number assignment
or business record reconciliation is selected.

### Preparation, lock and recovery conditions

Approval must name **managed development `heliumdb` only** for the first
operation. Production `neondb` and loopback preview are excluded. Before that
operation, verify a supported recoverable development backup/checkpoint and
capture fresh per-relation counts and digests. A catalog/retained-data change,
unexpected existing definition, duplicate/orphan/identity ambiguity, missing
recovery point or unavailable supported preparation channel stops preparation.

Use one bounded development transaction with a five-second lock timeout and
30-second per-statement timeout. Additive ALTERs take exclusive relation locks;
FK/index creation can also wait on referenced relations, and `0081` explicitly
serializes service inserts. No promise of zero blocking is made. Roll back on
failure; re-inspect before retry. Do not apply the entire ORM schema or replay
full `0060` (it changes documents). Rollback of the transaction is the first
recovery method; after commit, stop affected operations and use the verified
recovery point only through a separately approved restore, never DROP new
columns/history or reassign historical numbers to undo the repair.

Managed production table/index/constraint/sequence differences remain owned by
the supported Publish flow, not this fork. Custom SQL functions/triggers are
not copied by Publish. The available agent production query channel is
read-only, so a separately authorized supported installation channel is still
required for the seven guards/functions. Do not ask the owner to run SQL,
publish this fork, add startup/deploy DDL or weaken readiness to proceed.
Development preparation alone cannot be reported as production recovery.

### Current verification

- `npm run check` passed (TypeScript and dropdown audit).
- New `server/reviewMoverRecovery.integration.test.ts` passed: exact current
  column gaps, whole-install failure rollback, repeated application, unchanged
  retained IDs/terms/rosters/reservations, no historical numbering, personnel
  create/edit, availability exception, allocation overlap/company rejection,
  commercial read recovery, shared quote/service reference and immutable terms.
- Focused existing personnel readiness, service-number persistence, fleet
  compatibility and personnel persistence files all passed. The first new-test
  run used an incorrect test-only feature key; it was corrected to `allocations`
  and the new file passed on rerun. No application checks were relaxed.
- These are isolated synthetic tests, not affected real journeys. No real
  En revisión, Mover personnel/availability/allocation or Services signed-in
  acceptance, environment DDL or business command has been performed.

## Recovery refresh — 2026-11-10 20:37 UTC

**Recovery remains incomplete.** This refresh made SELECT-only inspections, not
database changes. No real quote, personnel, allocation, booking or outbound
command was executed. Earlier test results below remain historical; no new
rehearsal or signed-in acceptance is claimed.

| Target | Fresh evidence | Recovery status |
| --- | --- | --- |
| Managed development | Authorized catalog identifies `heliumdb`, catalog role `postgres`, at 20:36:55 UTC. Eight `partner_crews` fields, `personnel_allocations`, `personnel_events`, the six personnel/identity guards and service-number sequence remain absent. Current commercial contract inspection reports only `operational_services.service_number` as a missing read column, not the historical 88-column gap. | Inspected, unchanged; affected reads and commands are not repaired. |
| Running launch preview | Existing launcher/process and marker-verified target `launch_4cd868e2692dd9c2` on loopback port 55439 were inspected with transaction read-only enabled at 20:37:05 UTC. All eight crew fields, allocation/history tables, six enabled personnel/identity guards, service-number column/sequence and enabled number guard are present. | Does **not** need the development delta. Catalog presence is not full definition parity or authenticated journey acceptance. |
| Published application | Deployment metadata identifies `https://u-storage-go.com.mx`, additional URL `https://u-storage-go-V2.replit.app`, public autoscale, successful current build. Production catalog request was rejected: “Production database access requires an authenticated user.” | Actual serving database identity, current gaps, retained relationships and guards remain **unverified**. Deployment metadata does not identify the database. |

The managed development catalog still shows missing
`crew_availability_windows.removed_at`,
`partner_company_memberships.personnel_id`, `assignment_crews.vehicle_id/source`
and `dispatch_assignments.sourcing_commitment_id`. Other absent tables in the
broad inventory are **not** automatically included in this repair.
Vehicle-history prerequisites are now present; do not replay the older
vehicle-only preparation.

The current commercial inspection also reports missing role-authority helpers
in both inspected targets, and missing unresolved-initialization helper in the
preview. These are independent command dependencies, not permission to install
the older commercial migration manifest. No helper was installed or bypassed.
Preview and development commercial function digests differ; neither target's
catalog can certify the other.

Metadata-only evidence is retained locally under ignored
`generated-artifacts/review-mover-recovery/`: `development-catalog.json`,
`preview-catalog.json`, and `preview-commercial.json`. The reviewed migration
source hashes printed below remain unchanged. No record payloads or connection
credentials were exported.

**Next required step:** restore authenticated production catalog access and
repeat the read-only inspection. Then select and rehearse an exact target-bound
delta, verify retained-data stop conditions, and present its digest, locks,
backup/recovery and installation channel for approval. No mutation approval
has been requested or granted by this refresh. Publish handles managed
structural differences but not custom SQL functions/triggers; the current
production query channel is read-only. A supported authorized installation
channel for those protections remains a separate blocker. Do not ask the owner
to run SQL, add startup/deploy repair, or report a republish as sufficient.

## Current target evidence — 2026-11-10 UTC

| Target | Observation | Authority/status |
| --- | --- | --- |
| Published application | Task-provided read-only investigation matched both support references to GET `/api/partner/dispatch/crews` and `/personnel`, HTTP 503 at 04:04:30–31 UTC, missing eight personnel fields. Fresh catalog attempt in this task returned “Production database access requires an authenticated user.” | Immediate read failure confirmed by supplied logs; production-wide readiness **unverified**. No write/install/publication approval. |
| Replit managed **development**, read-only catalog at approximately 04:16 UTC | All eight personnel fields absent. `personnel_allocations`, `personnel_events`, `partner_document_events`, `document_type_events`, `partner_participation`, `sourcing_launch`, `sourcing_commitments`, `sourcing_commands`, `sourcing_rounds`, `partner_service_evidence`, `service_confirmations` absent. `operational_services.service_number` absent. Personnel/team/sourcing/number-allocation functions absent. Existing execution-invalidation functions and legacy generalized-membership sync remain present. | Inspected, **not prepared**. Not evidence about production. Do not replay broad migrations over this retained target. |
| Launch loopback preview | Existing workflow restarted and serves port 5000. Existing platform-role guard startup warnings `P0001` remain. Unauthenticated personnel screenshot rendered public landing, not portal. | Not signed-in acceptance, not a verified compatible DB. No additional preparation performed. |
| Disposable test databases | ORM-created tables plus deliberately installed reviewed SQL migrations; explicit missing-column/table/helper/disabled-guard/ambiguous-retained-identity cases. Outbound paused, external connections denied. | Synthetic implementation evidence only. They contain no real restored/customer data. |

The expanded **read-only** `docs/fleet-compatibility-catalog.sql` inventories
tables, column types/defaults/nullability, indexes, validated constraints, enabled
triggers with attachments and linked function bodies, and independently named
personnel/sourcing/service helpers. Run it through the agent's authorized
database tooling per target; do not ask the owner to execute SQL.

Raw current development metadata is saved locally in ignored
`generated-artifacts/connected-mover/development-connected-catalog.json`.
It contains catalog definitions only, not row payloads. Earlier fleet metadata
in the repository is historical evidence, not a substitute for a fresh
production catalog. A missing table also means its PK/FKs/indexes/guards cannot
be considered installed.

Additional concrete development gaps: `crew_availability_windows.removed_at`,
`partner_company_memberships.personnel_id`, `assignment_crews.vehicle_id/source`
and `dispatch_assignments.sourcing_commitment_id` are absent. All six required
personnel ownership/history/window/allocation/identity triggers are absent.
The individual-account and pending-personnel unique indexes are absent; absent
allocation/sourcing tables have no usable indexes at all. Service-number
column/index/allocator parity is missing. These are command/calendar blockers
independent of the original eight-column directory failure.

## Reviewed dependency groups (do not combine their approvals)

| Feature | Required authored contract and review |
| --- | --- |
| Personnel directory | Full `partner_crews` ORM read: add `identity_kind` non-null default `legacy_team`; nullable `phone`, `email`, `license_class`, `license_expires_on`, `operational_notes`, `weekly_hours` JSONB and `account_binding_id`. Preserve IDs, member links, status and reservations. Never infer a legacy team is a person. |
| Personnel profile/hours/exceptions | Personnel/event/history fields, membership linkage, crew reservations/availability and company exceptions used by services. `personnel_owner_guard`, `personnel_history_guard`, intended membership/personnel identity guards; exception writes additionally require `personnel_window_guard`. Functions must be the reviewed definitions, row-level BEFORE triggers on the intended table/events and enabled for ordinary application writes. |
| Regular/temporary allocation | `personnel_allocations`, history, company/person/vehicle/actor/replacement FKs, interval/kind/reason/temporary-end/self-replacement CHECKs, person/time index and `personnel_allocation_guard`. Preserve immutable recorded allocation evidence and booked service rosters. |
| Team/identity | `partner_company_memberships.personnel_id`, invitation expiry, `partner_crews.account_binding_id`, FK, individual-account and pending-personnel scoped unique indexes, `guard_partner_personnel_identity()` / `guard_partner_membership_identity()` with their triggers. Existing generalized membership synchronization stays installed. Existing duplicate mappings or retired identities require review, not choosing a winner. |
| Vehicle scheduling | Full fleet/window/history read contract, canonical truck relationship, explicit pattern/revision, vehicle history PK/FK/revision index and reviewed `0058_vehicle_availability.sql` constraints/guards. Previously approved vehicle-only development preparation is not approval for another target or for personnel/documents. |
| Documents | `0027_partner_document_library.sql` and personnel document extension in `0060`: target/version/visibility/retention/history guards, scoped uniqueness and expiry/catalogue prerequisites. Inspect retained versions before a delta; do not run classification/backfill statements under personnel-only approval. |
| Direct/bidding | Participation/launch settings, current scope/revision, commitments/commands/rounds, invitations/bids and scoped uniqueness from `0028_partner_participation.sql`, `0064_direct_sourcing.sql`, `0065_sourcing_bidding.sql`. Compare function bodies and enabled guards. Existing explicit restrictions remain; missing participation is not auto-opt-in. |
| Shared paid service and reports | Frozen final-offer/payment/booking contracts, `0059_paid_service_handoff.sql`, `0061_partner_service_evidence.sql`, `0062_service_execution.sql`, service confirmation/readiness structures, `0081_operational_service_numbers.sql`. Number sequence/default allocation/uniqueness and immutable quote/offer linkage are required. No historical number assignment or earnings inference. |
| Company activation | Current `0069`–`0073` lifecycle/override evidence contracts; reuse actual existing activation rather than toggling it. Raw document/profile state is not fabricated. Company activation never promises job fit. |

These are dependency manifests, **not permission to replay the migration
directory**. Runtime personnel preflight validates columns and the actual
enabled trigger/function attachment/events. It does not prove function bodies,
index definitions, CHECK/FK validation or retained-data compatibility; the
catalog review must supply that evidence.

## Safe installation/release procedure after separate exact-target approval

1. **Identify and inspect:** record environment, serving revision, inspection
   timestamp and canonical existing company scope. Obtain authenticated
   production **read-only** catalog access first. Stop if it is unavailable.
   Compare all dependency groups, not just the eight reported columns.
2. **Prepare a bounded delta:** source of truth is `shared/schema.ts` and the
   listed reviewed migrations. Separate missing additive tables/columns/indexes
   from function/trigger installation and historical data changes. Skip matching
   existing objects. Any type/default/constraint mismatch, orphan, duplicate
   individual account, conflicting allocation, ambiguous legacy identity or
   unvalidated FK stops the operation. Do not add unique indexes by deleting
   duplicate records. Do not relabel historical documents or backfill account
   bindings, participation, service numbers or commitments.
3. **Retained-data safety:** under an approved read-only procedure capture
   resource/membership/assignment/service identities, counts and reservation
   windows, frozen offer links and hashes without exporting contacts/documents.
   Review a target backup/restore plan. Rehearse the exact additive delta against
   a representative disposable schema with synthetic retained relationships.
   Include repeated application, mid-install failure and conflicting pre-existing
   records. Do not copy production PII into test fixtures.
4. **Request explicit approval of the resulting target/delta:** name environment,
   exact affected objects, reviewed SQL/source digest, expected lock/downtime
   budget and stop/rollback conditions. This packet itself approves **none** of
   these operations. Never ask the owner to run SQL.
5. **Use the supported managed schema flow:** approved development preparation
   must be reflected in the managed development schema; a task fork/loopback
   fixture alone is not that schema. Task merge/post-merge preparation and an
   explicitly approved Publish can carry managed table/column changes. Reject
   unexpected renames, drops, data-overwrite or unrelated diffs. Do not create a
   production migration script, startup DDL “self-heal” or deploy-build hook.
6. **SQL objects require an independent supported installation operation:**
   Publish's table/column diff does **not** install SQL functions/triggers. The
   production query channel available here is read-only. Until an approved
   database-owner/platform installation channel is available for the reviewed
   guards/sequence, this part is explicitly **environment-blocked**; a republish
   alone must not be advertised as sufficient. The agent handles the approved
   process, not the owner running queries. Do not remove protections to proceed.
7. **Atomicity/retry:** `0060` and the now-transactional `0061` roll back failed
   installation as a unit. `0061` uniqueness failure must abort before admitting
   commands. A failed transaction needs ROLLBACK before another attempt. Recheck
   catalog before retrying; never treat `IF NOT EXISTS` as definition parity.
   Keep already-authorized complete groups independent of later blocked groups.
8. **After the approved release:** rerun the catalog against the actual published
   target, compare definitions and unchanged retained identities/counts/hashes.
   Read helpers must recover without saving a profile, restarting the company,
   creating duplicate resources or granting a role. Any discrepancy stops
   acceptance; do not “repair” historical records as part of diagnosis.

Current personnel source digests, to detect changes before selecting a future
delta (not production installation approval):

```
0060_operational_personnel.sql
8cb6a38c7653fd1e4e60671c4f9d259c5ecd8818d201b7a6da6c8beed7975549
0061_partner_team_access.sql
eedde9079c02bcbc9c2ae32f70ddf269c87652ad948f2e3aba9bb78d0a4fd6ff
0081_operational_service_numbers.sql
032f81da39d26dd8d5521185339fb17c0264916d76722db37a67ab0833d59f5f
```

## Post-publication acceptance: strictly read-only

- [ ] Confirm exact published revision/target and technical catalog parity, not
  development success. Record the two reported API statuses and safe support
  references. Do not include cookies/tokens/contacts in evidence.
- [ ] Using existing authorized real sessions, reload Panel, Trabajos Activos,
  Cotizaciones, Documentos, Flota, Personal operativo (all three sections),
  Calendario operativo, Perfil, Empresa y equipo. Check owner and company admin
  have normal controls without recurring onboarding. Do not click save/send.
- [ ] Switch only between legitimately accessible companies and back. Check
  existing personnel/vehicle IDs, schedules/exceptions and allocations against
  the authorized administrative counterpart. No cross-company data/drafts.
- [ ] With existing restricted accounts, verify read-only/specialist limits and
  operative-only jobs. Never suspend/revoke a real account or deactivate a
  company/person/vehicle merely to reproduce a negative test.
- [ ] Compare existing sourcing invitation/proposal/bid status, current terms,
  expiry and response with Commercial. No response, bid, selection, cancellation,
  invitation, acceptance, customer payment or commitment is made in this check.
- [ ] For existing confirmed work, compare the same numbered service, originating
  quote/frozen offer, assignment, resources, city-local times and reservations
  across Servicios, Mover detail, authorized operative view and calendar.
- [ ] Inspect existing partner checks/incidents/reports and Operations review on
  that same service. Do not acknowledge/report/change canonical stages to test.
- [ ] Confirm finance labels retain unknown contractual earnings/settlements,
  and do not convert customer payment into payout evidence.
- [ ] Record unavailable evidence honestly. Mutating rehearsals require separate
  exact-target approval and must not be folded into this read-only acceptance.

## Local execution ledger

Latest run outcomes follow; raw logs remain under ignored
`generated-artifacts/connected-mover/`. Tests use synthetic authentication and
disposable persisted databases, not real production sessions.

**Final outcome:** 28 distinct relevant test files passed on their latest
applicable runs, plus `npm run check` (TypeScript and platform-dropdown audit)
and `git diff --check`. Two unavailable-engine probes (Firefox and WebKit) were
explicitly skipped; Chromium exercised ES/EN and desktop/mobile-width layouts.
No unrelated platform suite was run.

| Saved log | Scope / outcome |
| --- | --- |
| `personnel.log` | Initial six-file batch: resource-error classifier, Operations resource integration and personnel persistence passed; readiness/team fixture failures were corrected and superseded by `connected.log`. Existing fleet compatibility also passed. |
| `connected.log` | All 9 files passed: personnel readiness (unit and API), team/operative privacy, direct sourcing, bidding, dispatch suitability, partner job round-trip, execution and finance. |
| `portal.log` | 9 of 10 files passed: personnel UI, profile/team setup, partner jobs, workspace/context, document UI, direct/bid UI, bidding persisted payment/calendar journey, fleet compatibility. Activated portal exposed the lost deep-link selection, repaired and rerun below. |
| `final-portal.log` | All 4 files passed: real persisted activated portal, extended personnel/operative UI, document API with reviewed command guards, private-logging boundary. |
| `scope-final.log` | All 7 files passed after scope/deep-link repair: activated portal, personnel UI, shared work facts, operating access, workspace API, vehicle availability DB, active owner/admin authority. |
| `panel-final.log` | Final activated-portal file passed after adding real Panel API summary/error/retry/company-switch verification and removing fake finance/totals. Also persists actual personnel weekly schedules and regular/temporary allocation preview/save/end across reload/company switching. An intermediate test-only assertion expected a real company label from a synthetic fixed-label context; it was corrected to assert the actual scoped work response/company ID. |
| `typecheck.log` | `npm run check` passed after final source/test edits. |

These results do **not** change the target status table above. Real production
schema compatibility and authenticated acceptance remain blocked/unverified
until the separately approved operation is performed.
