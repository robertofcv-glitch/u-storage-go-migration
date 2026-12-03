# Independent move references

Quote-linked moves use persisted USG service numbers, not quote folios. Historical
unnumbered records stay explicitly historical. See
[numbered moves](numbered-quote-linked-moves.md) for accepted-source mapping,
schema prerequisites and the owner's no-SQL verification checklist.

# Shared Servicios contract

Preparation progression is always outside the six collapsible sections in
Operations and Customer Care. The explicit completion action and its server
seal are separate from physical readiness and actual departure. Factual execution
blockers remain visible while preparing; the partner-report panel's accepted
assignment requirement must not become a six-review completion prerequisite.
See [the workspace checklist](service-preparation-workspace.md#republish-and-click-verification)
for the owner-friendly post-merge verification steps.

**Current preparation policy:** The owner approved the six subsection reviews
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

Confirmado → En preparación → Listo para servicio → En camino → En curso →
Servicio realizado → Cerrado. En pausa is a reasoned operational exception;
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
  Physical completion is not customer follow-up or administrative closure.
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
