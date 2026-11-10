# Connected Mover: bounded release and acceptance packet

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
