# Preparation handoff: release and browser verification

## Release boundary

The checked contract is **Confirmado → Preparación Experiencia del Cliente →
Preparación Operaciones → Lista para servicio**. The old two-team approval forms
are historical compatibility evidence, not a second checklist.

**Republishing alone does not install the new handoff guards.** Before testing a
new submission in the published app, the owner must separately approve:

1. The reviewed protocol-2 guard installation in the target environment, performed
   by an engineer using `installServiceHandoffGuards` with the explicit
   `reviewed_service_handoff_v2` approval. It replaces exactly the three reviewed
   function definitions from `0099_service_preparation_handoff.sql`, atomically,
   only over known predecessors. Unknown function/trigger drift must be resolved,
   not overwritten.
2. Publication of the merged release, after the target's additive schema
   prerequisites have been confirmed by the engineer. The needed working-copy
   column is `service_preparations.working_details` from `0091`; the execution,
   receipt, timeline and completion schema/guards come from `0062`, `0063` and
   `0092`. The schema-only rehearsal explicitly declares its predecessors in
   `server/serviceHandoffGuardInstall.integration.test.ts`.

The existing startup installer recognizes an already-installed successor but
does **not** authorize installing protocol 2. Missing setup should produce an
actionable setup error; it must not appear as a successful handoff. The release
includes the reviewed SQL assets under `dist/service-preparation`; packaging is
not installation evidence.

No new employee grant, historical data backfill, provider activation, messaging
or payment operation is implicit. Existing authorized roles suffice. If actual
storage is unavailable, provider activation/transfer needs its own target-specific
approval; do not call an empty dossier proof that files were reviewed.

**Nothing was published or installed in a real environment by this verification.**
The owner does not need SQL, schema editing or a backfill. Ask the engineer to
confirm the separately approved installation, then use the checklist below.

## Republish-and-click checklist

Use one explicitly approved **test service**, linked to its original quote,
with a real accepted test assignment, confirmed vehicle/personnel roster and
current resource readiness. Do not create a second quote, payment ledger or
service to progress the same move. Do not test on a real customer's service.

| Click/check | Expected result |
| --- | --- |
| Open **Servicios** in Customer Care, then a **Confirmado** test service. Enter preparation. | **Preparación Experiencia del Cliente** appears. The original quote link/USG number remain the same. |
| Save and check **Revisado** for all six sections: contact, route/access, inventory, date/time, assignment, adjustments/payments. | Saved values survive refresh. The service-city appointment is shown, not the quote's edit/confirmation timestamp. Editing working data does not rewrite the original agreement. |
| Click **Enviar a Operaciones**. | **Preparación Operaciones**, not Lista. Refresh and open the same service in Operations. |
| Inspect the actual assigned truck/personnel, appointment with city/timezone, and shared image, short MP4/WebM and document. | Operations uses the current assignment. Load video explicitly; download originals when needed. Opening files does not mark reviews complete. **Actividad e historial** shows the same source files and original uploader/stage, without a second upload/event. |
| Confirm each of Operations' six review sections. Leave one unconfirmed first. | **Marcar como lista** remains disabled until all current reviews and factual readiness are satisfied. CX-only/read-only sessions cannot finalize Operations. |
| Before finalizing, select a return section with no explanation, then supply one and return. | An explanation and at least one section are required. The service returns to CX; original notes/reviewers/times remain. |
| In CX, correct the returned section, save, re-review affected sections, and resubmit with a response. Repeat the return/correction cycle once more. | Response is required. Unaffected reviews survive. Both teams can reload and still see each return and response with original actors/times. |
| Re-review affected Operations sections and click **Marcar como lista**. | **Lista para servicio** appears as the ready waiting screen; refresh preserves it. A past scheduled day does not record departure automatically. |
| Make an authorized appointment, route/inventory or actual vehicle correction before departure. | Relevant reviews must be redone; stale all-green screens cannot finalize. Unrelated reviews and the immutable customer agreement remain. Optional saved notes/file viewing alone do not remove readiness. |
| With current readiness, explicitly record **Registrar salida real**, **Registrar inicio real**, then **Registrar servicio realizado** on the approved test service only. | Each action requires current authority, correct order and explicit evidence. Physical completion is not financial recognition or final CX closure. |

Also inspect an existing ready service, departed service, terminal service and
unknown historical stage **without editing them**. Their placement/evidence
should remain; old approvals must not become new checklist confirmations.
Do not reopen finished services to make the checklist look complete.

If setup/read access is missing, stop and report the visible error plus test USG
number to the engineer. Do not repair it by marking a generic stage, changing
roles, holding/resuming or supplying invented fleet/approval evidence.

An elapsed assigned operating window alone does not return an explicitly ready
service to preparation. It stays **Lista para servicio**, but departure remains
blocked by the expired window until an authorized operational correction restores
current readiness. Lista is a saved phase, not permission to ignore live blockers.

## Isolated evidence and limits

The connected Chromium acceptance scenario lives in
`server/testSupport/preparationJourney.ts`, invoked by
`server/services/serviceExecution.db.test.ts`. It creates a paid synthetic linked
service through the existing finance/dispatch/allocation fixture, then uses real
service and dossier HTTP routers, transactional permissions and persisted
PostgreSQL evidence. Only identity injection and unrelated read-only catalogs
are synthetic. No production authentication provider is contacted.

Two connected journeys cover initial handoff and repeated returns, real persisted
JPEG/PDF/MP4, authenticated playback, original provenance, reloads, both team
views, explicit readiness and subsequent physical execution. Independent focused
cases cover stale versions/retries, role selection, targeted invalidation, legacy
states, absent optional schema, cross-record denial, unavailable private storage
and commercial recognition guards.

The empty/schema-only replica intentionally **does not run application test
fixtures**. It proves that an ORM-only database cannot install the handoff,
that missing prerequisites are refused, and that the declared reviewed
predecessors suffice without seeded users/roles, row updates or implicit grants.
The packaged-installer cases separately run without a migrations directory and
refuse missing assets or unknown guard definitions.

All database targets are disposable loopback databases. Server and browser
outbound connections are blocked. Real signed-in published sessions, actual
target schema/guard installation, external private storage and non-Chromium
browsers are **not** established by these results.

### Reproducible scoped commands

Keep browser batches behind `.local/state/browser-validation.lock`; do not add
these suites to Run (Run remains application plus typecheck).

```sh
npm run check
npm run test:preparation-journey
```

### Observed scoped acceptance

All runs used fresh synthetic PostgreSQL databases and the browser lock. The
following directly affected files passed in bounded batches:

The final `npm run test:preparation-journey` run passed **62 checks in four
files**, including all 46 execution/database checks and both connected journeys.

| Area | Passing files |
| --- | --- |
| Shared contracts | `shared/servicePreparationWorkflow.test.ts`, `shared/serviceLifecycle.test.ts`, `shared/serviceWorkingDetails.test.ts`, `shared/serviceAllocation.test.ts`, `shared/workflowStages.test.ts` |
| Real active-role HTTP boundaries | `server/sharedServiceAccess.integration.test.ts` |
| Connected journeys, invalidation, waiting past the service day and protected execution | `server/services/serviceExecution.db.test.ts` |
| Additive/compiled installation and drift refusal | `server/servicePreparationGuardInstall.integration.test.ts`, `server/serviceHandoffGuardInstall.integration.test.ts` |
| Rendered preparation, execution controls and waiting | `server/servicePreparation.browser.test.ts`, `server/servicePreparationWorkspace.browser.test.ts`, `server/serviceSequentialWorkspaces.browser.test.ts` |
| Service views and missing-data states | `server/serviceWorkspace.browser.test.ts`, `server/serviceListStates.browser.test.ts` |
| Persisted dossier, bounded video, private storage and rendering | `server/dossier.integration.test.ts`, `server/services/dossierVideo.test.ts`, `server/services/dossierBinaryStore.test.ts`, `client/src/components/quote/SharedDossier.browser.test.ts` |
| Safe error reporting | `server/privateLogging.test.ts` |

`npm run check` passed TypeScript and the platform dropdown audit. `git diff
--check` passed. The running application's public home rendered successfully;
this is not evidence of a real signed-in preparation session.

`npm run build` passed. Each of the four packaged preparation guard sources in
`dist/service-preparation` matched its reviewed migration byte-for-byte. The
compiled installer test performed an actual predecessor upgrade, then verified
an already-current installation, with no migrations folder available.

Preview startup still reported role-guard, manual-loss and scheduled-correction
warnings. Those unrelated safeguards were not repaired or counted as proof of
release readiness.

The changed acceptance files are rerun independently rather than restarting
unrelated registered platform checks. Run remains application plus typecheck.
No full-platform regression result is claimed.
