# Survey follow-up

The single successful completed destination remains unchanged. Survey responses
are independent: **Terminado · Calificado** requires a recorded overall-service
answer; **Terminado · Sin calificar** means readable survey storage with no such
answer. Unavailable storage is not an unanswered survey. Answering during
**En servicio** never establishes physical completion or Commercial recognition.
Invitation issuance, provider acceptance, prepared WhatsApp sharing and
**Encuesta terminada** are distinct evidence. See [service surveys](service-surveys.md).

## Retired pause and unclassified grouping

`on_hold` / `exception` are read-only compatibility values, not active stages.
Unrecognized or missing values project to `stage: null`, never Confirmado or
Servicio realizado. `normalizeServiceStage` also returns null for these values.
No HTTP command, legacy alias or collection failure can introduce a new pause.
Collection recovery retains its incident, reservation release and assignment
handling without changing the saved service stage.

The sole exceptional exit is the service-record recovery action for an existing
`on_hold` / `exception`. It uses the existing execution permission, quote and
resource locks, current preparation version, readiness calculation and audit.
It does not invent approvals, erase the original pause reason or resume on read.
Departed/started work must still satisfy current execution prerequisites;
unknown values have no recovery shortcut. The timeline records the **actual
calculated destination**, not the legacy `confirmed` recovery request.

All records remain in All services in List and in their dossiers. Kanban has
only current columns, with a separate compatibility-count notice and a link to
List preserving the search and workspace context. Retired bookmarked filters
return to All services in List. Stage presentation preferences discard retired
keys without losing cosmetics for remaining stages or unrelated preferences.

# Independent move references

Quote-linked moves use persisted USG service numbers, not quote folios. Historical
unnumbered records stay explicitly historical. See
[numbered moves](numbered-quote-linked-moves.md) for accepted-source mapping,
schema prerequisites and the owner's no-SQL verification checklist.

# Shared Servicios contract

## Current sequential preparation contract

See [connected acceptance and the owner checklist](preparation-handoff-verification.md)
for isolated journey results and the separate installation/publication boundary.

For newly entered preparation and the next explicit submission of existing CX
preparation, the authoritative flow is:

**Confirmado → Preparación Experiencia del Cliente (`preparing`) →
Preparación Operaciones (`operations_preparing`) → Lista para servicio
(`ready_for_service`) → existing execution stages.**

This explicitly supersedes the single-completion preparation policy below for
protocol 2 only. The deprecated independent legacy team checklists are not an
additional requirement. Existing preparation editing remains shared between
authorized CX and Operations operators; ownership is not a new editing restriction.

* Six CX subsection reviews plus `complete_preparation` submit to Operations.
  They attest neither payment nor fleet readiness. CX submission never makes a
  new-flow service ready automatically.
* Operations saves `review_operations` for contact, route/access,
  inventory/special handling, appointment, allocation/resources and
  adjustments/handoff. Each review retains the real active-role actor, time,
  status, optional note and a source-data fingerprint.
* Appointment and allocation confirmations must echo the current server
  `operationsReview.fingerprints` value. The allocation evidence includes the
  actual assigned vehicles, personnel, reservations and current validations,
  not historical truck attestations or a proposed vehicle.
* `note_operations` appends optional general context. `return_to_cx` requires at
  least one identified section and a nonblank explanation. It retains the prior
  submission, reviews and actors and retires only affected reviews. CX explicitly
  re-reviews those sections and supplies a response with its resubmission.
* Only the current Operations preparation capability authorizes final
  `complete_operations` or return decisions. Combined roles and superadmin must
  take the same attributable explicit actions.
* Final approval requires a current CX submission, all Operations reviews, the
  authoritative appointment/timezone and actual accepted assignment/resource
  readiness in the same transaction. Manual allocation notes alone cannot satisfy
  actual assigned-fleet readiness under this protocol. No review creates holds,
  performs a reservation or substitutes for existing allocation validation.
* Customer/scope edits retire affected CX and Operations evidence. Operational
  appointment or allocation edits require Operations revalidation, not another
  review of unchanged customer information. Optional comments and files are not
  readiness evidence. A requested quote date cannot supersede a working service
  appointment. Past appointments remain valid during historical catch-up.
* Generic transitions and legacy approval commands cannot bypass this protocol.
  Hold/resume restores the required phase, not readiness inferred from CX alone.
  Departure always rechecks live authoritative evidence. The existing narrow
  validated personnel-swap exception preserves the original reviewer and time,
  records the actual command actor and does not authorize a different vehicle.
* Optimistic preparation versions, quote/resource locks and actor/payload-bound
  idempotency receipts apply to every command. Current review projections may be
  replaced, but earlier submissions, returns, notes, responses and actor/time
  evidence remain in handoff history and the append-only service timeline.

### Compatibility and installation

No backfill or retrospective approval is performed. Legacy ready services retain
their ready placement, while departure still checks their actual evidence and
resources. Legacy preparing services adopt protocol 2 on explicit CX submission.
Departed/terminal and ambiguous historical services retain their prior policy;
unknown protocol versions fail closed without disabling unrelated reads.

Protocol 2 uses the existing `working_details` JSON storage, optimistic version,
service identity and receipt/timeline tables. `0099_service_preparation_handoff.sql`
contains reviewed replacements for physical-completion and source invalidation
guards. The additive ORM contract is not proof those guards exist.

`installServiceHandoffGuards` is a separately approved, atomic installer for
exact reviewed predecessors. It verifies prerequisites and refuses routine or
trigger drift; it neither replays migrations nor grants employee permissions.
Build packaging retains all reviewed source files. **The earlier startup install
approval is not expanded:** startup only recognizes an already installed successor
and will not install this protocol. New handoffs return an explicit setup error
until that separate rollout is approved and installed. No owner-run SQL is needed;
this task performs installation tests only in isolated databases.

The sections below describe historical milestones and compatibility contracts.
Any older preparation progression wording is superseded by the protocol above;
later physical execution, cancellation and commercial semantics are unchanged.

Preparation progression is always outside the six collapsible sections in
Operations and Customer Care. The explicit completion action and its server
seal are separate from physical readiness and actual departure. Factual execution
blockers remain visible while preparing; the partner-report panel's accepted
assignment requirement must not become a six-review completion prerequisite.
See [the workspace checklist](service-preparation-workspace.md#republish-and-click-verification)
for the owner-friendly post-merge verification steps.

**Historical single-completion preparation policy:** The owner approved the six subsection reviews
plus one explicit **Finalizar preparación** action in place of the separate
Operations/CX preparation approvals and duplicate evidence checklist described
in the original milestones below. See [the preparation workspace](service-preparation-workspace.md).
This does not relax actual departure/execution prerequisites, role boundaries,
financial truth or immutable physical-completion evidence.

This is the authoritative implementation contract for the later service
milestones. Commercial confirmation and operational execution are independent.
Keep the existing quote-linked service ID, assignments, reservations, immutable
commercial snapshot and append-only timeline. Never create a second CX service.

A proposed five-stage journey with subordinate moving-day steps, and the owner
decisions it depends on, is drafted in
[the service stage approval package](service-stage-approval-package.md). It is
**not approved** and does not change anything in this contract.

## Canonical stages and commands

Historical flow: Confirmado → En preparación → Listo para servicio → En camino → En curso →
Servicio realizado. There is no second successful closing stage. Pause is retired as an operational destination;
cancellation always uses the existing financial authorization/refund path.

* Confirmado means a paid commercially confirmed sale, not assigned or ready.
* Operations or CX may begin preparation at any time. Assignment is evidence
  for preparation, never an approval.
* Operations explicitly approves its resource/operational checklist; CX
  explicitly approves its customer/scope/access checklist. Both current green
  lights are required for ready and departure. Operations authority or a
  superadmin wildcard cannot replace either recorded approval. A person
  explicitly granted both capabilities may record each approval separately.
* Operations records departure, actual start and physical completion.
  Physical completion is not proof of customer follow-up. Follow-up remains
  supporting evidence, not another required completion step.
* CX follows up and closes only after required outstanding issues are resolved.
* Later resume commands must restore a recorded eligible stage and recheck
  prerequisites; dates, assignments, labels and cron jobs cannot do this.

## Dates and urgency (contract only; no scheduler in this milestone)

Use the relevant service city's local timezone, preserving origin/destination
contexts for intercity work. Seven days before service, create internal
preparation work. Preparation may start earlier. Incomplete readiness is amber
at ≤48 hours and red at ≤24 hours, including overdue and short-notice bookings
immediately. Dates change queues and urgency, never physical progress.

## Authorization and reviewed grants

`capability:services:read` is shared. Legacy `module:quotes` retains read-only
compatibility. Service capabilities also allow reading their subject.
Operations gets `operations_prepare` and `operations_execute`; CX gets
`cx_prepare` (including follow-up) and `cx_close`. Role administration exposes
each independently. All strings have the `capability:services:` prefix.
Permissions come from the verified active role, not from all assigned roles;
an explicitly combined custom role can hold both teams' capabilities.
Superadmin retains `*`, but business guards still apply.

Existing checklist fields are segregated: fleet/crew belong to Operations;
contact, addresses, scope, access, date and notes/evidence to CX; pricing/payment
requires Finance. Collection actions keep `module:payments`, and commercial
offers/decisions/handoff retain their quote authority. Checklist completion
does not create a team approval.

Default role policies include the new capabilities for newly initialized roles.
**No stored roles are widened by startup or this milestone.** Before rollout,
review active Operations and CX definitions against their defaults and produce
a per-role grant diff. Preserve custom, inactive and missing definitions;
superadmin must explicitly approve changes using role administration. This is
a permission migration requirement, not approval to grant production access.

## Read and command interfaces

Detail retains additive `lifecycle` metadata and now exposes `preparation` and
`physicalCompletion`. Preparation includes a version, separate team evidence,
explicit approval records, validity/invalidation explanations, blockers,
departure evidence, current issues and the next responsible team. No legacy
checklist field becomes an approval. CX administrative closure remains unknown.

The readiness-gated commands are implemented; see
[the execution integration handoff](service-execution-handoff.md) for the exact
envelope, migration prerequisites and commercial integration point.
`POST /api/admin/services/:id/commands/:command` atomically locks the quote and
service identity, rechecks the active role, verifies the expected preparation
version, validates current authoritative evidence, then records actor/evidence
and an idempotency receipt in the same transaction.

The generic transition route still **cannot** advance or close a service. It
only supports reasoned hold and guarded resume with Operations execution
authority. Holding adopted work invalidates Operations approval. Resume
requires current dual readiness and restores its recorded physical position
(en route/in progress when applicable), rather than erasing real execution.
Legacy hold/resume compatibility never authorizes subsequent historical adoption.
No override reason, label, wildcard or date can enable unsupported commands.

## Historical compatibility (no backfill)

* scheduled / pre_service → preparation evidence only, no team green lights.
* team_assigned / ready → preparation/resource evidence only, never ready.
* finished / completed / post_service → historical physical-work label, with
  timestamps shown only when present. Preserve terminal behavior. Never
  manufacture completion evidence, approvals, feedback resolution or CX closure.
* Unknown stage → unclassified, not inferred confirmed.
* Preserve original raw stages, commercial truth, resources and timeline;
  never automatically reopen or rewrite historical records. Later adoption of
  new canonical persisted stages requires explicit reviewed evidence/migration.

New explicit preparation uses `preparing` / `ready_for_service`; guarded physical
completion persists `service_performed`. Legacy labels remain read-compatible
and terminal records remain terminal. Paid/verified commercial evidence is
required even to establish preparation on a newly confirmed service; ambiguous
authoritative start/timezone blocks approval. No historical backfill runs.

## Navigation and persistence compatibility

Operations and CX use the same routes and API identities. `?workspace=` carries
the originating workspace through list/detail/back, refresh and shareable links.
An unqualified direct link defaults to Operations; invalid contexts fail back
to an available shared workspace deterministically. Authentication retirement
remains controlled by the existing keyed dashboard/auth boundary.

The existing layout table has route as its primary key. Keep that format:
materialize both required Servicios memberships during reconciliation, while
persisting only the Operations row. CX's required entry is pinned and
reconstructed. Other routes retain their customized placement/order and remain
unique. No schema rollout is needed for this compatibility strategy.

## Focused verification

For the completion-specific production diagnosis, eligibility boundary,
guard compatibility and owner click checklist, see
[Physical service completion](physical-service-completion-repair.md).

* `npm run check`
* `node --import tsx --test client/src/lib/workspaceCatalog.test.ts shared/serviceLifecycle.test.ts shared/workflowStages.test.ts`
* `node scripts/run-isolated-tests.mjs server/sharedServiceAccess.integration.test.ts server/platformAdmin.test.ts server/platformRoleReconciliation.test.ts server/services/serviceOperations.db.test.ts server/services/quoteFinance.db.test.ts`
* `NAV_SERVICES_ONLY=1 node --import tsx --test server/dashboardNavigation.browser.test.ts`
* `node scripts/run-isolated-tests.mjs server/services/serviceExecution.db.test.ts server/servicePreparation.browser.test.ts`

The dedicated compiled-browser mode uses the real routes/components with
synthetic identities and intercepted APIs, including account-context retirement;
it does not bypass app authentication in the preview or claim live-provider
evidence. The unrestricted dashboard suite also exercises unrelated audiences;
the current broad run stops at the client identity-fetch-count assertion before
reaching shared services. Keep that distinction explicit when reporting results.
