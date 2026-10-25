# Shared Servicios contract

This is the authoritative implementation contract for the later service
milestones. Commercial confirmation and operational execution are independent.
Keep the existing quote-linked service ID, assignments, reservations, immutable
commercial snapshot and append-only timeline. Never create a second CX service.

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

Detail exposes additive `lifecycle` metadata: contract version, original raw
stage, projected stage (or null), separate unknown team approvals/closure,
physical timestamp evidence and historical-terminal flag. Existing response
fields remain available. The shared command envelope specifies service ID,
expected version, explicit command, note and evidence reference. Later command
handlers must atomically lock, check the expected version and current team
evidence, invalidate stale approvals after material changes, and append actor
and evidence to the existing timeline. No generic stage PATCH may bypass them.

This milestone does **not** implement those handlers. The old transition route
allows reasoned hold and resume-to-confirmed only, with Operations execution
authority. It rejects all progress/closure, unknown targets, cancellations and
reopening terminal work. UI controls are disabled to match. No override reason,
admin label setting or wildcard can enable unsupported commands.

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

The dedicated compiled-browser mode uses the real routes/components with
synthetic identities and intercepted APIs, including account-context retirement;
it does not bypass app authentication in the preview or claim live-provider
evidence. The unrestricted dashboard suite also exercises unrelated audiences;
the current broad run stops at the client identity-fetch-count assertion before
reaching shared services. Keep that distinction explicit when reporting results.
