# Service preparation workspace

## Sequential handoff backend contract

The authoritative protocol is now described in
[the sequential preparation contract](shared-service-lifecycle.md#current-sequential-preparation-contract).
The existing workspace's `complete_preparation` command submits the six CX reviews
to **Preparación Operaciones**, not **Lista para servicio**.

Subsequent CX/Operations/Lista screen work must consume the server's
`preparationWorkflow`, `operationsReview`, `handoffAvailable` and
`nextResponsibleTeam` projection. Operations commands are `review_operations`,
`note_operations`, `return_to_cx` and `complete_operations`, using the existing
version and idempotency envelope. Echo the current section fingerprint when
confirming appointment or actual assigned resources. Return submissions require
identified sections and a reason; CX resubmissions require its recorded response.
Do not infer approvals from green CX sections, role names or a van selection.

The client now presents the sequential protocol as three focused stage experiences.
The UI consumes the server projection and guarded commands below; it does not
create approvals, resource readiness, or stage transitions optimistically.
Production publication and rollout remain separate authorization decisions.

## Client stage workspaces

The service detail retains its existing `stage`, `details`, `activity`, and
`finance` destinations and current workspace/query context:

| Canonical phase | Client view |
| --- | --- |
| `preparing` / Preparación Experiencia del Cliente | Existing six editable sections with an always-visible **Enviar a Operaciones** command |
| `operations_preparing` / Preparación Operaciones | Compact saved-evidence checklist, current appointment and actual resources, notes, evidence browser and return form |
| `ready_for_service` / Lista para servicio | Waiting summary and existing guarded departure controls |

Operations section notes and statuses are written with `review_operations`.
Appointment/allocation confirmations include the server-projected fingerprint.
General notes use `note_operations`; returns use `return_to_cx` with selected
sections and a required explanation. CX responses accompany
`complete_preparation`; server invalidation determines which reviews need to be
repeated. **Marcar como lista** is outside the collapsible checklist and stays
disabled until the current server result permits `complete_operations`.

Both preparation phases embed the shared read-only `ServiceEvidenceReview` and
links to the existing **Actividad e historial** destination. Full editors remain
in **Todos los detalles** for authorized staff, including while the stage view is
the compact ready waiting screen. Ready legacy records remain readable without
fabricated v2 approval evidence. A non-current version refreshes safely while
retaining recoverable Operations drafts; changing service or active identity
clears those drafts.

Service-only staff can open the full service dossier in **Actividad e historial**
without quotation or inbox permission. The service dossier endpoint continues to
decide read/upload access; this does not expose Commercial activity or conversations.

Stable client selectors are documented alongside the implementation in
`client/src/components/services/ServicePreparationStageWorkspace.tsx` and
`client/src/components/services/ServiceWorkingDetailsWorkspace.tsx`.

### Historical single-completion notes

The earlier version of this workspace exposed **Finalizar preparación** as a
single-stage action. That behavior and the historical checklist below describe
the previous UI and are superseded by the sequential client phase workspaces
above. Physical actions continue to use the existing stage-specific commands,
execution permission, current version, evidence reference and authoritative
readiness.

### Republish-and-click verification

After merging, republish only with the owner's separate approval. These screens
consume the prerequisite's installed handoff protections and never install or
bypass them; unavailable protections keep approval disabled. Use an approved test service, not a historical/live
customer service, for any write:

1. Open **Servicios → Espacio de etapa** from Customer Experience, then Operations.
   Use the normal authorized role for each entry point.
2. On a CX-preparing service, collapse all six sections. Confirm
   **Enviar a Operaciones** remains visible and requires all saved reviews.
3. After CX submits, record an Operations review and confirm the saved status
   after reload. Test a return with affected sections and a required explanation;
   CX must see the response field and re-review requirement before resubmitting.
4. On a fully ready approved test service, confirm the waiting summary shows
   current appointment/timezone and resources. Do not record a departure during
   this check.
5. Repeat visibility checks on a narrow phone screen and at 200% browser zoom.
   No accordion should need reopening to reach the action or its explanation.

Automated evidence uses isolated synthetic records with outbound blocked. It
does not establish that any published service was changed.

### Regression evidence

- `npm run test:service-preparation`: 13 isolated files, 74 passing tests.
  The workspace browser regression covers six reviews with all panels collapsed,
  unassigned-partner reporting, unsaved edits, completion failure/retry, stale
  conflict/reload, double-click admission, authoritative stage refresh,
  pre-departure review invalidation, Operations/CX roles, mobile and 200% zoom.
- `server/servicePreparation.browser.test.ts` retains the existing guarded
  departure/start/performance sequence, required evidence and role checks.
- The unassigned preparation database regression additionally checks that six
  reviews alone do not advance stage, a stale completion fails, successful
  explicit completion returns the stage and seal, and neither assignment nor
  physical-completion/departure evidence is manufactured. This case was rerun
  after extending its assertions and passed.
- `npm run check`: TypeScript and the platform dropdown audit passed.

## Shared resource assignment

**Servicios → Preparación → Asignación** is an operational workspace, not the
Commercial route editor. Operations is accountable for vehicle assignment.
For the interim collaboration policy, an active role with Services read and
either Operations preparation or CX preparation can fill every working section,
validate exact vehicles and draft/confirm eligible individual rosters on the same
service. No employee grants are rewritten. Existing credential approval,
internal-Mover terms confirmation, external company acceptance and protected
execution/closure authorities remain separate.

1. Maintain the actual company's vans in **Socios → Mover → Vehículos**. Name,
   active status and the official truck/capacity association refer to the same
   canonical vehicle IDs used by Services.
2. In **Disponibilidad**, company managers can preview and save a versioned
   recurring schedule for a selected van. Existing commitments prevent unsafe
   changes. Saving a schedule is not approval, a reservation or service fit.
   The effective calendar incorporates closures, exceptions and reservations.
3. In Services, select the **company first**, then its actual units. A company
   change clears draft unit choices. Inactive vehicles and missing capacity/type
   evidence have explicit explanations. Validation checks the exact interval,
   size fit, capacity, availability and existing reservations.
4. Load that saved vehicle validation into the Mover terms. An eligible paid
   deferred-Mover service can do this while preparing; its original manual
   agreement, amount, appointment, frozen offer and payment evidence are retained.
   A working allocation preference and the subsection's reviewed checkbox are
   never Mover acceptance or resource reservation.
5. Use the existing, distinct internal confirmation or external company response.
   Staff preparation authority cannot accept for an external Mover. After real
   acceptance, use the dispatch controls below to propose the exact units/window.
   The real company still responds to the dispatch proposal through its own
   authorized account. Draft, tentative and confirmed states remain distinct.
6. The assignment's resource panel validates vehicles and explicitly assigns
   individual people by vehicle/function. A habitual driver, company or generic
   crew count never creates an approved roster. CX can use the same preparation
   controls but cannot approve credentials. Accepted or started obligations need
   their existing controlled resolution, not another assignment.

Successful commands refresh the linked service, dispatch resources and source
commitment. Unknown command outcomes retain their exact retry payload/key;
definitive version conflicts require reloading and comparing saved state.
Source/evidence read failures are unavailable states, not an empty eligible list.
Ordinary commercial route-change restrictions are not fulfillment failures.

### Republish-and-click checklist

Use only an intended real operation; verifying the screen is not permission to
make a live reservation or accept anyone's terms.

- Republish, then open **Socios → the intended Mover → Vehículos**. Create or edit
  a test-approved van, save and reopen it. Confirm its company and official type.
- Open **Disponibilidad**. For an approved test unit/window, preview and save a
  schedule; reload and confirm the saved pattern and effective calendar.
- Open service **8791219d-fa5c-41ce-b137-fe871f388f05 → Preparación → Asignación**.
  Confirm that the original manual agreement is read-only and no Commercial
  route change is required. Choose the company and verify its own vans appear;
  switch companies and confirm that old selections clear.
- In approved test work, validate units, load the saved selection and continue
  through the permitted terms/dispatch/personnel actions. Pending acceptance,
  tentative reservations and confirmed resources must remain distinguishable.
- Open the same service with CX and Operations accounts. Both should see saved
  edits/resources after refresh and can edit preparation. Original actor names
  and times must remain attributed to the person who performed each command.

The reported real service was **not inspected in an authorized session** during
this change. Its independent sourcing-readiness warning has not been diagnosed
as a schema, permission or evidence failure. Isolated tests are not proof that
this record is eligible. If it remains blocked, retain the exact displayed
prerequisite for an authorized read-only diagnosis; do not infer or approve a
migration, financial correction, identity change or Mover acceptance.

### Verification evidence and limits

- `npm run check` passed, including the platform dropdown audit.
- `npm run test:service-preparation` passed all 13 isolated test files. It now
  includes rendered company/van switching, Socios schedule save/reload, real
  request authorization, missing-schema classification, existing-resource status
  and exact dispatch retry after a page reload.
- Focused sourcing integration/rendered tests, dispatch transactions, allocation
  rendering, fleet creation and company-resource integration passed. The paid
  deferred-Mover transaction also passed with CX/Operations request-audit
  authority, real reservations, explicit approved personnel and unchanged
  original commercial evidence.
- The broader `server/services/finalOffers.db.test.ts` file still has five
  managed-payment fixture failures. The same five failures were reproduced on
  unchanged source in a separate isolated checkout. The older
  `server/services/vehicleAvailability.db.test.ts` also fails on unchanged source
  because its dispatch fixture lacks the current allocation setup. These were
  not hidden, treated as passes or repaired as part of this handoff.
- The app restarted and served the protected route, but its unauthenticated
  service API returned 401. The screenshot showed the public landing page, not
  the signed-in service. Signed-in rendering was verified only with isolated
  fixtures. No live reservations, provider activation, messages, employee-grant
  changes or target-specific migrations were performed.

## Entry and scope

The first service stage has one explicit **Pasar a preparación** action. It uses
the current active role's existing Operations-preparation **or** CX-preparation
capability. Quote management, Finance access, role names, and assigned-but-inactive
roles do not substitute for this authority.

Entering preparation does not require payment, completed preparation evidence,
or team approvals. It does not create a payment, customer acceptance, resource
reservation, readiness approval, or physical execution event. A pre-departure
service paused during preparation can resume preparation without first becoming
ready to depart. Cancelled, terminal, and already-executing records are not
reopened by this feature.

## Editable working record

Six saved sections use the Commercial guided-review components:

1. Customer contact.
2. Origin, destination and optional access notes.
3. Inventory, Clara and measurements, using the Commercial conversation and category editor on one operational draft.
4. **Fecha y hora**: agreed quote appointment and editable working appointment, with city/timezone already filled and readonly.
5. **Asignación**: recorded allocation schedule/status, vehicle/crew tools and existing authorized resource controls.
6. **Ajustes y pagos**: proposed price/currency, range calculation, linked quote finances, additional-charge/payment-link tools and existing authorized readiness/continuation controls.

Optional legacy handoff notes remain separately accessible, not an extra required
guided step. A pending partner commitment is labelled as recorded/pending, never
as a confirmed Operations assignment.

Section checkboxes are explicit review records. Saving does not check a box.
Editing removes that section's review; route/inventory edits also remove the
related price/allocation reviews. Notes are optional. Past dates are accepted;
invalid or timezone-ambiguous timestamps need correction rather than silent
browser-timezone conversion.

The working copy does not rewrite the original quotation, accepted commercial
snapshot, original inventory, payment receipts, or price. A proposed price is
not a ledger amendment. Use the existing price-adjustment, additional-charge and
payment-link controls for actual financial changes. Their own permissions and
provider safety checks still apply. No provider is enabled by this feature.

### Inventory and price-range previews

The inventory section shows article quantities, estimated weight/volume, category
editing and the existing large-item/truck-size explanations. Category estimates
remain estimates; unknown categories do not become zero load. Complete staff
measurements can increase operational volume or fill missing volume, but never
shrink a category estimate. Truck-catalog comparisons do not promise local
availability, resource fit or reservations.

Clara proposes changes to this same draft. Nothing is saved until **Guardar
sección**; the original quote and accepted inventory stay intact. Conversation
requests use the existing preparation permissions and version, with authorization
and state checked again after the provider responds. Existing AI configuration
and metered budgets still apply. Clara or catalog failures do not prevent manual
inventory editing and saving.

**Ajustes y pagos** includes an explicit **Recalcular rango** action using saved
operational inputs, verified local-city rates and the same calculation function
as Commercial. This is a read-only preview, not an amended quotation, new charge
or payment request. Route, inventory, appointment or price edits clear the preview. Unknown or
nonlocal city pricing is explained without preventing section saves/reviews;
no country/default rate is silently substituted. Actual amendments and payment
links continue through **Ajustes y pagos** with their existing permissions.

The first service appointment comes from the confirmed quote's agreed appointment
and city timezone, not from the quote confirmation timestamp, creation time,
requested date or current time. Missing confirmed appointment evidence remains
unknown. Later working-date edits are stored separately from the original.
Accepted pickup city/timezone context is retained. When older records lack that
context, the current owner-approved default is Ciudad de México /
America/Mexico_City; no appointment instant is invented. Existing known city
context is not overwritten. Neither the city nor timezone needs manual re-entry.

Existing combined date/price records are normalized on read without a database
backfill. Saved operational dates and the original combined review evidence are
retained. `appointment` is the current working schedule; date aliases in `price`
support older clients. New financial saves send only price/currency and cannot
replay an unsaved appointment. Changing an appointment invalidates the affected
allocation/price reviews and the preparation completion; changing only the
proposed money does not silently change or uncheck the appointment.

# Service preparation workspace

## Republish-and-click verification

Use the [release boundary and browser checklist](preparation-handoff-verification.md)
for the current sequential CX → Operations → Lista workflow, isolated acceptance
evidence and the separate installation/publication approvals. **Republishing
alone does not install protocol 2.**

The older milestone notes below describe the single-completion predecessor.
For new protocol-2 preparation, `complete_preparation` submits to Operations;
only explicit `complete_operations` can mark Lista after current Operations
reviews and factual readiness. Historical evidence is retained, not converted
into checklist approvals. The [current contract](shared-service-lifecycle.md#current-sequential-preparation-contract)
takes precedence over the predecessor progression/installation wording below.

## Predecessor milestone notes

The final finance refresh reloads platform financial state through the existing
quote-finance API. It does not activate Toku, invoke a provider reconciliation
operation, fabricate paid status or authorize a charge.

The six saved subsection reviews are the sole preparation checklist. The existing
Operations or CX preparation capability authorizes `complete_preparation`, which
records a real actor, active role, timestamp and fingerprint in the working
record, plus the ordinary receipt and timeline. No extra evidence reference,
payment, assignment or optional note is required to finish this administrative
review. No Operations/CX approval is fabricated. Archived legacy evidence remains
intact; old approval commands cannot finalize a working-copy preparation.

Material working edits retire the completion and clear the affected reviews.
Repeatedly checking an already-reviewed unchanged subsection or adding an optional
handoff note does not retire it. SQL JSONB key order cannot invalidate its fingerprint.
Actual departure, start and completion retain their existing permission,
readiness, order and immutable-evidence protections.

## Storage and rollout

`0092_service_subsection_completion.sql` replaces the existing physical-completion
guard definition to recognize explicit subsection completion while preserving
real legacy departure evidence. It adds no table/column and performs no backfill,
grant or approval fabrication. Tests and the marker-verified private preview
install it. The owner subsequently approved a one-purpose production-startup
installer so the next Publish can apply this rule without manual SQL. The release
packages both reviewed definitions; startup accepts only the exact predecessor
or the already-current definition and verifies the existing enabled trigger and
required schema. It replaces only this function, in one bounded transaction,
without replaying either migration. Concurrent/repeated starts are safe. Unknown
definitions or missing prerequisites abort the installation and production
startup, rather than serving incompatible completion commands. No rows, grants,
other functions or triggers are changed. Later starts verify without repeating
the replacement. This approval is not permission to publish automatically.

The owner approved one nullable JSONB addition, `service_preparations.working_details`.
It stores the operational sections and explicit reviewer evidence, using existing
preparation versioning, transactional command receipts and service timeline.
`0091_service_working_details.sql` is additive and contains no backfill, grants,
triggers, provider activation or outbound work.

The addition is prepared in development and on the verified private loopback
preview. Production schema changes and publishing remain separately controlled.
Do not add production startup DDL. Reads tolerate the column not being installed:
the original service/reference data stays accessible and new editable commands
explain that setup is missing instead of causing unrelated service reads to fail.

Focused checks: `npm run test:service-preparation` and `npm run check`.
These checks are separate from the Run button.

## Completion eligibility and recoverable failures

Operational readiness does not prove commercial confirmation. In-progress
services expose a separate completion blocker when the linked quote is only
administratively advanced, a cancellation is pending, or the reviewed completion
guard is unavailable. Do not manufacture approvals or payment evidence to resolve
those blockers. The execution form retains failed-save input across an explicit
state refresh and shows localized safe errors and copyable support references.
See [completion diagnosis and verification](physical-service-completion-repair.md)
for the reproduced transaction rejection and the no-query owner checklist.

## Quote, service, customer and conversation links

Quotes and operational services are separate records. `operational_services.quote_id`
is an enforced, unique reference to the originating quote: creating a service
does not create a second sale or payment ledger.

The Services finance view uses that quote ID with the same finance APIs as the
quote screen. Receipts reference the quote and offer revision; additional
charges retain their originating quote/offer, and Toku payment-link records
retain the quote/offer association. Never copy receipts into a parallel service
balance or infer a paid amount from the operational proposed price.

Service customer IDs retain the booked account relationship. The communications
infrastructure resolves the current canonical customer through the linked quote
(account, or explicit lead-customer association), not by matching a typed email,
phone, service working contact or staff owner.

The existing **Actividad e historial** service space already reuses quote activity
and the customer-scoped communications inbox, subject to existing quote and inbox
permissions. The inbox also supports an explicit operational-service scope, which
resolves to that service's quote. Customer-wide history and service-only history
remain distinct scopes. Missing customer links must show an unresolved state,
not fall back to the entire mailbox. A working contact edit never silently
transfers customer identity, receipt ownership or historical conversations.

Quote timelines also read the linked operational service's original timeline
events. They are projected into the same activity history, not copied into quote
log rows. Both screens therefore show the same combined history. A missing service
history source is labelled unavailable without hiding the remaining quote
history; raw working-contact payloads are never returned as timeline details.

Regression coverage verifies that service/quote finance reads return the same
receipts, service/quote inbox scopes resolve the same quote, another customer's
conversations are excluded, and editing the operational contact does not change
the canonical customer.
