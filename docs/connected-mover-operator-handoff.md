# Production repair operator handoff

Prepared 2026-11-10 · u-Storage Go · Quote review and Mover personnel

## Status and authorization

This is a review and coordination packet, not an executable installation script or authorization to change production. The owner selected an operator handoff and approved development preparation only. Obtain separate approval for the exact production target, structural diff, manual protection installation and maintenance window before proceeding.

- Published application: https://u-storage-go.com.mx
- Intended managed production database: neondb. Confirm its association with the serving application before any write; its name alone is not sufficient.
- Managed development database: heliumdb. The latest main-workspace repair passed catalog, preservation and focused test checks.
- The running preview is a separate rehearsal database. Do not use its appearance as production acceptance.
- The Agent can inspect production read-only; the authorized operator performs manual console changes. The application normally writes according to its permissions and business rules.
- No production installation or publication was performed to prepare this handoff.

## Operator responsibilities before scheduling

1. Confirm authorized access to the production database through Replit's Database SQL console and its editing control. Do not use development credentials or attempt to bypass the Agent's read-only channel.
2. Establish a production recovery point and a documented restore procedure with the appropriate operator. The encrypted development backup is not a production backup. Record what recovery was verified; archive inspection alone is not a full restore rehearsal.
3. Refresh the production catalog and retained-data evidence. Compare actual definitions, not just object names, and capture privacy-safe counts and canonical row digests without copying customer data into the handoff.
4. Refresh the Publish comparison against main managed development. Review every statement with the Agent; stop on unexpected changes, even if they are additive.
5. Agree how affected personnel, allocation and service-booking writes will be prevented during the structural/protection transition, including background or payment-triggered writes. If this cannot be guaranteed through a reviewed operational procedure, stop before publishing. Do not independently change global outbound settings.
6. Obtain owner approval naming the production target, exact change set, SQL source digests, responsible operator, recovery point, write-control procedure, expected lock window and stop conditions.

## Structural scope: Publish only

The last inspected diff contained only these additions; refresh it before rollout.

- Fourteen columns: partner_crews.identity_kind, phone, email, license_class, license_expires_on, operational_notes, weekly_hours and account_binding_id; crew_availability_windows.removed_at; assignment_crews.vehicle_id and source; dispatch_assignments.sourcing_commitment_id; partner_company_memberships.personnel_id; operational_services.service_number.
- Two initially empty tables: personnel_allocations and personnel_events, with the reviewed primary keys, foreign keys and CHECK constraints.
- Four indexes: personnel_allocations_person_time, uq_partner_individual_account, uq_partner_pending_personnel and operational_services_service_number_unique.
- Supporting foreign keys on existing relations: fk_partner_membership_personnel and assignment_crews_vehicle_id_fkey.
- Numbering sequence: operational_service_number_seq.

Use Replit Publish for managed structural changes. Do not run production schema-push commands or introduce a custom production migration, startup repair or deployment-build hook. Do not select a development-data overwrite, accept an unexplained rename, or approve dropped/replaced retained structures.

## Manual protection scope: seven functions and triggers

All functions below take no arguments and return trigger. All listed triggers are row-level BEFORE triggers, enabled for ordinary application writes, with no WHEN filter or trigger arguments. Preserve the exact reviewed function bodies and attachments.

| Function | Trigger | Table | Events | Reviewed source |
| --- | --- | --- | --- | --- |
| personnel_owner_guard | personnel_owner_guard | partner_crews | UPDATE | 0060 |
| personnel_history_guard | personnel_history_guard | personnel_events | UPDATE | 0060 |
| personnel_window_guard | personnel_window_guard | crew_availability_windows | INSERT, UPDATE | 0060 |
| personnel_allocation_guard | personnel_allocation_guard | personnel_allocations | INSERT, UPDATE | 0060 |
| guard_partner_personnel_identity | trg_partner_personnel_identity | partner_crews | INSERT, UPDATE | 0061 |
| guard_partner_membership_identity | trg_partner_membership_identity | partner_company_memberships | INSERT, UPDATE | 0061 |
| allocate_operational_service_number | operational_service_number_guard | operational_services | INSERT, UPDATE | 0081 |

The numbering function uses SECURITY DEFINER and the fixed search path pg_catalog, public. Preserve its reviewed PUBLIC privilege revocation and install it under an appropriate trusted database owner; do not grant broad new application privileges. Preserve the existing generalized company-membership synchronization.

Use only the function definitions and corresponding trigger/privilege statements for the seven selected protections from the reviewed sources. The qualified operator must review the manual selection against the post-Publish catalog before executing it. Do not run the full migration files wholesale:

- 0060 also changes partner-document fields, targeting and indexes; those changes are excluded.
- 0061 includes structural additions already owned by Publish; verify them instead of replaying unrelated steps.
- 0081 includes numbering alignment and structural operations; no historical numbering or sequence reset is authorized. If existing numbered services or sequence state conflict with the reviewed expectations, stop for a separate reconciliation review.

This packet intentionally contains no runnable production SQL. The reviewed definitions already exist in the repository; an operator must inspect those exact sources and the current target.

## Reviewed source fingerprints

Compare the complete source file digests before selecting definitions. Any mismatch requires review, not automatic installation.

- migrations/0060_operational_personnel.sql — SHA-256 8cb6a38c7653fd1e4e60671c4f9d259c5ecd8818d201b7a6da6c8beed7975549
- migrations/0061_partner_team_access.sql — SHA-256 eedde9079c02bcbc9c2ae32f70ddf269c87652ad948f2e3aba9bb78d0a4fd6ff
- migrations/0081_operational_service_numbers.sql — SHA-256 032f81da39d26dd8d5521185339fb17c0264916d76722db37a67ab0833d59f5f

The bounded development rehearsal/preparation used statement digest 5b307a0136e08d171f6867bed7aa2364203f6111cd3d0049d09636c9daf8715b. That includes structural statements and is not the digest of a production manual-install script.

## Coordinated execution order

1. Record approval, recovery evidence, target verification and fresh before-state comparisons. Activate the approved protection against affected writes; do not create test business records.
2. The owner publishes the reviewed main application with only the approved structural changes. Verify the actual production tables, columns, indexes, sequence and validated constraints before proceeding.
3. The authorized operator installs the reviewed seven protections through the production SQL console as one bounded transaction. The development rehearsal used a five-second lock timeout and a 30-second per-statement timeout; the operator must review and agree production lock limits before starting.
4. On transaction failure, roll back the complete manual installation and stop. Reinspect actual definitions before any retry; do not assume IF NOT EXISTS establishes parity, and do not replace an unexpected existing function blindly.
5. Independently compare exact function bodies, table/event attachments, enablement, trigger conditions, security settings and constraints on production. The Agent can assist with this read-only verification.
6. Compare retained counts and canonical row digests, excluding only newly added columns on each affected relation. Confirm no historical service numbers, company/person/account bindings, booked rosters, reservations, offers or commercial terms were rewritten.
7. Perform the signed-in read-only acceptance below before declaring recovery. Resume affected operations only after the reviewed protections and preservation checks pass.

## Stop and recovery conditions

- Stop for the wrong or unverified target, missing recovery point, unexpected Publish statements, unavailable operator authority, or inability to protect the partial-install window.
- Stop for unexpected object definitions, duplicate individual-account bindings, orphan relationships, invalid availability intervals, conflicting allocations, unvalidated constraints or a missing required dependency.
- Stop for lock/statement timeouts, a changed source digest, disabled/wrongly attached triggers, security-setting differences or changed retained-record evidence.
- Before commit, roll back the transaction. After structural publication or a committed install, do not drop new columns/tables, delete history, reset sequences, disable protections or overwrite production with development data to undo the repair.
- If recovery is needed after commit, keep affected operations unavailable and use the separately approved recovery procedure. Re-publication is not a substitute for a failed protection installation.

## Signed-in acceptance: no business writes

- Admin: open an existing quote in En revisión. Confirm existing details, offers and commitments load without the missing-service-number setup warning. Verify controls still respect normal permissions and commercial prerequisites; do not prepare/send offers or request/confirm payments.
- Mover: open Personal operativo, Disponibilidad and Asignación a unidades for an existing authorized company. Confirm the correct resources/schedules load, restricted users retain their limits and changing authorized company context does not expose another company's data.
- Services: inspect existing work when available and compare its originating quote, frozen offer, service identity and assigned resources across admin and partner views. Historical unnumbered work must remain unnumbered. An empty production service table makes this check unverified, not passed.
- Do not create people, change availability, allocate vehicles, accept jobs, book services, send messages or alter real permissions as tests. Mutating behavior was exercised with isolated synthetic data, not production customers.
- Record section, status, timestamp and support reference for remaining warnings; omit contacts, document contents, credentials, cookies and tokens.

## Operator completion receipt

Return a concise, non-sensitive record containing:

- Approved target and confirmed serving-application association.
- Operator role, approval reference, maintenance window and recovery-point reference.
- Actual structural diff applied and reviewed source digests.
- Manual transaction outcome; all seven function/trigger parity results.
- Constraint/index/sequence verification and retained-data comparison outcome.
- Read-only En revisión, Mover and Services checks; explicitly list unavailable evidence.
- Whether affected operations were resumed, and any remaining blockers.

Do not include private backup contents, customer records, credentials or session material.

## References

- docs/connected-mover-release.md
- docs/connected-mover-publish-steps.md
- docs/fleet-compatibility-catalog.sql
- server/fleetReadiness.ts
- server/services/quoteReadSchema.ts
- https://docs.replit.com/features/data-and-storage/publish-database-changes
- https://docs.replit.com/features/data-and-storage/work-with-your-data

Replit documents manual SQL-console editing as an advanced workflow. Publish does not copy custom functions or triggers. The operator must review manual changes and production recovery arrangements independently.
