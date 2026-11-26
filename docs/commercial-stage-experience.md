# Commercial stage experience and integration contract

Expediente de consulta implementado y reconciliado campo por campo:
[Todos los detalles — inventario de campos](quote-detail-field-inventory.md).
Este expediente no constituye un segundo flujo comercial.

Implemented outcome extension and release gates:
[Commercial outcomes](commercial-outcome-contract.md). The forward lifecycle is
Nueva → En revisión → Enviada → Confirmada (booking) → Cerrada (performed).
Perdida branches before confirmation; Cancelada branches after confirmation.
Cancellation sales amounts remain pending owner approval.

Status: **implementation specification, not implemented behavior or activation approval**.
The guided En revisión implementation and its live-contact/frozen-recipient
boundaries are documented separately in [Guided review contract](guided-review-contract.md);
that implementation does not activate later-stage features described here.
Repository reconciliation: 2026-10-24. Scope: ES/EN staff screens, commands,
evidence, integration gaps and acceptance/release gates. No application, canvas,
role grant, database migration, provider call or customer communication is changed.

Forward compatibility: [Partner sourcing workflow](partner-sourcing-workflows.md)
separates Commercial selection from partner acceptance, resources and sending.
Its authority section incorporates the later **Complete Commercial Outcome Logic**
contract (Confirmada → Cerrada and post-confirmation Cancelada); the six-stage
source reconciliation below predates that queued extension and is not authority
to omit it from new sourcing. Financial approvals remain unchanged.

## 1. Authority, terminology and source hierarchy

The experience is **Nueva → En revisión → Enviada al cliente → Confirmada**,
with **Perdida** and **Cancelada** as distinct outcomes. Wizard drafts remain
in capture outside this funnel. Expiry is an offer/payment indicator, not another
commercial stage. Service execution is a separate lifecycle.

The binding financial decisions remain in
[the approved policy](quote-lifecycle-policy.md) and
[its selection record](quote-lifecycle-approved-policy.json). This specification
neither supersedes that approval nor enables any unapproved exception.
The [compatibility report](quote-lifecycle-compatibility.md) is a dated historical
inventory, not a description of everything currently implemented. Use the current
source reconciliation below for implementation planning; retain the report and
[migration contract](quote-lifecycle-payment-migration.md) for historical mapping
and separately approved cutover.

| Meaning | ES screen copy | EN screen copy | Current commercial key |
| --- | --- | --- | --- |
| Submitted intake | Nueva | New | `submitted_new` (policy concept `new`; do not rename stored keys) |
| Active call/review | En revisión | In review | `under_review` |
| Evidence-backed offer send | Enviada al cliente | Sent to customer | `sent` |
| Payment-backed sale | Confirmada | Confirmed | `confirmed` |
| Unpaid closure | Perdida | Lost | `lost` |
| Cancellation with obligations retained | Cancelada | Cancelled | `cancelled` |
| Capture only | Borrador | Draft | `draft` |
| Unresolved historical evidence | Requiere conciliación histórica | Historical reconciliation required | `needs_review` |

`acceptedAt` on final-offer **delivery state means transport provider acceptance**,
not the customer's agreement. The latter is a separate exact-revision decision.
No click, PDF generation, copied URL, browser redirect, partner acceptance or
service status proves customer acknowledgment, a send, settled money or a reservation.

## 2. Current journey: reuse and exact gaps

All findings here are source-level, not verified production behavior.

| Surface / source | Implemented foundation to retain | Required change / limitation |
| --- | --- | --- |
| `AdminQuoteDetails.tsx`, `QuoteLifecycleSummary.tsx` | Persistent identity/owner/amount/deadline/progression above Stage, Details, Activity and Finance tabs; explicit verification state | Retain compact placement. Stage workspace must become actual work, not only links. Never copy the full editor or finance workspace into the summary |
| `AdminCommercialLifecycle.tsx`, `CommercialGuardControls.tsx` | Stage messages, details editors, inventory, attachments, review/recalculate, explicit assignment/reopen/follow-up controls | New is not yet the specified complete read-only intake with atomic claim. Existing assignment and review transition are separate commands. Existing stage workspace still primarily routes to other tabs |
| `server/routes.ts` review workspace; `finalOffers.ts` | Versioned intake/inventory/services/add-ons edits, review group fingerprints, documented access/contact, calculation, locked final-review preparation | Compose these into the call workspace; add explicit maneuver and agreed-price evidence. Current calculation is not proof of route/traffic, maneuver pricing or actual capacity availability |
| `FinalQuoteReview.tsx`, `finalOffers.ts`, `finalOfferRouter.ts` | Immutable snapshot, approved policy/start/timezone, ES/EN PDFs, preview/send, durable email acceptance and reconciliation | Connect staged preparation to Toku creation and one controlled pre-send link binding. Current PDFs and payment request are created during preparation; no managed Toku binding command exists |
| `OfferFinanceWorkspace.tsx`, `QuoteFinancePanel.tsx`, `quoteFinance.ts` | Receipt ledger, finance authority, revision follow-ups, effective deadlines, exceptions, cancellation/refunds, supplemental charges | Prioritize existing evidence/actions in Sent and Confirmed; expose prerequisites clearly. Additional-charge controls are not the original-offer receipt workflow |
| `toku/links.ts`, `toku/worker.ts`, `toku/webhooks.ts`, `tokuRouter.ts` | Exact-offer debt/link validation, durable approval/execution intents, guarded public checkout, signed-event settlement | Quote preparation/link creation/delivery are disconnected. Copy returns an authorized path; it is not proof of activation, payment or sending. Reconciliation lists are not settlement authority |
| `quoteLifecycle.ts`, `serviceOperationsRouter.ts` | Quote lock, commercial version, keyed commands, explicit owner audit, guarded reopen | Add atomic claim-and-review; remove any alternate transition path that could skip its owner assignment. Reassignment stays explicit; GET/open/tab switch is never a write |
| `quoteFinance.ts`, `serviceOperations.ts`, `dispatchService.ts` | Full verified payment + acknowledgment confirmation, unique quote/service link, collection/checklist/timeline, tentative vehicle/crew reservation infrastructure | Complete operational snapshot, revalidate reservation promotion/conflicts and add durable confirmation notification. Current service snapshot is not the entire reviewed offer/access/attachment packet; linking a proposed assignment is not fleet confirmation |

Reuse these components/services and their ledgers; do not introduce a parallel
offer, receipt, service or messaging database. Existing legacy compatibility
branches remain explicitly identifiable; they must not supply guessed evidence.

## 3. Shared shell and interaction rules

Order: page identity/back navigation → **compact persistent lifecycle summary**
→ tabs → active workspace. Summary contains reference, customer, current owner,
amount with currency and basis (estimate versus current offer), effective deadline
with timezone, verified stage and one-line next action. No forms, send buttons,
receipt editor, policy settings or multi-card operations panel belongs there.
If a summary value is unavailable, show “No disponible / Unavailable”, not zero.
Terminal outcomes show their actual label without implying all linear steps completed.

Tabs: **Etapa / Stage**, **Detalles / Details**, **Actividad / Activity**,
**Ofertas y pagos / Offers and payments**. Details remains a complete shared
read view in every stage. An allowed edit opens the same versioned editor used
by Stage, not a competing independent form. Activity contains actor, timestamp,
reason, revision and evidence references; customer-visible versus internal notes
are explicitly distinguished. Finance remains the detailed authoritative view.
Stage may embed the relevant existing finance section using the same query and
command contracts; it must not expose privileged data through a weaker projection.

One primary stage action at a time; secondary tools use outlined buttons or
progressive disclosure. State-changing buttons require server-confirmed capability
and prerequisites, not a role-name check. Explain disabled actions next to the
control; don't rely on a hover-only tooltip. Missing permissions do not grant access
through a direct URL, alternate tab, keyboard shortcut or generic stage endpoint.

### Common states and accessibility (all stages, both languages)

| State | Required presentation and behavior |
| --- | --- |
| Initial load | Label “Cargando cotización / Loading quote”; skeletons for unread sections, no interactive mutation defaults |
| Stage verification pending/error | “Verificando etapa / Verifying stage” or “No se pudo verificar la etapa / Stage could not be verified”; no inferred progress or stage mutations. Retry refreshes authoritative evidence, not a fallback stage |
| Section failure | Inline “No se pudo cargar [sección] / Could not load [section]” with Retry; distinguish unreadable from successfully empty. Failed service query is not “no service”; failed ledger query is not unpaid |
| Saving | Disable duplicate submit, retain form and operation identity, announce “Guardando / Saving”; do not optimistically claim a stage transition or settlement |
| Stale version | “La cotización cambió. Actualiza para continuar / Quote changed. Refresh to continue”; preserve local input separately for comparison, never overwrite concurrent edits automatically |
| No permission | “No tienes permiso para esta acción / You do not have permission for this action”; no secret evidence or active mutation control. Recheck on submit |
| Success | Announce the actual result, refresh stage/owner/review/finance/service/activity together as relevant; retain context/focus, not a generic success that implies delivery/payment |
| Unknown network outcome | “Resultado sin confirmar. Revisa la operación / Outcome unconfirmed. Review operation”; inspect saved intent and reconcile before replaying any external side effect |

Desktop uses two columns only where reading order stays logical; mobile stacks
the same sections. Summary stops sticking when it occupies too much viewport,
as the existing height-aware component does. At 320/390px and 200–400% zoom, tabs
and action labels wrap or have discoverable keyboard-reachable overflow; no page
horizontal scrolling or pinned action obscures fields. Tab roles/selected state,
arrow keys/Home/End, visible focus, logical headings, field labels, inline error
associations, non-color status text and polite result announcements are required.
Dialogs trap and restore focus; Escape cancels only uncommitted input. Unsaved
changes warn on quote/tab navigation; new quote identity resets local forms and
pending operation references. No automatic save on blur. Dates display timezone;
stored instants are UTC and ambiguous/nonexistent local times cannot be submitted.

Existing Draft backlog work is referenced, **not duplicated**:
“Actualizar la etapa cuando otro administrador modifica la cotización” (#89),
“Distinguir una etapa vigente de una etapa que no pudo verificarse” (#90), and
“Keep quote tabs reachable with enlarged text and browser zoom” (#138).
Their implementation/verification is a dependency, not claimed complete here.

## 4. Stage screen specification

### 4.1 Nueva / New — complete read-only intake

Title **Solicitud recibida / Request received**. Display in this order:

1. **Cliente y origen / Customer and source**: contact name/email/phone, linked
   customer and company where authorized, channel/partner, submission time,
   immutable original creator and current follow-up owner shown separately.
2. **Ruta y fechas / Route and dates**: complete origin/destination, move mode,
   selected date or flexible window, preferred and blocked dates, branch/storage
   context including saved size/measurement overrides and their provenance.
3. **Inventario y alcance / Inventory and scope**: every item, quantity, room,
   category and notes; requested core/add-on services, quantities and customer notes.
   Use exact service IDs; preserve historical selection labels and snapshots.
    Show estimated inventory m³/kg, per-item category-average evidence and coverage
    separately from recorded operational vehicle/crew requirements. Exact configured
    category keys may support an explicitly labeled estimate; names, prices, default
    densities and unknown categories cannot supply measurements. Partial totals are
    not complete load requirements. Preserve capture/recalculation snapshots only
    while they match the saved inventory; otherwise identify current configuration
    estimates and missing measurements. Storage m² is not inventory m³.
4. **Archivos y estimación / Files and estimate**: authorized attachment preview/
   download, capture-time estimate/range/currency labeled preliminary, known
   access requirements, missing fields and unanswered questions.

No field editor, recalculation, fleet reservation, final-offer creation, link,
payment action or generic stage selector. Unknown data reads **No proporcionado /
Not provided**, distinct from **Ninguno / None** explicitly recorded by the customer.
Expand long lists inline; never truncate the only view of inventory or notes.
Attachments that fail to load have their own retry, not an empty-files claim.

Only primary action: **Pasar a Revisión / Move to review**. It atomically makes
the authenticated actor follow-up owner and starts review (§6.1). Supporting
text: **Al continuar serás responsable del seguimiento / Continuing assigns you
as follow-up owner**. Existing assigned owner is visible; claim confirmation
explicitly discloses replacement, never silently takes over. A changed owner
since load produces a conflict instead. Read-only Details/Activity navigation
and authorized structured closure remain secondary, not alternative stage shortcuts.
Do not add a second “Revisar intake” button that merely sends the operator to
Details; the complete read-only intake belongs here. A background stage refresh
retains the last successful stage consistently in the summary, tab and workspace.
A failed verification is an explicit error and never a new Nueva classification.

### 4.2 En revisión / In review — customer-call workspace

Title **Revisión con el cliente / Customer review**. Default order:

| Section (ES / EN) | Concrete controls and boundaries |
| --- | --- |
| Contacto y llamada / Contact and call | Click-to-open contact tools do not record successful contact. Record who participated, when, channel, outcome and evidence reference. Reassignment is a separate reasoned action |
| Datos acordados / Agreed details | Inline section Edit → Save/Cancel for contact, route, date/window, inventory, services/add-ons, storage and customer notes using the existing versioned review editor. Preserve missing/explicit-none distinction |
| Accesos y maniobras / Access and handling | Origin and destination floor, elevator dimensions/availability, parking/distance, entry restrictions; stairs, carry distance, hoist/disassembly/fragile or heavy items, required crew/equipment, evidence and explicit “Sin maniobras especiales / No special handling”. Unknown → pending assessment, not no charge. Operational assessment is not a reservation |
| Disponibilidad / Availability | Show check source, time, route/date/capacity scope and result; “Disponibilidad preliminar / Preliminary availability” until actual resource hold evidence exists (§6.5). Recheck invalidated dates/scope; operational actions only with existing capabilities |
| Cálculo y precio acordado / Calculation and agreed price | Show current estimate/range separately from proposed exact subtotal, itemized add-ons, taxes, fees and total/currency. Recalculate only saved validated scope. Record negotiated amount, actor, customer participant, time, reason for difference and review-version reference; do not invent discount authority or rates |
| Validación final / Final validation | Existing inventory/route/timing/contact/scope/pricing checklist, evidence per group and current calculation fingerprint. Link each missing prerequisite to its section |
| Oferta y envío / Offer and send | Prepare immutable revision, create/bind managed link where authorized, preview exact ES/EN outgoing artifact and recipient/channel, then explicit send. No click both freezes unknown terms and silently sends |

Primary is **Guardar revisión / Save review** while editing, then **Preparar
oferta / Prepare offer** when complete, then **Vista previa y envío / Preview
and send** after preparation. Recalculate, log contact, attachments and operational
availability/hold tools are secondary. A prepared offer is visibly **Preparada ·
no enviada / Prepared · not sent**; stage stays In review until durable send evidence.

Call agreement copy: **Acuerdo documentado en llamada; falta aceptación de esta
versión por el cliente / Call agreement recorded; customer acknowledgment of
this revision still required**. The staff note does not set the customer's
`accepted` decision or authorize payment confirmation. An agreed price is a
proposal, not a separately verified payment or approved discount policy.
Add-on prices must be configured/authorized; no sample prices, unsupported
manual service totals or automatic new rates. Any maneuver-cost modeling not
covered by existing configuration requires explicit reviewed pricing, not a
fabricated calculation result.

### 4.3 Enviada al cliente / Sent to customer — collection and exceptions

Title **Pago y seguimiento / Payment and follow-up**. Order:

1. Current immutable offer/revision/amount/currency; per-channel send evidence
   and customer acknowledgment shown separately. Preview/download the same artifact.
2. **Pago / Payment**: expected, recorded, verified and balance totals; effective
   deadline and timezone; receipt rows and exception status. Primary **Registrar
   comprobante / Record receipt** for eligible operators when evidence is available,
   otherwise **Registrar seguimiento / Record follow-up**. Finance validation is
   shown only to finance-authorized actors. Never a “Mark paid/Confirm” shortcut.
3. **Vigencia y seguimiento / Validity and follow-up**: time remaining/expired,
   revision-specific attempts/outcomes and evidence, next action. Reminders are
   records or explicit guarded sends, never implied automatic messages.
4. **Excepciones / Exceptions**: missing acknowledgment, partial/late/excess/
   currency/duplicate/reversed funds, unresolved send, expired payment, customer
   change request, deactivation pending. Give a responsible team and safe next step.
5. Read-only terms/details and tentative reservation status; secondary controlled
   revise/reopen, supervised Lost/cancellation, finance and Activity.

Full verified payment without acknowledgment reads **Pago verificado; falta
aceptación del cliente / Payment verified; customer acknowledgment pending**,
not Confirmed. A receipt upload reads **Comprobante recibido; pendiente de
validación / Receipt recorded; validation pending**. Expiry disables checkout/
acceptance immediately but leaves Sent. Only the existing loss rules may close it.
Deliberate reminders reuse a durable revision/channel/recipient-bound identity and
recheck payment, cancellation, supersession and effective validity immediately
before dispatch. Suppress a stale payment CTA after payment or expiry; do not
send an already queued reminder just because it was eligible when clicked.
Manual sharing does not automatically count as an evidenced closure follow-up.

### 4.4 Confirmada / Confirmed — evidence and service handoff

Title **Venta confirmada / Sale confirmed**. Top status explicitly separates
**Venta pagada / Paid sale**, **Reserva operativa / Resource reservation** and
**Aviso al cliente / Customer notification**.

Show verified payment evidence and exact customer acknowledgment, immutable offer,
confirmation time/owner, linked **Servicio / Service** reference and reciprocal
quote link, agreed route/date/timezone/scope, reservation/assignment outcome and
customer confirmation-message state. Primary **Abrir servicio / Open service**
when available and permitted. If operations needs attention, surface **Asignación
pendiente de Operaciones / Assignment pending with Operations** alongside it;
do not pretend fleet is secured. Unauthorized users see only the authorized
service reference/status, not an accessible operational editing link.

No second “confirm sale” button and no paid intake editing. Secondary finance,
customer-message evidence/recovery and structured cancellation/refund actions
retain their own permissions. Missing service evidence reads **Entrega a
Operaciones sin verificar / Operations handoff unverified** with authorized
repair/retry, not “Create another service”. Notification failure does not remove
confirmation or change receipts.

### 4.5 Perdida / Lost and Cancelada / Cancelled

**Perdida / Lost**: reason code/notes/evidence, actor/time, last revision,
follow-up history, proof of unpaid closure and external-link deactivation status.
Primary **Revisar para reabrir / Review for reopening** only when server permits;
commit requires a reason, no funds/uncertainty/service and controlled supersession.
It returns to Review with a fresh offer, never an expired link. Read-only history
remains accessible even when reopening is blocked.

**Cancelada / Cancelled**: initiator/reason/evidence, requested/approved times and
actors, frozen policy/calculation, retained payments, refund eligibility versus
authorization versus execution, remaining obligations and released resources.
Primary **Revisar obligaciones / Review obligations** opens the authorized finance
view. Refund approval is not refunded money; **Autorizado · sin ejecutar /
Authorized · not executed** and **Completado con evidencia / Completed with
evidence** remain distinct. No automatic reopen of a paid cancellation.
Pending cancellation before approval is an exception on the current stage, not
a premature Cancelled label.

## 5. Action, authority and evidence matrix

Capabilities below mean active authenticated access, authorized record scope and
fresh server checks. **Q** = existing `requireAdmin` + `module:quotes` +
`canManageQuotes` guards (including existing superadmin wildcard semantics).
**F** = Q plus `capability:quotes:finance`; **S** = Q plus
`capability:quotes:supervise`; **A** = active superadmin approval authority.
Existing wildcard checks remain; no new grants are created. **P** = existing
Payments module access for Toku; live approval additionally requires A and
provider/outbound release. **O** = existing scoped operational/resource access;
do not infer O from Q or vice versa.

Commercial, Ventas, Operations and Admin participate **when their active
capabilities allow the action**, not simply because of the named role.
Sales workspace/assisted capture access remains its existing contract; it is
not a finance grant. Several service routes currently reuse Q: downstream work
must reconcile real route guards with intended operational capabilities rather
than silently broadening access or inventing a new grant to compensate.
UI flags such as `canVerify`, `canSupervise` and `canApprove` are presentation
evidence only; submit must reauthorize. An unavailable flag is denied, not true.

| Action | Authority | Prerequisites / evidence | Side effects | Failure / retry presentation |
| --- | --- | --- | --- | --- |
| Read intake/Details | Existing authorized quote read | Valid quote ID and access; verified projection for stage | None, including no owner claim | Section retry; unavailable is not empty |
| Move to review | Q; actor eligible to own quote | Verified New, versions, disclosed owner, authenticated actor, key | Atomic owner + stage + audit/history (§6.1) | Conflict shows current owner/stage; exact replay uses same key |
| Reassign follow-up | Q, current eligible target; existing scope | Explicit target/reason, expected commercial version/key | Owner change with before/after actor audit; creator/attribution unchanged | Stale/ineligible → no write; reload candidates |
| Save/edit/validate/recalculate | Q | Review dispatch quote, no linked service/frozen-offer lock, expected review version, complete validated saved groups | Existing invalidation and calculation/check fingerprints | Preserve local input; reload/compare after conflict |
| Record call agreement/price | Q, existing price authorization only | Participant/time/channel/evidence, amount/currency, reason, saved review version | Internal review evidence; invalidate if material inputs change | Incomplete → field errors; never customer acknowledgment |
| Check availability / hold resources | O for resource operations | Exact dates/route/capacity; hold also resource identity, live conflict checks and validity | Check is read-only; actual hold writes tentative reservations/audit | Unavailable/expired/conflict explicitly labeled; no fabricated hold |
| Prepare and preview offer | Q; S for urgent/extended deadline | All current review checks/calculation, exact breakdown/terms, approved policy/start/timezone; payment instructions/authorization | Immutable revision and ES/EN artifacts, still Review | Preparation needs durable identity for safe retry; inspect existing result before creating another version |
| Create/bind Toku link | P + Q/record access for linked quote; A for live operation approval | Current prepared revision, MXN amount/deadline, enabled methods/channel, exact operation payload/hash | Durable link intent; controlled binding before send (§6.3) | Simulation/approval/pending/open/review shown truthfully; no automatic recreate |
| Send final offer | Q; authorized transport and release | Exact current artifact/recipient/revision, bound request ready, valid deadline | Durable transport intent/acceptance → Sent/payment window | Explicit rejection permits same-payload retry; unknown → reconcile, no resend |
| Record original manual receipt | Q via existing finance endpoint | Exact offer, amount/currency, reference/evidence/effective time, fee evidence/key | Ledger row pending or reconciliation; no confirmation | Replay same identity/payload; mismatch denied |
| Validate/reconcile non-Toku receipt | F | Real external evidence; current send/window/revision; explicit reconciliation for exceptions | Receipt verification, conditional full-payment confirmation | Unallocatable funds remain review; partial is not confirmation |
| Settle Toku | Authenticated provider event processor only | Verified signed webhook, pinned account/link/transaction/revision/amount/time; idempotent event | Existing provider receipt + conditional confirmation | Missing event → discrepancy/fresh webhook replay; no staff “paid” assertion |
| Customer acknowledge | Verified customer, own quote | Exact current sent revision, reviewed terms, valid payment window | Revision decision; conditional confirmation if payment already verified | Stale/expired → current offer explanation; never reuse call note |
| Record follow-up / close Lost | Q to record; S for manual Lost; approved guarded worker for automatic loss | Current revision, distinct real contact evidence; expiry closure needs +24h and two post-expiry attempts, no funds/uncertainty | Evidence row / structured loss history | Too early/insufficient evidence/funds → blocked with exact reason |
| Reopen unpaid quote | Q under current server guards | Reason/version/key; no financial/service obligations; safe link deactivation/supersession | Review/new review version, invalidates old offer/decision | Ambiguous send/link → reconcile first; never silently reactivate debt |
| Cancel / approve / refund | S requests; A financial cancellation approval and every refund | Existing frozen-policy/evidence/funds checks; managed refunds also P/provider outcome | Retained cancellation, released resources, separate refund intent | Unknown/extra funds → individual review; success only with outcome evidence |
| Ensure service / notify | Evidence-backed system; authorized recovery only | Committed paid confirmation/exact acknowledgment | Unique service, validated reservations, unique notification intent (§6.6) | No duplicate service/send; failed/unknown/suppressed shown separately |

## 6. Command and integration contracts

### 6.1 Atomic claim-to-review

The single commercial command boundary implements the semantic
`claim_review` command. Request: quote ID, expected commercial version,
idempotency key and reason. The UI shows the current owner and requires explicit
claim confirmation; the commercial version protects against an intervening owner
change. The **server session supplies actor identity**;
no client-supplied owner may choose a different reviewer.

Under the existing quote lock/transaction: reauthorize active actor and ownership
eligibility; replay an identical prior key before stale-version rejection; reject
key reuse with a different actor/payload; require a submitted `submitted_new`
workflow classification (including unresolved historical Nueva) and matching
commercial version. Existing offers, frozen/sent commitments, receipts, uncertain
or refunded funds, services and outcome evidence do not block this transition.
Optional commercial evidence schema/verification failure does not prevent the
core stage-and-owner save. Core quote, owner, authorization and persistence errors
remain errors. Positively verified other stages and drafts remain ineligible.
Historical initialization is not a submission or new employee sales credit.
Set follow-up owner to actor and commercial/workflow stage to Review atomically,
advance the authoritative concurrency version through the existing guard mechanism,
and append audit/activity/history with previous/new owner, stage, actor and time.
Any failure rolls back **both** assignment and transition. Return canonical
stage/owner/versions/action ID, not sensitive intake or payment links.

Two concurrent claimants: one wins; the other sees **Ya está en revisión por
[responsable] / Already in review with [owner]**, with no owner overwrite.
Retry after timeout first resolves the same action key; it must not claim again.
Existing generic transition aliases must delegate to this boundary for New →
Review or reject that move. Do not chain `assign` and `transition` HTTP requests.
Later reassignment is an explicit, reasoned, audited command, not opening,
reading, responding to a customer or entering a tab. Original creator and
historical owner-at-send/confirmation attribution are never rewritten.

`0072_review_entry_ownership.sql` replaces only the unresolved-initialization
helper from `0064`; it performs no data changes. Install it only through a
separately approved target-specific rollout, never via startup or a staff request.
The claim audit retains the pre-entry offer version/time boundary. Existing frozen
revisions at or before that boundary keep the review editor, recalculation and
replacement-offer paths locked unless separately superseded by an authorized
workflow. No offer is superseded, no payment status is reset, and no service is
created or removed when taking review ownership.

### 6.2 Review invalidation and immutable revisions

Reuse `expectedReviewVersion`, saved group fingerprints and scope-based
calculation fingerprint. Inventory, route/access, timing, contact or scope edits
invalidate affected validations; pricing inputs invalidate calculation/pricing
approval and any agreed-price evidence tied to old scope. Unchanged groups may
retain matching evidence; a global checkbox cannot bypass missing data.
Save → validate relevant groups → recalculate current saved scope → validate
pricing → record current agreed proposal → prepare.

Every final proposal is an exact amount/currency with subtotal + taxes + fees
and configured add-ons counted once. Call agreement never bypasses financial
policy, exact customer acknowledgment or disclosure. The current recalculator
must be labeled for what it actually computes, not a confirmed maneuver/fleet
quote. New assessment/pricing fields require deliberate fingerprint/snapshot
coverage before they can affect an offer.

Prepared/sent terms, inventory, scope, prices and policy are immutable. No inline
edit of a sent snapshot. Controlled revision requires resolved sending, no funds/
uncertainty/service, explicit reason and safe prior link disposition. Supersede
without deletion; prepare a new revision and obtain new acknowledgment.
Catalog edits cannot retroactively change sent commitments. Unsupported workflow
modes stay readable but cannot use dispatch final-offer preparation by guessing
mode; retain their existing guarded path pending an explicit implementation choice.

### 6.3 Prepare → Toku create → controlled binding → preview → send

This sequence closes a real circular integration gap: Toku needs an existing
offer ID, while today's preparation freezes payment instructions and PDFs.
Do not precreate an unbound debt or paste an inferred checkout URL into a frozen PDF.

1. **Prepare once** with the reviewed commercial terms and authorized instructions,
   approved amount/currency/deadline/start/timezone. Persist immutable offer ID,
   review fingerprint, preparation identity and ES/EN artifacts. Record managed
   payment as awaiting binding in the new orchestration, not ready to send.
2. **Create revision-bound Toku intent** using that ID, exact MXN total, customer,
   selected enabled methods and expiry no later than disclosed offer deadline.
   Reuse existing idempotency/one-active-debt constraints and approval/dry-run gates.
   Prefer copy-only provider creation for this composed offer send: it suppresses
   a separate provider-triggered message. Any explicit provider delivery is its
   own channel intent, not a second invisible send.
3. **Resolve operation state**. A simulation, approval-required, pending or
   unresolved operation is not a usable live link. Obtain only the server's
   authorized link-action path and persisted provider readiness evidence.
   Do not construct a token path from record IDs or claim a copied path is payable.
4. **Bind once before dispatch** under quote/link locks with deterministic lock
   order consistent with provider settlement/resource operations. New binding
   command requires expected versions, exact offer/link IDs, operation identity,
   ready status and amount/currency/deadline/customer match; Q + P or equivalent
   existing authorized orchestration is required. Reject superseded/cancelled/
   expired offers, funds, any send intent/acceptance or already conflicting binding.
5. **Preserve immutability**: append a one-time binding manifest to the offer's
   delivery evidence, identifying the authorized payment path, link/operation,
   artifact hashes, actor/time and commercial snapshot hash. Do not update
   commercial terms or overwrite the original artifact history. Generate a bound
   ES/EN artifact pair once and select it as the outgoing pair; original unissued
   preparation artifacts remain retained. Exact replay returns the same manifest.
   Any subsequent link/terms change needs safe supersession and a new offer.
6. **Preview and explicitly send** the bound pair with exact recipient/language/
   channel and payment request; bind the send key/hash to that manifest. Update
   email rendering, PDF selection, customer PDF/checkout and provider reconciliation
   to consume the same manifest. No stale PDF from the original preparation
   may be sent or mistaken for the bound artifact during reconciliation.

These steps require orchestration/binding/artifact-selection implementation;
they are not already supported by `prepareFinalOffer` or `createLink`. A missing
binding/readiness condition must fail closed. A manually authorized non-Toku
request follows existing instructions/authorization/evidence handling without
masquerading as Toku. Stripe remains intact; this contract does not replace it.
If the managed binding branch is not delivered, keep it disabled and clearly
label the supported manual path rather than claiming full Toku integration.

### 6.4 Truthful delivery and retry

Per channel, distinguish **No enviado / Not sent**, **Preparado / Prepared**,
**Pendiente / Pending**, **Simulado · no enviado / Simulated · not sent**,
**Bloqueado / Blocked**, **Aceptado por proveedor / Provider accepted**,
**Entregado / Delivered**, **Leído / Read**, **Fallido / Failed**, and
**Sin resolver / Unresolved**. Delivered/read require actual authenticated
provider evidence. Email acceptance does not imply WhatsApp acceptance or reading.

Reuse final-offer durable email send/reconciliation: the exact recipient,
revision, language, attachment hashes and operation key are stable across retries.
A timeout/crash after dispatch becomes unresolved; reconcile the original provider
acceptance, not a fresh send key. Definitive preflight/rejection is safely retryable
with the same payload. A new channel is a separate deliberate operation.

WhatsApp button launching a composer or copying text reads **Abrir WhatsApp /
Open WhatsApp** or **Copiar mensaje / Copy message**, never “Sent”. A staff-recorded
manual contact remains evidence of a reported contact, not authenticated provider
delivery and cannot establish Sent on its own. Automated revision-bound WhatsApp
sending needs its own durable intent, approved template/consent/recipient/channel
guards and provider receipt integration; until implemented/released, disable that
send choice with **Envío integrado no disponible / Integrated sending unavailable**.

First accepted revision-bound send freezes the effective deadline to the earlier
of first success +48h, service −24h and the already disclosed earlier deadline.
No resend extends it. Before acceptance, stage remains Review even if the provider
link already exists. If a different enabled channel first establishes acceptance,
it must satisfy the same evidence/window contract; channel race must not reset time.
Display application expiry separately from provider deactivation evidence. If a
provider session outlives the effective local window, deny local checkout and
queue guarded external expiry/reconciliation; do not claim the provider debt was
voided merely because a local button became disabled.

### 6.5 Availability, tentative hold and confirmed reservation

| Evidence | ES / EN status | What may be promised |
| --- | --- | --- |
| No current check / failed read | Sin verificar / Unverified | Nothing about availability |
| Timestamped route/date/capacity query only | Disponibilidad preliminar / Preliminary availability | Indicative result only; no resource is blocked |
| Actual persisted, active, unexpired vehicle/crew rows linked to assignment | Reserva tentativa hasta [fecha] / Tentative hold until [time] | Only those resources/time window; expose hold expiry and incomplete crew/fleet |
| Paid sale plus valid accepted assignment and revalidated promoted rows | Reserva confirmada / Confirmed reservation | Only actual secured resources; service creation or assignment proposal is insufficient |
| No assignment, proposed assignment, expired/released hold, capacity shortfall or conflict | Pendiente de Operaciones / Operations action required | Paid sale is confirmed; fleet/crew is not confirmed |

Changing route/date/capacity invalidates the availability result and requires
operational recheck/release-rehold through existing resource locks. A hold is an
explicit authorized operation, not a side effect of opening Review or saving a
preferred date. No new hold duration, guarantee or automatic selection policy
is approved here; use existing configured rules or leave the action disabled.

### 6.6 Payment confirmation, service and notification handoff

Use the existing ledger confirmation entry point from both orderings: verified
money then customer acknowledgment, or acknowledgment then verified money.
Require current sent revision/provider acceptance, full verified exact-currency
total, valid effective window, exact customer acknowledgment and no cancellation/
blocking exception/reversal. No mover prerequisite; no manual stage shortcut.

Under the shared quote transaction, use the unique quote/service identity and
retain confirmation actor/time/owner; complete the operational handoff snapshot
from the exact reviewed offer: route/date/start/timezone, inventory/quantities,
access/manoeuvers/hours, scope/add-ons, agreed total/terms/policy, customer contact,
authorized attachment references, offer and payment-evidence references. Operational
updates are separate history, never mutations of the frozen commercial commitment.
Reuse/update only the existing linked service under explicit consistency checks;
do not select an arbitrary “latest” offer or create another service on retry.

Under resource locks recheck accepted assignment, reservation validity, capacity,
dates and conflicts before promoting **only eligible existing tentative rows**.
Missing/conflicting/expired resources create a durable operations exception/action
with service/quote references. They do not roll back legitimate paid confirmation,
invent confirmed rows, claim a mover is assigned or trigger automatic mover selection.
An actual service/audit transaction failure rolls back its partial writes; retain
received evidence and expose confirmation/handoff pending recovery with the same
identity. Never report a fully completed handoff before commit.

Persist a unique notification intent keyed to committed confirmation/service,
channel and approved template version in the same successful handoff transaction.
Dispatch only after commit through existing guarded transport infrastructure.
Message must state paid sale versus actual assignment/reservation truth and exact
service details; never promise secured fleet for an operations exception.
Duplicate callbacks/recovery return the same service/intent. Explicit failures
can safely recover with the same identity; ambiguous acceptance requires provider
reconciliation. Sending failure cannot undo money, remove the service or mint a
new notification. Migration/dry-run/unreleased outbound produces a visible suppressed/
pending intent, not successful sending. Later credentials do not authorize historical
replay. No automatic confirmation notification from this flow is claimed implemented.

### 6.7 Manual fallback and unchanged financial policy

**Non-Toku**: use the original-offer receipt ledger, not service collection edits
or an additional-charge workaround. Capture exact offer ID, amount/currency,
reference, restricted evidence reference, effective time, actual fee and fee evidence,
actor and idempotency key. Receipt recording is not validation; F separately
validates/reconciles against genuine bank/payment evidence. Partial reconciliation
may verify actual funds but cannot confirm until the full required total and all
other guards are met. Duplicate/wrong-currency/late/excess funds remain review.

**Toku**: capture customer/staff evidence as supporting reconciliation material,
not a manually verified Toku receipt. Only the existing authenticated signed
provider-event path establishes managed settlement. Browser success, dashboard
screenshot, a staff checkbox or reconciliation list response cannot substitute.
If a signed event is missing, show discrepancy and request verified provider
replay; do not re-label Toku money as a manual transfer to bypass authority.

Unchanged policy reminders (not new approval):

- Full final disclosed amount, not deposits, waived/deferred or zero-price
  exceptions, plus exact-revision customer acknowledgment.
- Payable interval is `[firstSuccessfulSendAt, expiresAt)`. No date-window-only
  fallback; urgent/extended terms require existing supervisor authority/reason/
  evidence and renewed disclosure.
- Unpaid expired Sent can close Lost only after **24 elapsed hours and two
  distinct evidenced post-expiry follow-ups**, with no funds/uncertainty.
  Any paid/uncertain opportunity, including subsequently refunded money, cannot
  be discarded as Lost.
- Ordinary fully paid cancellation: at/within **48h before service → zero**
  (overrides grace); otherwise first **24h after verified full payment → full
  minus evidenced fee**; thereafter **50% of total minus fee**. On 10,000/300
  fee, that is 9,700 / 4,700 / 0. Existing policy caps/remaining funds apply.
- Every refund initially requires active superadmin approval. Financial
  cancellation, execution evidence and provider-managed refund outcomes remain
  separate. Exceptional/legacy/extra-charge funds require individual review,
  not an invented formula. Started/finished service requires approved claims handling.

## 7. Owner decisions and disabled branches

These questions are **presented for separate explicit approval**, not presumed
approved by accepting this task, merging documentation or granting Payments access.
Default in downstream implementations remains the current evidence/authority model.

| Decision for owner | Default now | Required before changing default |
| --- | --- | --- |
| **¿Permitir una excepción humana a la liquidación Toku? / Allow human override of Toku settlement?** | **No: disabled.** Signed provider events remain authoritative; use discrepancy investigation/webhook replay | Explicit approval of alternative evidence standard, eligible exceptions, named active approver capabilities/scope, dual-control requirements, limits, audit/reversal procedure, customer disclosures and effective cohort/date. Screenshots/list results are not authorized by this specification |
| **¿Ampliar quién valida pagos o autoriza reembolsos? / Broaden who validates payments or approves refunds?** | **No new grants.** Keep F/S separate; every refund still A | Owner-approved capability assignments/scope and approval process; any future delegate/threshold rule is a new policy version and cannot rewrite existing terms |

No new financial-policy Settings UI is included. No new discount, hold guarantee,
exceptional refund or supplemental-funds policy is silently introduced. An
implementation blocked on such a decision ships that branch disabled and records
the exact missing approval, instead of asking staff to bypass it.

## 8. Gap map and planned implementation ownership

| Required gap | Reused foundation | Planned downstream work / completion evidence |
| --- | --- | --- |
| Complete New intake + atomic ownership/review | Details, command locks/keys/audit | **Review Intake And Claim Ownership**: full read coverage, concurrent claim/rollback/replay tests; no GET mutation |
| Customer-call workspace, maneuver and price evidence | Review editor, group validations/recalculation | **Build Customer Review Workspace**: section editing, fingerprint invalidation, call-vs-customer acknowledgment distinction |
| Preparation, managed link binding and truthful delivery | Final offers + Toku + durable transport | **Connect Final Offers And Delivery**: bound artifact/revision/recipient parity, no stale PDF or duplicate debt/send, guarded WhatsApp |
| Sent payments/deadlines/follow-ups/exceptions | Receipt ledger, finance workspace and policy worker | **Manage Sent Quote Followup**: evidence/authority boundaries and expiry/no-funds closure cases |
| Paid service/reservation/notification completion | Unique service link, reservation infrastructure | **Complete Paid Service Handoff**: exact snapshot, resource conflicts/missing assignment, durable post-commit notification |
| Cross-screen proof and approved activation packet | Existing isolated tests/runbooks | **Verify Commercial Journey And Release**: synthetic end-to-end scenarios, authorization and migration/production approval gates |

This map is allocation of already planned work, not new task creation or a claim
that those changes are done. Existing cross-session refresh, verification and
tab accessibility tasks remain referenced in §3. No duplicate follow-up tasks
are proposed for those scopes.

### Task #421 frontend repair boundary

The quote detail now places the authoritative manual-action controls directly
after the lifecycle summary and before the workspace tabs/content. Nueva review
ownership retains its explicit acknowledgement and atomic, versioned claim
command; other server-advertised manual transitions require a reason and an
action-specific confirmation. Offer email delivery has its own confirmation,
including the frozen recipient and revision. Preparation remains below and
unsaved preparation still disables delivery. These are confirmations for
existing commands, not additional stage transitions. Sent remains provider-
evidence-backed, Confirmada remains payment/acknowledgment-backed, and Cerrada
remains service-completion-backed.

The unexpected service-operation response is rendered with localized client
copy when its stable error code is present; the legacy generic “Service
operation failed” response is also localized rather than exposed verbatim.
Support references are shown when supplied. The UI does not claim the live
production failure is repaired: the correlated production diagnostic and
isolated compatibility repair are documented by the server implementation;
production catalog access was denied, so deployed-schema compatibility and the
live fix remain uncertified. No production schema or activation change is
authorized by this UI work.

## 9. Implementation-ready acceptance scenarios

Run relevant scenarios in ES and EN with synthetic identities and providers.
“Expected” is the contract downstream tests must prove, not results from this
documentation task.

| ID | Setup / action | Expected observable result and invariant |
| --- | --- | --- |
| N1 | Public/partner/assisted submitted quote; open New | Full intake, files and provenance visible read-only; exactly one primary Move to review; no owner/stage/service/network side effect |
| N2 | Wizard draft, unresolved historical Nueva, failed core stage query | Draft stays capture; unresolved Nueva can be claimed without optional evidence; core read error has Retry and cannot claim |
| N3 | Two active eligible operators claim same New/version | One atomic owner+Review commit; loser sees current owner; no split assignment/transition or attribution rewrite |
| N4 | Claim timeout/double click; replay; same key changed payload; audit insert fails | Identical replay returns original result; changed payload rejected; audit failure rolls back both writes. Generic transition cannot bypass claim |
| N5 | Inactive/no-Q/ineligible actor; changed preassigned owner | Server denies or conflicts even with direct request; no hidden takeover; later authorized reassignment has reason/before-after audit |
| R1 | Save route/date/inventory/access/ancillary change while other session edits | Version conflict preserves local comparison; affected checks/calculation/agreed-price evidence invalidated, no silent overwrite |
| R2 | Missing floor/elevator/parking/restrictions or maneuvers unknown | Missing sections linked; cannot validate/prepare by ticking all; explicit none distinguished from unassessed |
| R3 | Record call agreement and negotiated price; recalculate | Actor/customer/time/version and exact breakdown shown; no customer `accepted`, payment or Sent created; no unapproved service rate |
| R4 | Review current but missing pricing/configuration/terms/start/timezone | Field-level blocker; no fabricated price or date-window fallback; ambiguous local time rejected |
| O1 | Prepare revision, create Toku debt, double click/reload | Review + Prepared/not sent; same revision/debt/operation identity, correct enabled methods/MXN/expiry; simulation never live/payable |
| O2 | Bind correct ready link; replay; try other link/stale revision/amount/after-send | Single retained manifest and exact bound ES/EN pair; conflicts denied, immutable commercial snapshot unchanged; no guessed token URL |
| O3 | Preview and send bound ES or EN artifact; reconcile after local failure | Recipient, language, offer/manifest/PDF hashes match; original unbound PDF cannot satisfy reconciliation; same key, no duplicate send |
| O4 | Explicit email rejection versus timeout after provider acceptance | Rejection remains Review/Failed with safe same-payload retry; timeout unresolved with reconciliation, never blind resend or guessed Sent |
| O5 | Click copy/open WhatsApp, Toku copy, checkout browser success | Only copy/open/pending states; no send/read/payment/stage inference. Unsupported integrated WhatsApp action disabled |
| O6 | Per-channel acceptance/delivered/read event; second channel succeeds later | Separate evidence/labels; first valid acceptance establishes Sent/window once; later success never extends deadline |
| P1 | Non-Toku full timely receipt recorded by Q then verified by F, customer accepted | Pending then verified; only all guards together confirm. Q alone cannot verify by direct call |
| P2 | Money verified before acknowledgment, then exact customer accepts | Sent shows acknowledgment pending; customer action triggers one confirmation/service; call note cannot substitute |
| P3 | Customer accepts before money; receipt upload; partial reconcile | Remains Sent until exact full verified total; receipt/partial labels truthful, no paid shortcut |
| P4 | Toku screenshot/list/redirect without valid webhook; fresh signed replay | Reconciliation only until authenticated event; replay settles once under existing guards, never manual override |
| P5 | Duplicate webhook/key; wrong account/currency/revision; partial/late/excess/reversed funds | No duplicate money; unsafe allocation remains finance review, no auto-confirm/refund/Lost; reversal not hidden behind historical gross total |
| P6 | Reach exact expiry; try checkout/acknowledgment before worker runs | Payment/acceptance denied at boundary; Sent + Expired, no automatic stage reset |
| P7 | Expiry +23h or only one attempt; then +24h and two distinct post-expiry attempts | Block first closure; allow approved unpaid closure only with both conditions/no funds and safe link disposition; duplicate contact evidence doesn't count twice |
| C1 | Confirm with no mover, proposed assignment, expired hold or capacity conflict | Paid sale still confirmed; one service with explicit operations work and no fabricated confirmed resources/customer fleet promise |
| C2 | Valid accepted assignment and eligible tentative vehicle/crew rows | Rechecked under resource locks; only matching rows promoted once; unrelated/conflicting rows untouched |
| C3 | Failure mid-handoff; retry and duplicate payment/ack events | No partial/duplicate service/checklist/collection; evidence retained; same service and notification identities after successful recovery |
| C4 | Notification rejected, timed out, suppressed by migration/outbound guard | Payment/service retained; failed/unresolved/suppressed shown independently; no success claim, automatic historical replay or new send key |
| L1 | Unpaid Lost reopen; paid/uncertain Lost attempt; paid cancellation reopen | Fresh Review/offer only for eligible unpaid case; paid/uncertain loss and paid reopen denied, history retained |
| L2 | Refund at 48h service boundary, at 24h payment boundary, 10,000 total/300 fee | Cutoff overrides grace; 9,700/4,700/0 per exact policy boundaries; every refund A-approved; approval not execution |
| L3 | Extra-charge funds arrive after cancellation request; provider-managed refund | Recheck obligations before approval/intent; individual review where required, managed outcome only provider evidence, no original-policy workaround |
| A1 | Commercial/Ventas/Operations/Admin with differing active Q/F/S/P/O, inactive alternate roles and direct URLs | Only current capabilities permit actions; no role-name grants, union of inactive permissions, leaked finance evidence or operations access |
| U1 | ES/EN, 320/390px, large desktop, keyboard, 200–400% zoom | Summary above reachable tabs, natural scrolling/reading order, focus/announcements/errors accessible, no clipped primary actions |
| U2 | Switch tabs/quotes during dirty forms or pending mutation; cross-session stage update | No accidental save/claim; context reset and unsaved warning; existing freshness/verification contracts applied, no stale action after refresh |

### Bidding and allocation fallback

The In review sourcing workspace now offers explicit reviewed bidding alongside
direct allocation. It shows the frozen preliminary range/job, invitees, deadline,
responses/nonresponders and post-close comparisons. Opening/closing/selecting
never invokes final customer sending. Winner selection creates a pending shared
commitment; after explicit partner acceptance Commercial independently reviews
the final customer amount, binds payment and sends the exact offer revision.
Recorded no-bid/other-reason fallback retires the round before normal direct
selection. Sent, uncertain, paid or accepted obligations require controlled
resolution, not ordinary fallback. Full behavioral and rollout boundaries:
`docs/bidding-allocation-evidence.md`.

## 10. Release gates and verification boundary

1. **Documentation gate (this task):** reconcile current source, specify screens/
   actions/evidence and list gaps/owner decisions. Confirm internal links and
   approved policy selection record remain unchanged. No runnable UI or canvas
   is delivered; no screenshot or signed-in UI verification is claimed.
2. **Implementation gate:** downstream work proves the scenario matrix using
   isolated database/provider/browser fixtures and existing check/build commands.
   Include legacy/generic transition bypasses, exact artifact reconciliation,
   duplicate callbacks, resource locking/conflicts, denied authority and both
   evidence orderings. See `docs/quote-finance-operations.md`,
   `docs/reviewed-final-quotes.md` and `docs/toku-integration.md` for existing checks.
   Synthetic providers/identities do not prove real Clerk sessions or live delivery.
3. **Schema/security gate:** explicit reviewed additive migrations including
   database guard triggers, permission-scope verification, disposable rehearsal,
   backup/rollback and launch-isolation classification for new evidence/manifest/
   notification records. No production migration or role grant in this task.
4. **Policy gate:** retain approved full-payment/deadline/refund/loss rules and
   exact customer acknowledgment. If §7 decisions are not explicitly approved,
   alternative Toku settlement and broader finance/refund authority stay disabled.
5. **Activation gate:** separate owner approval of production cohort/effective
   date/versioned customer terms, reviewed historical mapping diff, provider
   account/method/channel/origin/webhook configuration and exact outbound intents.
   Default guards remain; credentials, merged code or task completion cannot release
   payments, workers, customer sends or historical replay.
6. **Live verification gate:** only after authorized activation, verify real
   authorized sessions and approved provider/service evidence under the release
   task, with bounded test recipients/operations and rollback ownership. Do not
   claim a reservation, customer delivery, payment or refund without that evidence.
