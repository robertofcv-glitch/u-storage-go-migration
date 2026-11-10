# Move identity and original agreement

The paid handoff keeps one service UUID and one immutable USG service number.
Current assignment/readiness and financially settled amendments remain separate
from original accepted scope. See [numbered moves](numbered-quote-linked-moves.md)
for the complete source mapping and release checklist.

# Protected operational completion integration

The protected operational completion path is available for commercial integration.
Its operational evidence contract keeps the existing
quote-linked service, paid-sale snapshot, assignment/reservations and timeline.
Commercial integration now closes the previously confirmed quote atomically with
the guarded `perform` command. Reporting retains the original salesperson at
confirmation, not the executing operator; no commission or cancellation-credit
policy is activated.

## Command and read interfaces

`GET /api/admin/services/:serviceId` retains the previous response and adds:

* `preparation.version`: optimistic concurrency version, starting at zero before
  explicit adoption. Relevant source changes also advance it.
* `preparation.teams.operations` and `.cx`: saved items, blockers, current
  fingerprint, approval evidence, validity and invalidation reason. Approval
  evidence retains actor, active role, approval time, revision and evidence ref.
* `preparation.ready`, `departedAt`, `currentIssues`, `nextResponsibleTeam`.
* `physicalCompletion`: immutable successful-performance evidence, or null.

`POST /api/admin/services/:serviceId/commands/:command` accepts the schema in
`shared/servicePreparation.ts`:

```json
{
  "expectedVersion": 4,
  "key": "unique-stable-retry-key",
  "evidenceReference": "review/case/file reference",
  "note": "optional context"
}
```

The command may be repeated in the body but must match the path.

| Command | Active-role capability | Additional input / guards |
| --- | --- | --- |
| `begin_preparation` | Operations prepare | Paid, verified, newly confirmed service only |
| `edit_operations` | Operations prepare | `items` containing only Operations-owned evidence |
| `edit_cx` | CX prepare | `items` containing only CX-owned evidence; may begin preparation directly |
| `approve_operations` | Operations prepare | Explicit evidence ref; current schedule, accepted eligible Mover, actual eligible fleet/personnel reservations and all Operations evidence |
| `approve_cx` | CX prepare | Explicit evidence ref; current contact, scope, addresses, applicable permissions, arrival/preparation communication and special requirements |
| `depart` | Operations execute | Both current approvals, all prerequisites and `ready_for_service` |
| `start` | Operations execute | Both current approvals, all prerequisites and actual recorded departure |
| `perform` | Operations execute | Both current approvals, all prerequisites, actual recorded start, evidence ref, explicit `outstandingItems` and `incidents` arrays (empty means none) |

Evidence items use `{status, reference, justification?}`. Missing evidence and
`blocked` remain blockers. Justification is mandatory for non-confirmed states.
Not-applicable is permitted only for equipment, maneuvers, access/permissions
and special requirements; explicit handoff only for special requirements.
A handoff must identify its responsible team/case in the saved justification
and reference. Ordinary checklist ticks and resource/payment state are never
team approval commands.

Approval identity is bound to relevant facts, not every quote update. Contact
and arrival-communication edits affect CX; resource/equipment edits affect
Operations; scope, addresses, access, special requirements and authoritative
schedule affect both. Unrelated internal notes, owner changes, cosmetic resource
labels and legacy checklist ticks do not approve or invalidate either team.
Invalidated evidence is retained, not deleted; changing a fact back does not
restore an invalidated approval. Material changes after departure raise issues
without rewriting departure, start or completion history.

Each new command resolves and locks the current actor/role policy and the
quote/service identity, then rechecks source evidence and preparation version.
Finance or quote-management access cannot execute services. A combined role can
record two separate approvals; wildcard access cannot supply missing evidence.
Successful retries return the original result without duplicate timeline,
completion or feedback records. Replays still require current actor authority.

## Commercial integration point

`service_physical_completions` is the stable transactional integration record:

* immutable `id`, unique `serviceId` and unique `quoteId`;
* server-recorded `completedAt`, executing `actorId`, `evidenceReference`;
* explicit outstanding-items and incident lists.

The row, `service_performed` stage, physical timestamps, `service.perform`
timeline entry, feedback-request record, commercial completion evidence,
confirmed-quote closure and idempotency receipt commit together.
The completion ID is the commercial integration's deduplication identity.
`actorId` identifies the executing operator, **not the salesperson**.

Commercial integration acquires the same
`pg_advisory_xact_lock(hashtextextended('quote:' || quoteId, 0))`, reread the
locked quote/service/completion, and consumes physical performance exactly
once when closing the confirmed linked quote and establishing salesperson
credit. The completion handler is called inside the original execution
transaction, after physical-stage persistence and before its receipt commits.
Read projections cross-check physical/commercial actor, identity, time and
evidence; inconsistent history remains review-needed. Do not create another service
or infer success from a legacy stage/timestamp. Do not make administrative CX
closure a condition for commercial recognition of successful performance.

Existing policy-governed cancellation uses that same quote lock and rereads
service state. Started/performed work requires the existing claims exception,
not ordinary cancellation; cancelled services reject execution. Immutable
completion/terminal guards prevent ordinary reopening.

Feedback is a recorded request using the existing table/event, **not delivery**.
Its timeline metadata explicitly says `deliveryStatus: suppressed`. This path
does not call providers or activate outbound traffic.

## Migration and rollout prerequisites

Review/apply `migrations/0062_service_execution.sql` through the approved schema
rollout before running this code against a target database. ORM table export
alone is insufficient: this migration also installs durable relevant-change
invalidation and immutable completion/terminal guards. Tests explicitly install
the SQL on a disposable database. The verified local rehearsal launcher also
applies it only to its marker-checked loopback database.

The additive tables are `service_preparations`, `service_execution_receipts` and
`service_physical_completions`; all are excluded from clean-data setup exports.
No historical record is adopted or backfilled; no role is widened. Review
Operations/CX active-role grants separately using the foundation's grant-diff
policy. Source databases, production grants and deployment are not changed.
Legacy execution/terminal records need separately approved reconciliation.

## Verification and remaining work

Focused local checks:

* `npm run check`
* `npm run build`
* `node scripts/run-isolated-tests.mjs server/services/serviceExecution.db.test.ts server/servicePreparation.browser.test.ts server/sharedServiceAccess.integration.test.ts server/services/serviceOperations.db.test.ts server/services/quoteFinance.db.test.ts server/services/dispatchService.integration.test.ts shared/serviceLifecycle.test.ts shared/workflowStages.test.ts`
* `NAV_SERVICES_ONLY=1 node --import tsx --test server/dashboardNavigation.browser.test.ts`

Database tests exercise real finance confirmation and resource reservations,
dual approvals, active-role denial/revocation, stale versions/approvals, relevant
versus unrelated edits, resource loss, ordered execution, missing evidence,
idempotency, cancellation serialization and legacy terminal protection. Rendered
tests use the actual controls in ES/EN with synthetic APIs, desktop/mobile views
and permission boundaries; they do not claim real signed-in provider evidence.

Still outside this prerequisite: seven-day work queues, 48/24-hour warnings,
final Customer Care follow-up/issue-resolution closure commands, final workspace
design, partner-portal execution, commercial recognition/reporting/credit policy,
live customer messaging/refunds, production rollout and historical reconciliation.
