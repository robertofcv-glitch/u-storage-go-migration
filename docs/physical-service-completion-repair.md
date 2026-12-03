# Physical service completion: diagnosis and verification

## Production evidence, 2026-12-03

The read-only deployment investigation correlated the supplied request
`af015c14-d624-4132-834a-4da271564d98` and support reference
`c9b611dc-ace9-4f00-892a-64fa07f62200` with the `P0001` failure at
22:16:15.364 UTC and the corresponding 500 response six milliseconds later.
Those logs did **not** retain a guard name or a service identity. They alone
cannot establish the exact rejected statement or historical record.

Independent, read-only production catalog inspection found:

- The physical-evidence insertion guard matched the subsection contract in
  `0092_service_subsection_completion.sql`, not the protocol-2 successor.
- The installed `guard_service_outcome`, `guard_commercial_completion` and
  deferred `check_service_completion_handoff` retained the commercial-outcome
  protections in `0063_commercial_outcomes.sql`. The quote outcome guard also
  retained its later, unrelated review-entry compatibility exception.
- The one currently in-progress service had real start/departure and subsection
  completion evidence, but its quote remained `under_review`, with no commercial
  confirmation timestamp and with administrative-progression/outcome metadata.
  No customer identifiers or evidence text were needed for this inspection.

This current-state evidence is not a historical trace of the incident. It does,
however, establish a sufficient rejection condition independently of the new
handoff workflow.

## Reproduced transaction and repair

The isolated regression creates an administratively scheduled quote through the
existing advisory command, then supplies an original, already-departed historical
subsection fixture. It does not manufacture legacy team approvals.

With the installed production subsection guard, physical evidence insertion
passes. The next service-stage update to `service_performed` raises `P0001` in
**`guard_service_outcome`**, because the quote is not commercially confirmed.
The entire transaction rolls back. Thus the reproduced rejection is at service
progression, not the physical insert or protocol-2 handoff check.

The application previously discovered the commercial requirement too late:
its explicit quote-closure validation ran only after the guarded service update.
It now checks completion-specific commercial eligibility before any completion
write and exposes `completionBlocker` separately from operational `ready`.
An administratively advanced quote receives `SERVICE_CONFIRMATION_REQUIRED`
and a Spanish explanation; it is **not** silently confirmed, marked paid, or
permitted to bypass the database.

Eligible services retain the original atomic sequence: immutable physical
evidence and feedback intent, preparation version, service progression,
commercial recognition and quote history, service history, then execution
receipt. The regression also forces a late commercial-history exception and
checks that all earlier writes roll back, followed by a successful retry and
an identical idempotent replay. The feedback intent remains delivery-suppressed.

The read-only completion capability probe recognizes the exact reviewed legacy,
subsection and protocol-2 guard contracts. It never installs or downgrades a
guard. Protocol-2 services require the successor; older compatible services do
not acquire retrospective approvals or a new preparation workflow.

## Failure feedback and drafts

Command responses use authored classifications for stale data, permissions,
setup, commercial eligibility, readiness, execution order and invalid input.
Unknown database rejections remain unexpected failures, not guessed business
errors. Unexpected responses include a generated support reference; bounded
transaction-step diagnostics share that reference without SQL, error messages,
record IDs, payloads or customer data.

The ES/EN execution form ignores arbitrary server error prose. It keeps evidence,
pending items and incidents after failed saves, shows a selectable/copyable
support reference when provided, and offers **Actualizar estado**. Refresh
preserves the draft even when the preparation version changes. Stale and
uncertain saves require that deliberate refresh before another submission.
Refreshing never submits completion. Identical retries retain their request key.
Draft retention is in-page only, not browser storage or a server-side draft.

## Installation and production limits

**This repair adds no migration and requires no new database installation.**
It changes no approved startup installer, payment authority, agreement snapshot,
CX administrative closure, or provider activation.

The separate existing protocol-2 handoff installation approval remains separate:
the inspected production guard was the subsection predecessor. Republishing
application code alone is not proof that custom functions/triggers were
installed. This work neither installs that successor nor expands the older
startup approval. A missing or drifted completion guard is reported as setup
required.

No live completion, production write, historical backfill or publication was
performed. Isolated proof does not establish a successful production completion.
The public preview renders, but the signed-in production service screen was not
verified with a real session. Preview startup also reported role/loss/correction
safeguard warnings outside this repair's scope; those were not repaired or bypassed.

## Focused verification

Observed on 2026-12-03: typecheck and the dropdown audit passed.
`test:physical-service-completion` passed **82 tests across seven isolated files**
(47 execution/database, 2 failure-feedback, 2 rendered execution, 5 preparation
guard, 2 handoff guard, 1 real-router authorization, and 23 private-logging tests).
Both adjacent rendered workspace checks also passed: **84 tests total across
nine isolated files**, with no failures or restored customer data.

- `npm run check`
- `npm run test:physical-service-completion`
- Bounded adjacent rendered checks:
  `flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs server/servicePreparationWorkspace.browser.test.ts server/serviceWorkspace.browser.test.ts`

The focused suite covers real database transaction rollback and recognition,
legacy team approvals, already-departed subsection completion under the installed
predecessor, protocol-2 completion, current-readiness failures, actual execution
order, active-role revocation, immutable outcomes, cancellation races, duplicate
requests and safe HTTP feedback. Chromium rendered tests cover ES/EN success,
saved state after reload, failed-save draft retention, copyable support references,
stale-version refresh, and permission/setup/eligibility feedback.

Broad preparation/handoff acceptance remains with its existing acceptance work;
this suite targets the completion boundary rather than duplicating that audit.

## Owner checklist after merge and the normal republish

No queries are required.

1. Open **Servicios** with an authorized Operations execution role. Use only an
   explicitly approved test service whose real departure/start are already saved.
2. If the completion panel says the quote lacks verified commercial confirmation,
   stop. Have Commercial/Finance resolve the real quote through their existing
   authorized workflow. Republish and administrative advancement do not replace it.
3. For an eligible in-progress service, enter an evidence reference and the
   actual pending items/incidents, then click **Registrar servicio realizado** once.
4. Confirm **Servicio realizado** and its physical evidence are visible. Reload
   and confirm the same state and evidence remain. The linked quote should show
   its recognized performed outcome; CX administrative closure remains separate.
5. If saving fails, do not reload the whole page or repeatedly click completion.
   Copy the visible support reference if present, use **Actualizar estado**, and
   review the refreshed result. If already saved, do not submit again; otherwise
   resolve the stated requirement before a deliberate retry. The in-page fields
   remain available unless a successful completion has already been loaded.
