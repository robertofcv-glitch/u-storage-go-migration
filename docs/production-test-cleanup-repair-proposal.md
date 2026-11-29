# Production test-cleanup prerequisite repair proposal

**Status: managed-development tables prepared; production rollout remains blocked.**

**Owner-approved scope change (2026-11-29):** finish this task as tested release
preparation for the normal task merge. Actual production schema readiness,
installation approval/execution and live superadmin preview are deferred,
explicitly unfinished work. This avoids the earlier main-chat handoff and does
not represent production activation or deletion approval.

The owner approved preparing this proposal and then implementing/testing it in
isolation. Database mutations and test deletions occurred only in disposable
synthetic databases during that phase. The owner subsequently approved
development prerequisite preparation and a guided production-package handoff.
The seven approved empty tables have now been created in this task's managed
development target (not independently proven in a separate main workspace);
their original payment/role guards were not changed. Production remains
unchanged. No real provider calls, real opportunity cleanup or publication were
performed.

The concrete next steps are in the
[guided installation walkthrough](production-test-cleanup-walkthrough.md).
Its console package and startup-isolation safeguard passed forty reported
isolated tests. The package is not safe to run before the reviewed main-source
and structural schema-release prerequisites are met.

## Target and approval boundary

The intended target is this project's **Replit-managed production database**,
reported as `neondb` with role `neondb_owner` by the production read-only
inspection. Deployment metadata reports the published site as
<https://u-storage-go.com.mx>. A database name alone is not a unique target:
before any installation, the operator must bind the approved connection to this
project's production environment and recheck the catalog evidence below.
Never request a connection string or credentials in chat.

Managed development is a separate parity target. The loopback launch preview
and disposable test databases are not substitutes for either target.

The approval authorizes developing and rehearsing a narrowly scoped repair in
disposable databases. It does **not** authorize:

- Installing any production object or changing production records.
- Deleting an opportunity, user, company, receipt, audit or provider identity.
- Making a payment, refund, provider request or outbound message.
- Publishing this fork or changing commercial/operational feature activation.
- Disabling triggers, changing ownership, weakening financial protections,
  backfilling history or silently replacing an unexpected contract.

## Initial read-only evidence, before development table preparation

These are the original 2026-11-26 observations, not current development
readiness guarantees. The seven tables were subsequently prepared only in the
task-development target. Production was rechecked on 2026-11-29 and still
lacked all seven tables and the cleanup contract.

| Check | Managed production | Managed development |
| --- | --- | --- |
| Exact retained-history readiness query from `historyRetention.ts` | Pass | Pass |
| Current-role authority lock function | Present | Missing |
| Current-role readiness contract | Present; returns true | Missing |
| Commercial write guard | Present | Present |
| New test-cleanup readiness/relations functions | Both absent | Not established by this inspection |
| Five required cleanup tables listed below | All absent | All absent |
| Two supporting personnel tables listed below | Both absent | Both absent |

Required cleanup tables that were missing on both inspected targets:

- `service_confirmations`
- `service_allocations`
- `service_allocation_receipts`
- `service_vehicle_requests`
- `quote_vehicle_selections`

The related `personnel_operational_profiles` and `personnel_credential_decisions`
tables from the service-first allocation migration are also absent. Their
inclusion needs explicit dependency review; do not install the entire allocation
feature merely to satisfy a cleanup check.

`quote_calculations` is also absent on both targets, but the current report
explicitly treats that relation as optional. Do not classify it as a required
repair or create it just to eliminate a catalog difference.

### Missing or mismatched guard prerequisites

Hashes below are PostgreSQL `md5(prosrc)`, the same representation used by the
existing installer. They identify reviewed bodies, not cryptographic approval
tokens.

| Function | Production | Managed development | Reviewed source |
| --- | --- | --- | --- |
| `guard_sourcing_packet()` | Missing | Expected body | `0064_direct_sourcing.sql` |
| `guard_sourcing_round()` | Missing | Expected body | `0065_sourcing_bidding.sql` |
| `guard_round_bid()` | Missing | Expected body | `0065_sourcing_bidding.sql` |
| `protect_service_confirmation_intent()` | Missing | Missing | `0059_paid_service_handoff.sql` |
| `retain_service_allocation_evidence()` | Missing | Missing | `0084_service_first_allocation.sql` |
| `invalidate_service_preparation(character varying,text,text)` | Missing | Expected body | `0062_service_execution.sql` |
| `guard_quote_receipt()` | Known earlier body; not accepted by cleanup installer | Different body; not accepted by cleanup installer | See receipt analysis below |

Seven guard preimages checked against the twelve-entry allowlist in
`0090_production_test_cleanup.sql` matched on both targets. Managed development
also matched the three sourcing bodies that were absent from production.

Production trigger inspection additionally found none of the sourcing bid/round/
packet bindings, confirmation-intent binding or allocation-evidence bindings on
their named target relations. Installing only function names is insufficient:
enabled trigger definitions and their intended tables must be checked too.

### Receipt analysis: preserve the existing financial policy

Production's receipt body is `24d746b8fef3dd64c098be54132a2825`. A read-only
comparison proved it exactly equals the receipt definition in
`0021_toku_payments.sql` after the bounded current-role permission replacement
from `0077_current_platform_role_guards.sql`.

The deployed body retains authenticated-webhook payment authority, current human
finance permission, immutable verified receipts, timing/currency/revision checks,
and duplicate/excess-payment protection. It has neither the historical-payment
branch nor the Toku API recovery branch.

The cleanup installer previously accepted only
`0d6e3d9c25a3e9e9fdb0e740d4c5d313`. Its existing fixture
replays both `0086_sent_quote_settlement.sql` and
`0089_toku_api_recovery_guard.sql` before installation. Replaying those files
against production would introduce additional payment acceptance behavior, not
just restore missing cleanup safeguards.

Managed development has receipt body `9e4cd40a38278f88dff0d2d3e22d4728`; its
body exactly matches the original receipt definition in
`0021_toku_payments.sql`, before the current-role permission replacement.
Read-only inspection also found legacy administrator predicates in its refund,
closure, additional-charge, commercial-write and unresolved-initialization
guards. It is an older authority chain, not merely a missing role marker.
Do not overwrite it or accept its receipt hash as current authority. Review the
whole existing current-role upgrade separately, including its grant side effects.

## Implemented isolated repair

`server/testSupport/testCleanupPrerequisiteRepair.ts` now:

- Requires the private isolated-runner manifest and checks the supplied
  connection's actual database, database role, loopback address and port.
- Refuses absent structural prerequisites instead of creating tables.
- Requires retained-history and current-role readiness.
- Extracts only six exact, hash-pinned function bodies from reviewed migrations
  and restores six precisely named trigger bindings. Both personnel credential
  history and allocation receipts retain their original append-only protection.
- Refuses unknown function bodies, wrong/disabled trigger bindings, unknown
  receipt policy and existing cleanup contracts instead of overwriting them.
- Uses the cleanup install advisory lock, bounded timeouts and one transaction.
- Does not replay migrations, install role grants or touch the receipt body.

This helper is rehearsal-only. It cannot be used on production without replacing
its isolation-only entry point through a separately reviewed, authorized path.
It has no application route, startup hook, connection URL or production runner.

The application source changes are limited to:

- Supporting both exact reviewed receipt predecessors in `0090`, wrapping the
  existing body rather than installing historical settlement or API recovery.
- Requiring current-role readiness when installing and checking cleanup.
- Refusing partial cleanup functions/triggers even when the relations registry
  is absent.
- Including required relation presence in the generated cleanup readiness check;
  an absent required table rolls the whole installation back.

The existing ORM source already declares all seven missing tables, and the
isolated runner creates them from the schema export. No new ORM model is needed.
That does **not** establish managed-development parity or full SQL-migration
constraint parity: the allocation ORM sidecars deliberately omit references
present in `0084`. A production structural release must review the complete
diff and relevant constraints, not blindly replay that file.

The focused rehearsal passes sixteen reported tests. It proves the known
production receipt body changes only by the existing cleanup exception, and that
the retained-history and current-role checks still pass. It also proves:

- Guarded sent-quote previews are actionable only for a non-impersonating
  superadmin.
- Historical synthetic generated-attestation receipts can be removed through
  the normal exact-target confirmation, while ordinary receipt deletion and
  external/uncertain receipt cleanup stay blocked.
- The newer application `mark_paid` command remains unavailable without its
  independent settlement prerequisite. This failure is expected and is asserted
  by the test; the repair neither installs nor bypasses that prerequisite.

Synthetic historical receipts are inserted through the actual receipt/finance
guards to reproduce already-saved evidence. They are not presented as records
generated by today's blocked application command. No live account, provider
transaction or signed-in production session is involved.

### Effects requiring review before any real installation

Restoring these bindings is not behavior-neutral for other writers:

- Bid writes must use an authorized, current open round before its deadline;
  historical bid edits/deletes become blocked.
- Sourcing proposal packets, terms, responses and selected-winner evidence gain
  their reviewed immutability protections.
- Service confirmation history, personnel credential decisions and allocation
  command receipts cannot be freely updated or deleted.
- The preparation-invalidation function is restored without adding the wider
  resource/calendar invalidation trigger chain. This repair does not establish
  full service-execution or staffing readiness.

The synthetic rehearsal validates the cleanup dependency subset, not permission
to enable any of those complete features on a live platform.

## Proposed repair scope

1. **Prepare structural parity through the supported schema flow.** Review the
   existing ORM definitions and the missing tables' complete columns, indexes,
   checks and foreign keys. Determine whether the two personnel tables are
   necessary dependencies. Prepare the additive managed-development changes
   for review; do not replay historical migrations wholesale, rename unrelated
   tables, copy data or drop retained history.
2. **Prepare a guard-only repair separately from table changes.** Extract the
   exact required definitions and trigger bindings from the cited sources.
   Inspect their dependencies and side effects, including ordinary bid writes
   and service-preparation invalidation. Pin expected absence or the exact known
   predecessor for every changed object. Unknown bodies or bindings must stop
   the repair. Do not introduce sourcing launch flags, staffing activation,
   historical service approvals or role allocations.
3. **Keep the production receipt policy unchanged.** Recommended compatibility
   approach: review and test support for the exact known production predecessor
   in the cleanup installer, preserving its body except for the existing narrow
   cleanup exception. Retain support for the currently reviewed later body.
   This compatibility change is implemented and rehearsed in isolation, but
   **production installation is not approved**. Do not accept arbitrary hashes
   or remove the allowlist.
4. **Resolve managed-development role/receipt differences separately.** Compare
   their full bodies with the current reviewed role chain. Do not treat the
   production role-contract pass as evidence that development is ready, or
   invoke an installer that also performs role grants without separate approval.
5. **Rehearse the complete contract in isolated databases.** Reproduce the
   observed production predecessor, its missing tables/guards, and the older
   development state without copying customer data. Prove atomic rollback on
   missing dependencies, altered bodies/bindings and lock contention. Verify
   existing finance, retained-history and current-role contracts before and
   after the existing cleanup installer runs.

Do not change the fail-closed UI or installer to make these prerequisites appear
ready. The existing installer remains explicit, advisory-locked, timeout-bounded
and transactional.

## Installation and release gates

This draft does not supply an executable production repair. The final reviewed
package must enumerate every object, expected predecessor, postcondition and
target; a generic “run all migrations” approval is insufficient.

1. Review the exact repair source and disposable rehearsal results.
2. Obtain separate approval for managed-development parity changes.
3. Obtain explicit approval naming this project's production target and the
   exact guard repair/installation package, with **no deletion authorization**.
4. Use Publish for approved table/column/index/constraint changes after merge.
   Functions and triggers are not copied by Publish. If new tables are needed,
   this structural release must precede binding triggers to them.
5. Apply the separately approved guard-only package through an authorized
   operator, then invoke `installProductionTestCleanup(client)` on the approved
   connection. Use its existing atomic advisory lock and final readiness check;
   never disable original guards or silently reinstall a drifted contract.
6. Independently verify cleanup, retained-history and current-role readiness on
   the actual production target, including enabled trigger bindings. Recheck
   managed-development parity so a later Publish cannot undo required schema.
7. Release the merged application source through the owner's normal publishing
   process. This task agent must not publish the fork. A table-preparation
   release and a subsequent application release may be necessary; an unchanged
   republish does not install missing custom SQL objects.
8. Verify a real, non-impersonating superadmin can open an actionable
   production-test cleanup preview. Do not create or inspect a specific real
   opportunity through the cleanup report without separate exact-target
   approval. Synthetic browser fixtures do not establish this live-session
   result. Leave the final destructive confirmation untouched.

The owner is not expected to run queries. Production inspection is read-only in
this agent environment; direct production installation and signed-in production
testing are **not available merely because this proposal is approved**. If no
authorized operator path is available, leave rollout blocked and name that
limitation rather than requesting credentials, adding unapproved startup DDL or
claiming that Publish installed the functions.

## Verification required for the eventual implementation

- `npm run check`
- `npm run test:production-test-cleanup`
- Focused regressions for any changed finance, sourcing, service-allocation or
  current-role contracts, not the full platform suite.
- Real production read-only catalog checks after installation.
- Separately approved non-impersonating superadmin preview on the published app.

### Earlier isolated implementation verification results

- `npm run check`: passed, including the platform-dropdown audit.
- `npm run test:production-test-cleanup`: 11 of 12 files passed; 207 reported
  tests passed and three failed. The cleanup integration/browser files, new
  sixteen-test repair rehearsal and Toku tests all passed.
- The three failures are in `server/services/quoteFinance.db.test.ts`:
  - `successful paid service closes once with immutable identity, actor, audit and feedback; not twice as a sale`
  - `finish racing cancellation cannot produce two outcomes or unsupported credit`
  - `additive outcome guards are retryable and financial reversals preserve actual performance`
- An unchanged-source worktree, using the same dependency installation and
  local font assets, reproduced exactly those three failures: 93 of 96 finance
  tests passed. Their shared service-start fixture still calls retired
  `approve_operations` / `approve_cx` commands. Current service preparation
  deliberately requires subsection reviews and final preparation instead.
  At that stage neither the service rules nor those fixtures had been changed.
- `git diff --check`: passed.
- The existing preview workflow restarted and its public homepage rendered.
  Its previously documented current-role/manual-loss prerequisite warnings
  remain; the startup check is not a clean signed-in or production verification.

### Final preparation verification (2026-11-29)

After synchronizing this task with the latest main source, the complete
`npm run test:production-test-cleanup` passed: **13 files / 219 reported tests**,
with no failures or restored data. The rebased `npm run check` and final
`git diff --check` also passed. The console-package SHA-256 remains the one
recorded in the walkthrough.

Earlier batches exposed three stale finance-fixture failures. That fixture was
aligned with the existing application: enter preparation, explicitly review
all six sections, complete preparation and use the already-reviewed subsection
physical-completion guard. Its retry test reapplies that guard after the older
outcome migrations as well. A targeted **96/96** finance rerun passed before
the final clean, fully rebased scoped run.

No production guard, staffing rule, role grant or financial policy was changed
to make these tests pass. The fixture also asserts that new services cannot use
the retired approval API, cannot depart before subsection completion and do not
manufacture legacy team approvals.

These results establish release preparation only. Actual main-development
parity, production structural diff review, installation approval/execution,
live readiness and the published-session superadmin preview remain gated work.
