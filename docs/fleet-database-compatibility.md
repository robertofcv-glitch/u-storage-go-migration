# Fleet database compatibility and release handoff

The [unified supply validation packet](mover-supply-verification.md) reconciles
this historical inventory with the later approved vehicle-only development
preparation. It keeps broader fleet, document and release approvals separate.

See [vehicle creation recovery evidence](fleet-vehicle-recovery.md) for the
2026-10-29 target checks, vehicle/document workflow verification and remaining
target-specific approval blockers. This does not supersede the installation
and release boundaries below.

## Status and boundaries — 2026-10-28

**Source/readiness repair and isolated rehearsal only. Not a production repair.**
No real target received DDL or data changes. No writes, outbound services, roles,
company approvals, resource reservations, account bindings or launch flags were
enabled. Existing migrations and schema declarations remain the source of truth;
there is no new migration runner or startup/deploy hook.

| Target | Evidence | Preparation |
| --- | --- | --- |
| Managed workspace development (restored source) | Fresh authorized read-only catalog, saved in `fleet-compatibility-development-catalog.json` | Not authorized; not changed |
| Isolated test databases | Fresh ORM export, downgraded to the observed fleet/personnel shape; retained synthetic relationships | Reviewed additive subset rehearsed twice |
| Launch preview | Separate private target; not used as evidence about workspace or production | Not changed |
| Production | Fresh authorized read-only catalog, saved in `fleet-compatibility-production-catalog.json` | Not authorized; not changed |

The first production metadata request was rejected for lack of authenticated
access. A retry in the subsequent authenticated conversation succeeded on
2026-10-28. No user-run SQL or uploaded report is needed.
The fresh production and workspace inventories have identical table presence,
columns (including types/defaults/nullability), indexes and constraints for all
inventoried relations. The isolated fixture therefore matches the verified
fleet/personnel structural gaps on both targets, without copying live records.
It is a production-shaped synthetic fixture, not a production data clone.
Recheck catalogs immediately before any separately approved preparation.

## Fresh production and workspace findings

Each saved catalog includes column types, nullability/defaults, table presence,
all indexes, constraint definitions/validation, enabled triggers, linked function
bodies and the independently named fleet/personnel functions. It contains no
customer/personnel records. Supporting company/team identity dependencies were
included, not just the three originally failing tables.

Verified absent:

| Table | Missing authored prerequisites |
| --- | --- |
| `partner_vehicles` | `make`, `model`, `availability_pattern`, `availability_revision` |
| `partner_crews` | `identity_kind`, `phone`, `email`, `license_class`, `license_expires_on`, `operational_notes`, `weekly_hours`, `account_binding_id` |
| `crew_availability_windows` | `removed_at` |
| `partner_company_memberships` | `personnel_id` (`invitation_expires_at` is already present) |
| `assignment_crews` | `vehicle_id`, `source` |
| `dispatch_assignments` | `sourcing_commitment_id` — additional full-row calendar dependency |
| Entire tables | `vehicle_schedule_events`, `personnel_allocations`, `personnel_events` |

All other columns in the authored fleet/calendar read contract were present.
In particular, the assignment/reservation, operating-schedule/exception, truck
type, company, account and operational-service tables exist. The calendar only
projects service `id` and `assignment_id`; it does not need service execution or
service evidence installation. Full company/resource/assignment selections
remain full authored selections, not silent legacy projections.

Required baseline structure is inventoried in the catalog: resource/company
and member/user FKs; window/resource FKs; assignment/resource links and uniqueness;
reservation/assignment keys; membership company/user/email/token uniqueness and
company/status/user indexes; fleet partner and truck-type indexes; crew/time
indexes. **Do not recreate existing objects or assume object names alone prove
matching definitions.** Compare keys, referenced relation/columns, uniqueness,
partial predicates, validation and trigger enabled status on the actual target.

Also verified absent on both production and workspace development:

- Vehicle-history PK/FK to vehicle and `(vehicle_id, revision)` index, because its
  table is missing.
- Allocation PK, five FKs (company, crew, vehicle, replaced crew, actor), five
  CHECKs (kind, nonblank reason, interval, temporary end and self-replacement),
  and `(crew_id, starts_at, ends_at)` index, because its table is missing.
- Personnel-history PK and FKs to company, crew, assignment and actor.
- Functions/triggers `personnel_allocation_guard`, `personnel_history_guard`,
  `personnel_owner_guard`, `personnel_window_guard`.
- Team `fk_partner_membership_personnel`, `uq_partner_individual_account`,
  `uq_partner_pending_personnel`, functions `guard_partner_personnel_identity`,
  `guard_partner_membership_identity`, and their `trg_partner_*_identity` triggers.
- Document target/version guards and expanded current-target uniqueness. These
  are separate document-review prerequisites, **not required by fleet reads**.

The existing bidirectional generalized/partner membership sync triggers remain
present. Do not replace them with the team identity guards or remove them.

The only catalog difference is an additional `assisted_closed_child_guard`
trigger on workspace `operational_services`, absent in production. It is a
separately gated commercial-history protection, not a fleet/calendar read
prerequisite. This preparation neither installs it nor treats its absence as
permission to change commercial evidence.

Index-definition comparison also found:

- The authored `uq_assignment_crews_assignment_crew` index has an existing
  equivalent `assignment_crews_assignment_id_crew_id_key` unique constraint.
  This is **not** a missing uniqueness prerequisite; do not duplicate it.
- `sourcing_one_active_assignment` is absent with its column. Its predicate is
  only relevant to separately approved sourcing assignments, not read recovery.
- `idx_operational_services_date` is absent. Calendar reads project services by
  assignment ID, not service date; classify this as an unrelated performance
  index, not a reason to install service-execution functionality.
- All cataloged constraints on the inventoried existing tables are validated.

## Minimal additive preparation contract

The following is a statement selection/review manifest, **not an executable
production script**. The rehearsal imports exact definitions from the existing
files through a disposable-target-guarded test helper. No duplicate migration
definitions are introduced.

1. `0058_vehicle_availability.sql`: four vehicle columns, vehicle history table
   and index. Nullable identity/pattern fields remain NULL; revision starts at 0.
   History table stays empty. No inferred availability.
2. `0060_operational_personnel.sql`: only `partner_crews`,
   `crew_availability_windows` and `assignment_crews` additive columns;
   `personnel_allocations`, `personnel_events`, allocation index; the four
   personnel functions and their four guards.
   Retained crews default to **legacy_team**, never individual; weekly hours
   remain NULL, removed timestamps NULL, and assignment source defaults to the
   authored **manual**. Existing roster links remain untouched.
3. `0061_partner_team_access.sql`: only the additive `account_binding_id` column,
   needed by the authored full personnel selection. It remains NULL.
   **Do not install `personnel_id` for read recovery.** That optional team
   linkage remains missing on the observed workspace shape, so its existing
   separate team/write gate stays unavailable. `invitation_expires_at` already
   exists. The personnel listing now uses its own read check rather than the
   unrelated team-linkage gate; mutation routes retain their existing gate.
4. `0064_direct_sourcing.sql`: only the nullable
   `dispatch_assignments.sourcing_commitment_id` column. This is required by
   the actual calendar query, but must not install sourcing tables, launch rows,
   triggers, commitments, invitations or reservations.

The schedule/personnel history tables and guards are safety companions, not
proof that writes are approved. Team-write and document-review guards are
separate prerequisites: do not enable those operations on the strength of the
read contract or the old three-column personnel gate. If another target already
has `personnel_id`, re-evaluate its team gate before approving a preparation:
these missing-field additions must not silently unblock unguarded team writes.
Global read-only protections remain unchanged.

**Excluded:** replay of all of `0060` (document guard/index replacement), all of
`0027_partner_document_library.sql` (includes historical current-document
selection), team account binding/reconciliation, `0061_partner_service_evidence`,
service execution, sourcing/bidding activation and all commercial changes.
Do not install optional tables merely to make fleet readiness green.

### Stop conditions before any authorized preparation

- Confirm target identity independently; workspace, preview and production are
  different. Obtain explicit target-specific development write approval. This
  task did not receive it.
- Inspect all existing column definitions. `IF NOT EXISTS` does not repair a
  wrong type, default, nullability, malformed table or missing constraint.
- Lock/recheck the target during an approved maintenance transaction. Check for
  retained `member_user_id` links before introducing `identity_kind`. With that
  column absent, **any existing non-NULL link requires owner review**. With it
  present, legacy/shared linked crews require review; also review duplicate
  company/account individuals, mismatched company/personnel membership links,
  retired binding conflicts and unverified identity mappings before team guards.
- Check orphan references and duplicate keys before constraints/indexes. Stop;
  never delete history, pick a winning row or infer an individual/account match.
- Validate existing window intervals before introducing interval guards. Do not
  normalize or delete invalid old windows without a separately approved decision.
- If a required preexisting table/constraint differs, stop and request a bounded
  additive proposal; this manifest is not permission to replace it.

## Read behavior and privacy

Feature-local read checks run after existing authorization and inspect catalog
columns, even for a company with zero resources. Fleet reads do not depend on
personnel, and unrelated company setup/authentication behavior is unchanged.
Personnel and calendar dependencies are checked independently. The shared
availability/personnel/calendar services also check their dependencies so
Operations views use the same behavior.

Missing prerequisites return HTTP 503 / `DISPATCH_SCHEMA_UNAVAILABLE`, an
actionable verification message and a random support reference. Diagnostics
allow only authored missing identifiers and a count. Responses/logs never
include SQL text, database diagnostic strings, contacts, HR notes or row data.
The original wrapped SQLSTATE classification still handles races after a
successful readiness check. Permission/connection/timeouts are not mislabeled
as missing schema. No unavailable read becomes a fabricated empty list.

Readiness checks establish **readability**, not identity approval, guard
installation, write readiness, staffing suitability or launch authorization.

## Rehearsal and verification

`server/fleetCompatibility.integration.test.ts` downgrades only disposable
databases to the observed shape and retains synthetic resources, memberships,
windows, accepted assignments, confirmed resource reservations and quote data.
It verifies unavailable responses before preparation, exact authored defaults,
retryability, retained row evidence, no fabricated binding/availability/history,
cross-company access isolation and continued blackout/reservation deductions.
It exercises readiness in a read-only transaction and validates companion
indexes, FKs and enabled guards. An ambiguous legacy account link stops
preparation; no mapping is invented. Missing conditional calendar dependencies
also block an empty firm's calendar. The existing team/write schema gate
remains false after read recovery.

Run:

```sh
npm run check
node scripts/run-isolated-tests.mjs \
  server/fleetCompatibility.integration.test.ts \
  server/services/personnel.db.test.ts \
  server/services/vehicleAvailability.db.test.ts \
  server/services/vehicleAvailability.migration.test.ts \
  server/vehicleAvailability.integration.test.ts \
  server/partnerTeam.integration.test.ts
```

The existing personnel/availability/team suites separately install reviewed
guards and retain business-rule checks for concurrent assignments, immutable
identity, same-company staffing, bookings, schedule conflicts and revoked access.
They are not evidence of installed production guards.

Local result: `npm run check` passed. All six listed isolated test files passed
together in the final run, after the fresh production catalog comparison.
No application validation or staffing rule was relaxed. Existing pg
concurrent-query deprecation warnings remain; no test failed on them.

## Authorized-release and real-session checklist

- [x] Capture fresh authorized read-only production and development
  `fleet-compatibility-catalog.sql` results. Their fleet/personnel structural
  gaps match; reports are saved separately.
- [x] Compare actual production and development structural prerequisites to the
  manifest; the existing isolated rehearsal covers these verified gaps.
- [ ] Before actual preparation, confirm no unreviewed retained identity mapping
  is needed. No actual personnel/account records were changed or inferred.
- [ ] Obtain exact development-target/write approval; rehearse its observed
  deltas if different, then use the existing approved development preparation
  path. **No real development preparation was authorized or performed.**
- [ ] Independently verify all required indexes, constraints, guards/functions
  and retained row counts on that prepared target. Do not treat the isolated
  test database or launch preview as the real development schema.
- [ ] With separate release authorization, review the managed Publish schema
  diff. Only additive reviewed deltas may proceed: no unrelated renames, drops,
  replacements, data overwrite or wholesale migration replay. The project's
  post-merge setup intentionally does **not** apply database changes.
- [ ] Custom functions/triggers may not transfer through the managed schema
  diff. Verify catalog presence and exact definitions independently. If the
  supported release path cannot carry required guards, stop and resolve that
  platform migration path; do not add production scripts, deploy/startup DDL
  or weaken readiness/guards.
- [ ] After the separately authorized release, re-run read-only production
  inventory. Verify serving code revision and actual target, not just migration
  source files. **Not executed here; no publication was authorized.**
- [ ] In real owner/admin sessions with valid existing membership, open
  Flotilla/Vehículos, Personal, Disponibilidad and Calendario. Confirm retained
  assets, windows and commitments; no foreign-company rows. Check Operations
  fleet/calendar with existing staff permissions.
- [ ] Verify revoked/foreign membership remains denied, legacy crews are not
  counted as reviewed individuals, and existing closures/bookings still exclude
  availability. Do not create real assignments or change schedules merely to
  verify read recovery.
- [ ] Check support references/logs for no undefined-column failures, leaked
  payloads or silent empty-list fallbacks. Keep other launch/outbound/write
  approvals disabled.

Signed-in production UI was **not verified**. Source changes, task merge and the
isolated after-report must never be described as production repair.
