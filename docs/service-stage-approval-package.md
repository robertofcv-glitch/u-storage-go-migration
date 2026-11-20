# Servicios: stages, moving-day progress and task plans — approval package

**Status: PROPOSAL awaiting owner decision.** Nothing in this document is
approved policy, and writing it changed no application code, saved stage,
database, role, or published behaviour. The only thing the owner has approved so
far is splitting the work into the tasks listed in section 9. Each downstream
task stays a draft until the decisions in section 8 are answered.

Labels used throughout:

| Label | Meaning |
| --- | --- |
| **BUILT** | Exists in the application today (verified in code on 2026-11-20). |
| **APPROVED** | An owner decision already recorded in an earlier contract. |
| **PROPOSED** | Recommended here; not valid until the owner approves it. |
| **OPEN** | No recommendation can be adopted without an owner choice (section 8). |

Sources audited: `shared/serviceLifecycle.ts`, `shared/workflowStages.ts`,
`shared/servicePreparation.ts`, `shared/partnerJobs.ts`,
`server/services/serviceExecution.ts`, `server/services/serviceOperations.ts`,
`server/services/partnerJobs.ts`, `server/services/quoteAdjustments.ts`,
`server/services/quoteFinance.ts`, the service list/detail/preparation/partner
report screens, and the contracts in `docs/shared-service-lifecycle.md`,
`docs/service-execution-handoff.md`, `docs/partner-active-jobs.md`,
`docs/commercial-outcome-contract.md` and `docs/quote-lifecycle-policy.md`.

---

## 1. Summary for the owner

1. A move's journey is proposed as **five main stages**: Reserva confirmada →
   Preparación → Día de mudanza → Mudanza terminada → Cerrado. Pausa and
   Cancelado are exceptions, not steps.
2. **Día de mudanza** contains seven subordinate steps: Equipo en camino →
   Equipo en origen → Cargando → En traslado → Equipo en destino → Descargando
   → Mudanza terminada. They describe progress *inside* moving day; they never
   replace the main stage, the two readiness approvals, or completion evidence.
3. Today the application already has guarded booking, two-team readiness,
   departure, start and physical completion. It does **not** have: the
   intermediate moving-day steps as internal records, Customer Care follow-up
   and final closure, timed preparation warnings, any customer view of move
   progress, or a way to handle a move cancelled after it started.
4. The service screens currently show **three different stage vocabularies** at
   once (section 2.2). This package explains the differences; it does not
   reconcile them silently.
5. Twelve owner decisions are needed (section 8). The three that block the most
   work are: who may record moving-day steps (D1), what the customer sees (D4),
   and what must be true before Customer Care can close a move (D6).

---

## 2. Audit of current behaviour

### 2.1 What is built

| Area | Current behaviour | Label |
| --- | --- | --- |
| Booking | Verified full payment confirms the quote and creates exactly one numbered service at `confirmed`. Confirmation proves a paid booking, not an appointment, Mover, vehicle or crew. | BUILT / APPROVED |
| Preparation | Operations records 3 evidence items (equipment, maneuvers, operational blockers); Customer Care records 6 (customer contact, agreed scope, addresses, access/permissions, arrival preparation, special requirements). Each team approves separately with an evidence reference. Stage becomes `preparing`, then `ready_for_service` only while both approvals are current. Relevant changes invalidate an approval; invalidated evidence is kept. | BUILT / APPROVED |
| Execution | Three ordered Operations commands: `depart` (→ `en_route`), `start` (→ `in_progress`), `perform` (→ `service_performed`). Each needs both current approvals, an evidence reference, a version check and a retry key. | BUILT / APPROVED |
| Physical completion | `perform` stores one immutable completion record (time, actor, evidence, explicit outstanding-items and incidents lists), records a feedback *request* (delivery suppressed), and closes the confirmed quote as Cerrada – Realizada in the same transaction. Salesperson credit stays with the owner at confirmation, not the operator. | BUILT / APPROVED |
| Pause | The generic stage route only supports a reasoned hold and a guarded resume. Hold invalidates the Operations approval. Resume requires both approvals again and returns to the real physical position (ready, en route or in progress). | BUILT / APPROVED |
| Cancellation | Only through the quote finance workflow (reason, initiator, approval, refund with super-admin approval). It releases reservations, cancels assignments and marks the service cancelled. Started or performed services are rejected with "requires an approved claims exception". | BUILT / APPROVED |
| Paid amendments | Versioned proposals on a confirmed booking; increases create one additional charge, decreases a separately approved refund. Settlement never changes dates, scope, resources or readiness by itself. Service detail lists settled amendments read-only. | BUILT / APPROVED |
| Partner (Mover) reporting | Partners on the current accepted assignment can report readiness, departure, arrival, loading, transport, unloading, completion, incident and correction, each with a self-reported occurrence time, note and up to 4 photos. Operations can acknowledge, reject, or resolve incidents. **No partner report changes a service stage.** Checks are draft and non-blocking. | BUILT; authority limits APPROVED |
| Stage presentation settings | The "Etapas del servicio" tab lets an administrator rename, recolour and reorder the nine canonical stages. Changes are saved only in that browser, are not shared with other users and do not affect rules. | BUILT |

### 2.2 Three stage vocabularies in use

| Vocabulary | Where it appears | Stages |
| --- | --- | --- |
| **Canonical contract** (`SERVICE_LIFECYCLE`) | Header badge on service detail, list filters, partner job stage, stage-presentation tab | Confirmado, En preparación, Listo para servicio, En camino, En curso, Servicio realizado, Cerrado, En pausa, Cancelado |
| **Legacy display set** (`SERVICE_STAGE_V2`) | Progress strip, stage guidance text and the old action buttons on service detail; extra list filters | Confirmado, Programado, Equipo asignado, En camino, En curso, Finalizado, En pausa, Cancelado |
| **Saved raw values** | Database and timeline | New work: `confirmed`, `preparing`, `ready_for_service`, `en_route`, `in_progress`, `service_performed`, `on_hold`, `cancelled`. Historical: `scheduled`, `team_assigned`, `pre_service`, `ready`, `finished`, `completed`, `post_service`, `planning`, `awaiting_collection`, `exception`. |

Observed consequences (explained, not fixed here):

* On one service detail page the badge can read "En preparación" while the
  progress strip highlights "Programado", and "Listo para servicio" appears as
  "Equipo asignado". "Servicio realizado" and "Cerrado" both collapse to
  "Finalizado" on the strip, so physical completion and final closure are
  indistinguishable there.
* The old buttons (Programar servicio, Confirmar equipo asignado, Marcar en
  camino, Iniciar servicio, Finalizar servicio) are still rendered but are
  permanently disabled by the server rule; real progress happens in the
  preparation panel. Only Poner en pausa / Reanudar work.
* "Cerrado" exists as a label, a filter and a permission
  (`capability:services:cx_close`) but **no command can reach it**. No service
  can currently be closed by Customer Care.
* The canonical command list in code names `close`, `hold` and `resume`, but
  only hold/resume exist, and they run through the older transition route
  rather than the guarded command route.
* Historical stages are read-only evidence. `finished/completed/post_service`
  display as physical work without invented approvals, completion evidence or
  closure. Unknown values show "Etapa sin clasificar". No backfill has run and
  none is proposed.
* The commercial side shows the same move as Cerrada – Programada (booked) and
  Cerrada – Realizada (performed). These are sales outcomes, not service
  stages, and they do not change in this proposal.

### 2.3 Missing functionality found

| Gap | Detail |
| --- | --- |
| Moving-day detail | Internally only departure, start and completion exist. Arrival at origin, loading, transit, arrival at destination and unloading exist only as partner self-reports with no effect and no stop identity ("arrival" does not say which address). |
| Customer Care follow-up and closure | Outstanding items and incidents are captured as plain text lists at completion. There is no follow-up record, owner, resolution evidence or closure command. |
| Feedback | A request row is recorded; nothing is sent and no received/unresolved state is tracked. |
| Timed preparation warnings | The 7-day / 48-hour / 24-hour numbers exist only as a constant. No queue, colour or scheduler uses them. |
| Corrections | Partner reports can be corrected by a linked new report. Internal departure/start/completion have no correction path. |
| Delay / incident on the internal side | Only a free-text hold reason. No category, no "delayed but still moving" state. |
| Multiple stops | A service stores one origin and one destination. There is no stop list. |
| Claims exception | Referenced by two error messages; no workflow exists. |
| Customer view | Customers see the commercial outcome and confirmed-booking card only; no operational progress. |
| Shared stage presentation | Cosmetic stage settings are per-browser and not reconciled with the legacy strip. |

---

## 3. Proposed main stages (level 1) — PROPOSED

The proposal keeps every saved value and every existing guard. It changes what
people *see* by grouping the nine canonical stages into five journey stages and
two exceptions.

| # | Proposed journey stage | Meaning | Saved value(s) today | Enters by | Owner team | Change from today |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **Reserva confirmada** | Paid booking exists. No promise of date, Mover, vehicle or crew. | `confirmed` | Verified payment confirmation (BUILT) | Comercial hands off | Rename of display only ("Confirmado"). |
| 2 | **Preparación** — *En preparación* / *Lista para el servicio* | Both teams gather evidence; "Lista" only while both approvals are current. | `preparing`, `ready_for_service` | First preparation edit; second valid approval (BUILT) | Operaciones + Atención al cliente | Two canonical stages shown as one stage with a two-state indicator. Legacy "Programado / Equipo asignado" retired from the strip. |
| 3 | **Día de mudanza** | The crew has left; physical work is under way. Detail is given by the substages in section 4. | `en_route`, `in_progress` | `depart` (BUILT) | Operaciones | "En camino" and "En curso" become the first and the remaining substages rather than separate main stages. |
| 4 | **Mudanza terminada** | Physical work finished with evidence. Commercially Cerrada – Realizada. Customer Care follow-up may still be open. | `service_performed` | `perform` (BUILT) | Operaciones records; Atención al cliente follows up | Display name aligned with the last substage (today "Servicio realizado"). See D10. |
| 5 | **Cerrado** | Customer Care confirms nothing is outstanding. Administrative only; does not alter sale, credit or completion time. | `closed` (never written today) | New CX closure command (NOT BUILT) | Atención al cliente | New. Criteria OPEN (D6). |
| — | **En pausa** | Reasoned operational exception from any stage 1–3. Keeps the physical position. | `on_hold` | Hold with reason (BUILT) | Operaciones | Proposed: add a reason category (section 5). |
| — | **Cancelado** | Governed financial cancellation before the service starts. | `cancelled` | Finance cancellation (BUILT) | Finanzas | None. After-start cases are OPEN (D8). |

Rules that stay exactly as approved:

* Dates, labels, reminders and partner reports never move a stage.
* Payment is not readiness; one approval is not readiness; a wildcard role
  cannot supply a missing approval.
* Physical completion — not Customer Care closure — is what recognises the sale
  as performed.
* Historical records keep their original values and are never re-opened or
  given invented evidence.

---

## 4. Proposed moving-day substages (level 2) — PROPOSED

Substages are **subordinate**: they exist only inside Día de mudanza, they are
progress evidence on the same service record, and none of them can by itself
make a service ready, complete, closed or cancelled.

### 4.1 Sequence and relation to existing commands

| # | Substage | Meaning | Relation to today's guarded commands |
| --- | --- | --- | --- |
| 1 | **Equipo en camino** | Crew and vehicle left for the first address. | Is the existing `depart`. No new guard. |
| 2 | **Equipo en origen** | Crew arrived at the pickup address. | New progress event. Recommended to be the moment Operations records the existing `start` (service begins when the crew is with the customer). Alternative: `start` at Cargando. See D11 and the authority note in 4.2. |
| 3 | **Cargando** | Loading has begun. | New progress event. |
| 4 | **En traslado** | Loaded vehicle left this address for the next. | New progress event. |
| 5 | **Equipo en destino** | Crew arrived at the delivery address. | New progress event. |
| 6 | **Descargando** | Unloading has begun. | New progress event. |
| 7 | **Mudanza terminada** | All work at the last address is finished. | Is the existing `perform`, with its evidence, outstanding-items and incidents lists. Ends Día de mudanza and enters main stage 4. |

### 4.2 Specification per substage

Common to every substage unless stated:

* **Timestamps.** Two times are kept and shown separately. *Registrado* is the
  server time the record was saved; it cannot be edited. *Ocurrió* is the time
  the person says it happened; it may be earlier than Registrado, never in the
  future, and is always labelled as reported. Neither is GPS or live
  telemetry. If no update arrives, the screen shows "Última actualización hace
  X" — elapsed time is never turned into a new step or an arrival estimate.
* **Order.** A substage needs the previous one for the same stop, unless a
  recorded skip with a reason is used (section 5).
* **Guards.** Both readiness approvals must still be current for steps 1, 2
  and 7 (as today). For steps 3–6, a material change after departure raises a
  visible issue but does not block recording what physically happened (this
  matches the existing after-departure rule).
* **Concurrency.** Version check plus a retry key; a repeated request returns
  the original result without a duplicate event.
* **Terminal safety.** Nothing can be recorded on a cancelled, performed or
  historical service.

**Progress evidence is separate from execution authority.** The three guarded
commands (`depart`, `start`, `perform`) stay Operations-only in every option
of D1. A Mover recording a step never runs one of them. Where a step coincides
with a guarded command (step 1 with `depart`, the D11 step with `start`,
step 7 with `perform`), a Mover record is progress evidence only; the main
stage and the official departure/start/completion exist only once Operations
records the command, which may cite the Mover record as its evidence. Until
then the screen shows, for example, "Mover reportó llegada a origen —
inicio pendiente de Operaciones". Whether a Mover record should ever run a
guarded command by itself is a separate, explicit owner choice (D1 option d);
it is not recommended and is not implied by any other answer.

| Substage | Eligible actors | Evidence | Prerequisite | Internal view | Customer-safe view (if D4 allows) |
| --- | --- | --- | --- | --- | --- |
| Equipo en camino | **Built:** Operations execute. **OPEN (D1):** Mover on the current assignment. | Reference required (as today); photo optional. | Lista para el servicio; both approvals current. | Actor, both times, vehicle and crew, note, evidence. | "Tu equipo va en camino" + last-update time. No names, plates or ETA unless D4/D5 approve. |
| Equipo en origen | Same as above. | Note optional; photo optional (D3). | Equipo en camino. | As above + stop. | "Tu equipo llegó al origen." |
| Cargando | Same. | Photo before loading recommended (D3). | Equipo en origen at this stop. | As above. | "Estamos cargando." |
| En traslado | Same. | Photo of loaded/closed vehicle recommended (D3). | Cargando at this stop. | As above + next stop. | "Tus pertenencias van en traslado." No location. |
| Equipo en destino | Same. | Optional. | En traslado towards this stop. | As above. | "Tu equipo llegó al destino." |
| Descargando | Same. | Optional. | Equipo en destino at this stop. | As above. | "Estamos descargando." |
| Mudanza terminada | **Built and unchanged:** Operations execute only. A Mover completion report stays a report that Operations confirms, unless D1 explicitly says otherwise. | Evidence reference **required**; outstanding items and incidents lists **required** (empty means none). | Descargando at the last stop; both approvals current; `start` recorded. | Full immutable completion record. | "Tu mudanza terminó." Outstanding items and incidents are **not** shown unless D4 approves customer-safe wording. |

### 4.3 Multiple stops and storage legs — PROPOSED, depends on D7

* Every progress event names its **stop**. Today only two exist: origin and
  destination (either can be a U-Storage branch).
* If additional stops are approved, steps 2–4 (pickup stops) or 5–6 + 4
  (delivery stops) **repeat per stop** in route order: e.g. Equipo en origen
  (1 de 2) → Cargando (1 de 2) → En traslado → Equipo en origen (2 de 2) → …
* The main stage stays Día de mudanza throughout. Equipo en camino happens
  once. Mudanza terminada is possible only after the last stop.
* A stop can be recorded as skipped only with a reason and actor; skipped work
  is automatically listed as an outstanding item at completion.
* A move spanning more than one calendar day stays one service and one Día de
  mudanza; an overnight stop is a pause or delay record, not a new service.
* Until D7 is answered, the build handles exactly origin and destination and
  stores the stop on each event so later stops need no rework.

---

## 5. Delays, incidents, pauses and corrections — PROPOSED

| Situation | Proposed handling | Stage effect | Customer-safe view |
| --- | --- | --- | --- |
| **Delay** (traffic, access wait, late crew) | A delay note with category and reported time, attached to the current substage. | None. Work continues. | Generic "Hay un retraso; te mantendremos informado" only if D4 allows. Never a promised time. |
| **Incident** (damage, safety, access refused, missing resource) | Incident record with category (reuse partner categories: delay, access, damage, safety, resources, other), note and photos. Operations decides whether it also needs a pause. Unresolved incidents carry into completion's incident list and Customer Care follow-up. | None by itself. | Hidden by default. Damage/claims detail is never shown. |
| **Pause** (work cannot continue) | Existing hold with reason, plus a category. Physical position and all earlier events are kept. Resume re-checks both approvals (BUILT). | `on_hold`; returns to the real position. | "Tu servicio está en pausa" without the internal reason, if D4 allows. |
| **Stale** (no update for a long time) | Display-only "sin actualización reciente" indicator on the internal screen. Threshold OPEN (D5). | None. | Shows the true last-update time only. |
| **Correction** (wrong step, wrong time, wrong stop) | Never edit or delete. A new correction event references the original, states the reason and actor; the original stays visible as "corregido". Same model partner reports already use. Corrections to the completion record itself are **not** included — they would need a separately approved reconciliation. | Substage shown is recalculated from uncorrected events; the main stage is never moved backwards by a correction. | Customer sees only the current corrected step, without history. |
| **Skipped step** | Recording a later step with an explicit "no registrado" reason for the missing one. No invented time. | None. | Skipped steps are simply not shown. |
| **Change of crew or vehicle mid-move** | Uses the existing narrow approved-person swap; raises an issue on the service; does not erase progress. | None. | Not shown. |
| **Cancellation attempt after departure** | Before `start`: existing finance cancellation applies. After `start`: blocked pending a claims process (D8). | — | — |

---

## 6. Screens: reuse and gaps

### 6.1 Component reuse / gap matrix

| Need | Existing piece to reuse | Fit | Gap to build |
| --- | --- | --- | --- |
| Compact summary header (identity, date, stage, next action) | Commercial quote summary and stage header in `AdminCommercialLifecycle`; service header in `AdminServiceDetails` | Pattern reusable; data differs | Service-specific summary with responsible team and next action. |
| Stage strip | Legacy `SERVICE_FLOW` strip in `AdminServiceDetails` | **Replace** — wrong vocabulary | Five-stage strip driven by the canonical contract. |
| Complete reference record | `QuoteDetailRecord`; "Términos comerciales acordados" card on service detail | Good | Combine original agreement, current facts and amendments in one reference area. |
| Preparation evidence and approvals | `ServicePreparationControls` | Good, already guarded | Clearer separation per team, invalidation explanation, urgency indicator. |
| Preparation queues / urgency | `AdminServiceReadiness`, list filters, `SERVICE_TIMING_CONTRACT` | Partial | City-local 7-day / 48 h / 24 h queues (numbers APPROVED in the lifecycle contract; no scheduler exists). |
| Resource assignment | `ServiceAllocation`, `AdminDispatchConsole`, `QuoteSourcingPanel` | Good | Placement only. |
| Legacy checklist | Checklist card on service detail | Overlaps preparation items | Decide whether to hide it for new services (technical; ticks never approve anything). |
| Departure / start / completion | Execution buttons inside `ServicePreparationControls` | Good | Move into a Día de mudanza section; add the five new progress events. |
| Moving-day timeline | `PartnerServiceReports` timeline; service timeline card | Partial | Stop-aware milestone timeline with both times and corrections. |
| Mover field reporting | `OperationalJobs` (Trabajos Activos) report form | Good | Stop identity; mapping to substages per D1. |
| Pause / resume | Operational controls card | Good | Reason category; remove the dead legacy buttons. |
| Follow-up and closure | Outstanding/incident lists on the completion record; `LossClosureControl` as a reasoned-closure pattern | Pattern only | Follow-up items, resolution evidence, closure command and screen. |
| Feedback | `service_feedback_requests` row, `ratings` | Partial | Requested / sent / received / unresolved states. No sending without separate approval. |
| Paid amendments | `PaidAdjustmentPanel`, `CustomerPriceAdjustments`, settled-amendment card | Good | Service-context summary and an explicit "operational adoption" record. |
| Cancellation | `QuoteFinancePanel` cancel / approve / refund; "Solicitar cancelación en Finanzas" button | Good | Service-context status view; after-start path (D8). |
| Legacy bank-transfer card on service detail | Present, mostly locked for frozen offers | Redundant with finance panel | Proposed to show history read-only only (technical tidy-up inside the workspace task). |
| Customer progress | Confirmed-booking card in `ClientQuoteDetails` | Placement only | Separate allow-listed server projection and timeline. |
| Stage presentation settings | `ServiceStageManagement` | Cosmetic only | Reconcile with the five-stage grouping; decide whether settings are shared (technical). |

### 6.2 Proposed screen sections on service detail

1. **Resumen** (always visible): USG service number, originating quote,
   agreed appointment or "fecha por definir", journey stage, responsible team,
   next action, open alerts.
2. **Preparación**: Operations card and Customer Care card side by side —
   evidence, approval, who/when, invalidation reason; assignment tools;
   urgency. Approval criteria unchanged (BUILT).
3. **Día de mudanza**: current substage, milestone timeline per stop, record
   next step, delay/incident/pause, Mover reports with their review state.
4. **Seguimiento y cierre**: outstanding items, incidents, feedback state,
   closure action.
5. **Acuerdo y finanzas**: immutable original agreement, amendments
   (proposed / agreed / settled / operationally adopted), receipts, refunds,
   cancellation status. Financial actions keep their current permissions.
6. **Historial**: complete timeline, including corrected and legacy entries.

### 6.3 Approval and closure criteria

| Step | Criteria | Label |
| --- | --- | --- |
| Operations approval | Verified paid booking; authoritative start and city timezone; accepted eligible Mover; confirmed vehicle/personnel reservations; all Operations evidence; evidence reference. | BUILT / APPROVED — unchanged |
| Customer Care approval | Current contact; scope, addresses, access, arrival communication, special requirements evidenced; evidence reference. | BUILT / APPROVED — unchanged |
| Physical completion | Both approvals current; departure and start recorded; evidence reference; explicit outstanding and incidents lists. | BUILT / APPROVED — unchanged |
| Customer Care closure | **Recommended:** (a) physical completion exists; (b) every outstanding item and incident is resolved with evidence or explicitly handed to a named case; (c) no open amendment and no finance reconciliation flag; (d) a closure note. Feedback received is *not* required. Customer Care only; closure is immutable; re-opening is not offered. | **OPEN (D6)** |

### 6.4 Amendments: settlement versus operational adoption — PROPOSED

* A settled amendment proves money and agreement only (APPROVED).
* Proposed addition: a separate **"Adoptado por Operaciones"** record on the
  service, made by Operations with a reference, stating which changed facts
  (date, addresses, scope, resources) were applied. Until adoption, the service
  shows "Cambio acordado pendiente de aplicar".
* Applying the changed facts invalidates readiness through the existing
  relevant-change rule; adoption never re-approves anything.
* Amendments after departure: financial side unchanged; operational side is a
  delay/incident note, not a re-plan. Amendments after physical completion are
  finance-only.
* No new fee, refund formula or automatic re-pricing is proposed.

### 6.5 Cancellation and claims — partly OPEN

* Before the service starts: unchanged governed cancellation (APPROVED). The
  service screen would show initiator, reason, policy calculation, approval and
  actual refund status separately, read from the existing ledger.
* Supplemental funds or settled amendments keep routing to individual finance
  review (APPROVED).
* After `start` or after completion: today the system refuses and names a
  "claims exception" that does not exist. What that process is, who approves
  it and what the customer is owed are **OPEN (D8)**. Until decided, the
  refusal stays and the screen should say so plainly.
* After departure but before start (crew en route, customer cancels): the
  current rule allows ordinary cancellation until the agreed start time.
  Whether a travelling crew changes that is part of D8.

---

## 7. Internal versus customer-safe visibility — PROPOSED default, OPEN (D4)

Recommended default until the owner decides: **customers see nothing new.**
If customer progress is approved, the recommended allow-list is:

| Field | Internal | Mover (current assignment) | Customer (if approved) |
| --- | --- | --- | --- |
| Journey stage and current substage | Yes | Yes | Yes, in customer wording |
| Reported and recorded times | Both | Both | One "última actualización" time |
| Stop progress ("1 de 2") | Yes | Yes | Yes |
| Actor identity | Yes | Own company only | No |
| Crew names, phone, vehicle plates | Yes | Yes | **OPEN (D4)** — default no |
| Internal notes, evidence references | Yes | No | No |
| Photos | Yes | Own uploads | No |
| Delay | Yes, with category and note | Own reports | Generic sentence only |
| Incident / damage / claim detail | Yes | Own reports | No |
| Pause | Yes, with reason | Stage only | Generic sentence only |
| Corrections history | Yes | Own reports | No |
| Outstanding items after completion | Yes | No | **OPEN (D4)** — default no |
| Prices, payments, refunds | Finance roles | No | Existing customer finance views only |
| Estimated arrival time | Not offered | Not offered | Not offered (no telemetry exists) |

The customer view would be a separate server-side allow-list, never the
internal record with fields hidden, and only for the signed-in owner of the
move in the correct Personal/Empresa context.

---

## 8. Owner decisions needed

Each item is **awaiting owner decision**. A recommendation is given where the
existing approved rules point clearly one way; it is not adopted until answered.

| ID | Decision | Options | Recommendation | Blocks |
| --- | --- | --- | --- | --- |
| **D1** | Who may record moving-day steps? | (a) Only Operations; Mover reports stay reports that Operations confirms. (b) Movers may record steps 2–6 directly; Operations keeps departure and completion. (c) As (b), plus Movers may record Equipo en camino as progress evidence. (d) A Mover record may itself run `depart` or `start` (direct partner stage authority — currently unapproved). In (a)–(c) every Mover record is progress evidence only and Operations still records `depart`, `start` and `perform`. | (b) — the crew is the only party physically present; the guarded commands stay with Operations. | Día de mudanza |
| **D2** | Are the five main stages and their names approved? | Approve / rename / keep nine separate stages. | Approve as in section 3. | Workspace, all others |
| **D3** | Is any photo or check **mandatory** for the Mover at any step? | None mandatory / named steps mandatory. | None mandatory for now (current approved position). | Día de mudanza |
| **D4** | What may the customer see, and when is it released? | Nothing / stages only / stages + substages / also crew or vehicle identity / also delays. | Stages + substages + last-update time, generic delay sentence, no identities; released separately after internal use is proven. | Customer progress |
| **D5** | After how long without an update is progress marked "sin actualización reciente"? | A number of minutes, or no indicator. | 60 minutes, internal only. | Día de mudanza |
| **D6** | What must be true for Customer Care to close a move? | Criteria in 6.3 / add feedback received / add a waiting period / other. | Criteria in 6.3 as written. | Follow-up and closure |
| **D7** | Should moves support more than one pickup or delivery address? | Not now / yes, with a maximum. | Not now; keep stop identity on events so it can be added. | Día de mudanza scope |
| **D8** | What happens when a move must stop or be cancelled after it started (claims)? | Define process, approver and customer entitlement / leave blocked. | Leave blocked and define separately with examples; this is a financial rule. | Cancellation |
| **D9** | Confirm the preparation timing already written in the contract: work appears 7 days before, amber at 48 h, red at 24 h, in the service city's local time. | Confirm / change numbers. | Confirm. | Preparation |
| **D10** | Name of main stage 4. | "Mudanza terminada" / keep "Servicio realizado". | "Mudanza terminada" for moves; keep "Servicio realizado" only if non-moving services will use the same screen. | Workspace |
| **D11** | At which step does Operations record the official `start`? This does not give Movers that command (see D1). | At Equipo en origen / at Cargando. | At Equipo en origen. | Día de mudanza |
| **D12** | Should Customer Care follow-up send anything to the customer (feedback request, closure notice)? | Record only / send. | Record only; sending needs its own approval like every other outbound message. | Follow-up and closure |

Not asked here because they are already decided or explicitly excluded:
cancellation sales-credit formula, refund entitlements, partner compensation,
historical backfill, production role grants.

---

## 9. Downstream task plans (drafts — not approved for build)

Each task has an existing draft file in `.local/tasks/`. The plans below add
the bounded detail; the drafts must be reconciled with the owner's answers
before any is proposed for execution. None starts automatically.

| # | Task (draft file) | Needs decisions | Depends on | Bounded scope | Explicitly excluded |
| --- | --- | --- | --- | --- | --- |
| T1 | **Guided service workspace** (`servicios-guided-workspace.md`) | D2, D10 | — | Sections 6.2 layout; five-stage strip from the canonical contract; remove dead legacy buttons; read-only legacy bank-transfer history; reconcile stage-presentation settings. Uses existing commands only. | New commands, new stages saved, customer views. |
| T2 | **Guided preparation** (`servicios-preparation.md`) | D9 | T1 | Team cards on existing evidence/approval commands; invalidation explanations; city-local queues and amber/red indicators. | Mandatory Mover gates, reminders to customers, role grants. |
| T3 | **Moving-day substages** (`servicios-moving-day.md`) | D1, D3, D5, D7, D11 | T1 | Progress events with stop, two timestamps, corrections, skips, delay/incident notes, pause category; integration with `depart`/`start`/`perform`; Mover reporting per D1; additive schema through the approved rollout. | GPS/ETA, customer release, changing completion or credit rules. |
| T4 | **Follow-up and closure** (`servicios-follow-up.md`) | D6, D12 | T3 (incident carry-over) | Follow-up items from completion lists; resolution evidence; CX-only closure command writing `closed`; feedback states. | Outbound sending, re-opening, changing commercial recognition. |
| T5 | **Paid amendments in service context** (`servicios-paid-amendments.md`) | — (uses approved finance rules) | T1 | Amendment summary; explicit operational-adoption record (6.4). | New formulas, automatic re-planning, provider execution. |
| T6 | **Governed cancellation in service context** (`servicios-cancellation.md`) | D8 for after-start only | T1 | Status view over the existing ledger; plain explanation when blocked after start. Claims workflow only if D8 defines it. | New entitlements, broader approvers, direct stage cancellation. |
| T7 | **Customer-safe progress** (`servicios-customer-progress.md`) | D4 | T3 | Allow-listed projection (section 7); signed-in owner only; timeline in the customer move view. | Public links, messaging, identities unless approved. Separate release approval. |
| T8 | **Connected verification** (`servicios-connected-verification.md`) | — | T1–T7 that were approved | Connected scenarios over merged work; no-SQL publish-and-retest guide for the owner. | Full-platform runs, production changes. |

Suggested order: T1 → T2 and T3 in parallel → T4, T5, T6 → T7 → T8.
T1, T2 and T5 can proceed with only D2, D9 and D10 answered.

---

## 10. Acceptance matrix

Every row must hold for the named task to be accepted. "Unchanged" rows are
regression checks on behaviour that exists today.

| # | Scenario | Expected result | Task | Decision |
| --- | --- | --- | --- | --- |
| A1 | Open a service in `preparing` | Badge and strip both show Preparación · En preparación; no "Programado". | T1 | D2 |
| A2 | Open a historical `finished` service | Shown as historical physical work; no approvals, completion evidence or closure invented; no actions offered. | T1 | — |
| A3 | Unknown saved stage | "Etapa sin clasificar"; never shown as confirmed. | T1 | — |
| A4 | One approval recorded | Stage shows En preparación; the other team named as next responsible. | T2 | unchanged |
| A5 | Address changes after both approvals | Both approvals shown invalidated with reason; evidence kept; stage returns to En preparación. | T2 | unchanged |
| A6 | Service 30 hours away, not ready, city in another timezone | Amber, computed in the service city's local time; stage does not move. | T2 | D9 |
| A7 | Record Equipo en origen before Equipo en camino | Rejected. | T3 | — |
| A8 | Same step submitted twice with the same key | One event; second call returns the first result. | T3 | — |
| A9 | Step recorded 40 minutes after it happened | Both times shown and labelled; neither presented as live location. | T3 | — |
| A10 | Wrong step corrected | Original remains visible as corrected; new event has reason and actor; main stage not moved backwards. | T3 | — |
| A11 | Mover records a step that coincides with `start` | Under D1 (a)–(c) the progress event is saved, the main stage and official start time do not change, and the screen shows start pending Operations. Only option (d) would differ. | T3 | D1 |
| A12 | Mover removed from the assignment mid-move | Their access and ability to record stop immediately; earlier events remain attributed. | T3 | unchanged |
| A13 | Delay recorded during En traslado | Substage unchanged; delay visible internally. | T3 | — |
| A14 | Pause during Cargando, then resume | Returns to Día de mudanza at Cargando after both approvals are current; earlier events intact. | T3 | unchanged |
| A15 | No update for longer than the threshold | Internal "sin actualización reciente"; no step invented. | T3 | D5 |
| A16 | Mudanza terminada without evidence or without the two lists | Rejected. | T3 | unchanged |
| A17 | Mudanza terminada recorded | Exactly one completion record; quote becomes Cerrada – Realizada once; credit stays with the salesperson at confirmation. | T3 | unchanged |
| A18 | Close with an unresolved outstanding item | Rejected with the item named. | T4 | D6 |
| A19 | Close by a user without the CX closure permission (including Operations) | Rejected. | T4 | — |
| A20 | Close succeeds | Stage Cerrado; completion time, sale outcome and credit unchanged. | T4 | D6 |
| A21 | Feedback requested but nothing sent | Shown as "solicitado, no enviado"; never as delivered. | T4 | D12 |
| A22 | Amendment settled, not adopted | Service shows "pendiente de aplicar"; date, resources and readiness unchanged. | T5 | — |
| A23 | Amendment adopted with a new date | Readiness invalidated through the existing rule; original agreement still shown unchanged. | T5 | — |
| A24 | Cancel before start | Existing finance flow; reservations released once; service Cancelado; history kept. | T6 | unchanged |
| A25 | Cancel after start | Blocked with a plain explanation, unless D8 defines a claims process. | T6 | D8 |
| A26 | Customer opens their move during Cargando | Sees only allow-listed fields; no notes, identities, photos, incidents or prices. | T7 | D4 |
| A27 | Customer opens another customer's or another company's move | Denied by the server. | T7 | — |
| A28 | Customer view of a paused or stale move | Truthful last-update time and generic wording; no estimate. | T7 | D4 |
| A29 | Connected journey: booking → both approvals → all substages → completion → closure | One service throughout; each guard holds; synthetic evidence reported separately from published-site evidence. | T8 | — |

---

## 11. What approval of this package does and does not do

* Approving it records the owner's answers to D1–D12 and lets the matching
  drafts in section 9 be updated and offered for build, one by one.
* It does **not** start any build, change any saved stage, grant any role,
  enable any message, refund, charge or customer view, or backfill history.
* The separate service visibility repair is independent of this package and is
  not duplicated or altered by it.
