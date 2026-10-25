# Partner active jobs and execution

## Policy and integration boundary

This workspace is a partner projection of the existing `operational_services`
record, not a booking system. It retains service, assignment, fleet/personnel
reservation and shared timeline identities. Commercial confirmation and accepted
dispatch are independent prerequisites for **active** partner work.

The owner has not approved an exact mandatory partner checklist or direct
partner stage-changing authority. Consequently:

* Operations may publish service-specific **nonblocking** partner checks.
  Draft/active is visibility/applicability, not legal approval or a hard gate.
  Descriptions, applicability, bilingual titles and partner ownership are explicit.
* Partners may report check status, justified non-applicability/blockers, readiness,
  departure, arrival, loading/start, transport, unloading, physical completion,
  incidents and corrections. Occurrence times are explicit user reports.
* Operations may acknowledge/reject reports, or resolve operational incidents.
  Review notes and repeated/corrected decisions remain in history.
* No partner command or report review changes a canonical service stage.
  Readiness submissions do not substitute for Operations **or** CX approval.
  Shared future-stage commands remain disabled by `shared/serviceLifecycle.ts`.
* Completion reports do not confirm Operations completion, close CX obligations,
  release reservations, confirm payments or settle partner compensation.
* Suggestions (vehicle/crew, equipment/materials, reviewed route/access) are not
  required legal certifications. Only Operations configuration publishes a check.

Do not enable mandatory checks or selected direct partner commands without a
separately approved policy and transactional shared-lifecycle implementation.
No new permissions, user accounts, outbound work or production activation is
authorized here.

## Read and historical access

`GET /api/partner/services?view=active|history` returns category counts and a strict
job projection. Active jobs require a commercially confirmed quote and the
service's **current accepted assignment** to the active company. Paid but
unassigned services, proposed assignments and accepted pre-sale work are not jobs.

`/mover/dashboard/jobs/:serviceId` and
`GET /api/partner/services/:serviceId` use the same service ID as Servicios.
The scope projection includes selected frozen inventory, storage, reviewed access,
ancillary quantities and customer instructions, not an administrative quote.
Vehicle/personnel identities come from the current assignment. Historical
compatibility is explicit; missing historical approvals/times are not invented.
Unclassified stages remain unclassified.

History is an explicit, minimal read of a terminal service whose assignment still
belongs to the company. A current cancelled assignment is permitted for terminal
history because the existing financial cancellation flow marks assignments
cancelled. History omits detailed scope and permits **no** writes or uploads.
Replacement or removal of that current assignment revokes the old company's job
and evidence URLs; no access is inferred from an old assignment link.

Pending proposals remain in **Solicitudes de asignación**, with existing dispatch
accept/decline controls and permissions. Dispatch projections no longer include
customer prices, raw assignment notes, private fleet records or stale assignment
details after a service is reassigned. No compensation field is authorized.

## Permissions, concurrency and evidence

Active approved/onboarded partner company membership is rechecked for each read,
command and evidence request. Eligible `company:read` members can read.
An explicitly inactive platform Mover profile cannot be revived by an otherwise
active company membership. This rule is shared with the team endpoints and the
dashboard access boundary, and is checked again under role-row locks inside job
and owner-team mutations. As in the existing `requireMover` contract, a current
active platform Mover/admin role retains its existing compatibility exception.
Membership-only accounts that never had a Mover role remain eligible.
Only existing owner/admin/dispatcher `dispatch:manage` roles can report/upload.
Fleet managers and viewers cannot report. Partner membership never grants
platform Operations/CX capabilities.

The existing administrative service detail embeds the partner workspace.
Its API is `/api/admin/services/:serviceId/partner-workspace`, with `/commands`
and `/evidence/:evidenceId` suffixes. Shared service read authority permits reading;
configuration requires `capability:services:operations_prepare`, review requires
`capability:services:operations_execute`. Authority is rechecked using the
caller's active platform role, including when impersonating.

Commands carry an exact-payload request key, expected company, assignment and
service version. The shared quote advisory lock serializes reporting with
dispatch, staffing and financial cancellation. Shared row locks protect current
membership, company/account status, assignment and resource evidence through
commit. Internal role/permission rows are also locked during authorization.
Append-only shared timeline events retain actor, source, occurrence/recording
times, evidence IDs and review decisions.

Material assignment/resource/reservation/scope/configuration fingerprints mark
old preparation evidence and reports stale without erasing history. A stale
report can be rejected with explanation, but cannot be acknowledged or resolved.
Stage/audit versions are separate from material evidence: new reports do not
themselves claim that resources changed. Retrying an already committed command
returns its original committed version, not a later unrelated version.

The UI advances its own baseline after a successful commit, preserves ordinary
failed drafts, and requires explicit reload after external version changes.
Forbidden/not-found/conflicting mutations trigger a fresh scoped read. Identity
and company changes also use the existing dashboard cache/form retirement
boundary. New job queries opt out of the application's infinite-stale default.

Evidence is deliberately separate from company/personnel documents. Uploads
accept only JPEG/PNG up to 1 MiB decoded, validate actual bytes/pixel limits,
strip metadata and re-encode single-frame JPEG. There are at most four references
per report/check and 100 uploaded images per service. Private, bounded bytes use
the project's existing authenticated database-evidence pattern, not public URLs.
Draft images are uploader-only; submitted images are available to currently
authorized service readers. Names are sanitized, downloads are attachment-only
with no-store/nosniff/sandbox headers, and error logs contain no payloads.
No existing staff/company/personnel document is reclassified as shared evidence.

## Verification and rollout

Focused checks:

```sh
npm run check
node --import tsx --test shared/serviceLifecycle.test.ts shared/partnerJobs.test.ts
node scripts/run-isolated-tests.mjs server/partnerJobs.integration.test.ts \
  server/services/dispatchService.integration.test.ts \
  server/services/serviceOperations.db.test.ts \
  server/sharedServiceAccess.integration.test.ts
node --import tsx --test server/partnerJobs.browser.test.ts
```

The additional broad command
`NAV_PARTNERS_ONLY=1 node --import tsx --test server/dashboardNavigation.browser.test.ts`
was attempted separately. It timed out in the existing Operations partner
resource fixture while waiting for `Flota operativa|Operating fleet`
(`server/testSupport/operationsPartnersBrowser.ts`), before reaching the partner
jobs journey. It is not counted as passing coverage. The dedicated new journey,
typecheck and four isolated API/database regression files passed.

The new API/database journey uses disposable synthetic PostgreSQL data, real
routers/authorization and transactional handlers. It checks eligibility, field
denials, financial/team-command injection, restricted check ownership, duplicate
retries, stale versions, bounded evidence, chronology/corrections, review and
incident resolution, membership suspension/revocation, reassignment/cancellation
races, explicit profile revocation (including active owner/admin memberships,
team endpoints and concurrent revocation), minimal terminal history and shared timeline visibility. Existing dispatch
and shared-service checks protect the integration boundaries.

The rendered browser journey loads the real React components and CSS with
synthetic identities and intercepted, shared-state APIs. It checks preparation,
actual-time conversion with explicit browser timezone/offset, report/correction
submission, ordinary failure/retry identity, configuration editing and review,
Spanish mobile layout, read-only/terminal controls, revoked detail and category
empty/history views. This is not proof of real Clerk sessions, production data,
live upload delivery or an approved published rollout.

Before any separately approved rollout:

1. Review/apply the additive `migrations/0061_partner_service_evidence.sql` to the
   intended environment, alongside existing service/company/personnel
   prerequisites. It is idempotent and installs its size bound even when an ORM
   export created the table first. No production migration/backfill was run.
2. Review existing Operations role grants explicitly; startup does not widen stored
   roles. Do not relax fresh-launch/read-only or outbound safeguards.
3. Confirm real owner/dispatcher/viewer and Operations/CX sessions, suspension,
   switching, evidence and reassignment behavior in the approved environment.
4. Keep mandatory policy and direct partner lifecycle authority disabled unless
   separately approved and implemented through the shared lifecycle contract.

Occurrence entry currently makes the browser IANA timezone/offset explicit;
service schedule displays its saved service timezone (unknown stays labeled as
unknown). The broader city-local date/scheduling rollout is a separate downstream
task, not an automatic location inference in this workspace.
