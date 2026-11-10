# En revisión — audit and acceptance

## Guided stage workspace

The dispatch En revisión workspace uses seven ordered, collapsible steps:
Cliente, Ruta y bodega, Inventario y adicionales, Estimación, Asignación,
Precio y fecha, Vista previa y envío. Opening a panel is a read operation.
Contact, route and inventory/scope retain explicit saved confirmations.
Successful current-scope recalculation records its pricing confirmation in the
same transaction. Allocation uses the accepted current sourcing selection.
Saving price/date validates the local appointment and records timing evidence;
its evidence is bound to the exact preparation draft, scope fingerprints and
sourcing version. A changed scope, calculation or price draft makes it pending.
Preparing and sending still recheck the existing authoritative contracts.

The guided customer amount is service plus configured add-ons exactly once.
It is tax-inclusive, with zero separate tax/fee components; no tax rate or CFDI
breakdown is inferred. Only service amounts outside the valid service range
need an explanation. Existing advanced finance fields remain available outside
the guided stage. Normal guided preparation defaults validity to 48 hours from
preparation, capped at 24 hours before the agreed service. Urgent exceptions
still require the existing finance authority and disclosed evidence.

There is no global approved legal/payment-text configuration in this codebase.
Guided defaults therefore reuse only the quote's explicitly approved saved
terms, exclusions, policy and authorized payment instructions. Missing approval
is a visible configuration requirement in Finanzas, not invented legal text or
payment authority. Preparing a quote is not permission to send a real message.

## Evidence boundary

This audit concerns the existing administrative quote workspace, not a replacement
application. Source inspection is not production acceptance. The new integrated
tests use a fresh local PostgreSQL database, real HTTP routes and the actual review
components. Clara's transport is injected; external network access is disabled.
No production quote was changed, no live AI request was made, no payment link was
created and no customer message was sent for this work.

## Audit matrix

| Area | Finding and disposition | Evidence / remaining gate |
|---|---|---|
| Loading and permissions | Reuse administrative detail, selected-role quote permission, management permission and commercial-schema readiness. Conversation requires the same permissions, same-origin JSON and metering controls. | Anonymous/customer requests denied before provider invocation; production identity and schema acceptance remains gated. |
| Nueva → En revisión | Existing claim/stage command and its dedicated writer are unchanged. Retained obligations still permit legitimate review entry without granting inventory or pricing authority. | Existing lifecycle regressions; no production transition performed. |
| Contact | Existing version-bound review workspace saves contact details; customer-contact outcome and checklist remain separate deliberate validation. | Existing workspace and final-offer tests; not inferred from a conversation. |
| Route and access | Existing intake/address/endpoint-identity handling retained. Endpoint edits retire that endpoint's reviewed city selection. A changed pickup cannot be recalculated until its city is explicitly reviewed again. Access confirmations and city-local appointments remain required. | Real HTTP/DB regression changes pickup to Guadalajara, blocks old-city recalculation, explicitly reviews Guadalajara and verifies its persisted rates. Destination changes retire only destination selection. No routing provider call added. |
| Timing | Existing intake availability and reviewed appointment draft remain separate. Final service start/deadline use the agreed origin timezone; route duration is not an appointment. | Existing browser preparation persistence and city-local final-offer tests. |
| Bodega measurements | Existing origin/destination storage measurement editors and reviewed positive-measurement validation retained. No storage reservation or external rental operation added. | Review-workspace source trace and existing storage tests; no live rental acceptance claimed. |
| Inventory | **Corrected gap:** review previously offered only the list editor. The existing Clara component now uses the same parent draft as the list. Exact-ID operations, complete-response validation and duplicate-description clarification prevent partial or ambiguous edits. Dimensions are explicit notes, not invented structured measurements. | Actual workspace browser: multiple turns, add/delete, list quantity edit, retry, save/reload and quote switch. Real database route test checks persistence and preserved notes. |
| Services and ancillary selections | Existing version-bound service/add-on selection and retained legacy selections reused. Clara review is inventory-only and cannot replace ancillary selections or invent rates. | Ancillary and final-offer regression suites; no competing city-pricing writer. |
| Save/reload and conflicts | One explicit save persists the whole draft in one locked/versioned transaction. Late AI results recheck the saved version; changed local snapshots cannot overwrite newer list edits. Failures preserve the draft/composer. | Integration conflict and in-flight response tests; browser busy-save lock, failed turn, explicit conflict and reload tests. Closing/reopening starts a fresh chat grounded in saved inventory, not a replay of old item operations. |
| Legacy edit/recalculate APIs | **Corrected defect:** unversioned inventory mutations and recalculation could otherwise bypass review invalidation. Reviewed submitted quotes must use the version-bound workspace. Draft quotation behavior remains unchanged. | HTTP regression rejects legacy review mutations. The permanently locked detail inventory cannot expose its old automatic recalculation button. |
| Explicit calculation | **Corrected defect:** one bound was displayed while a different lower bound was saved. Persist/display the same existing weight-formula range. Each successful calculation advances review version; an exact retry reuses that result. No new materiality threshold or automatic agreed-price replacement. | Integrated identical-range success and concurrent identical-request test; stored numeric values compared to response. |
| Calculation evidence | Success requires the reviewed active origin city, matching city-resolved pricing and persisted city truck-rate values. Default/country fallback is rejected. History contains inventory/pricing fingerprints, saved inputs/weights/truck, city/rate provenance, actor/time/reason, previous/result/currency and outcome. Failed attempts are recorded separately without changing range/checks. Missing historical originals remain unknown. | Real PostgreSQL assertions include unresolved origin with active default-priced trucks, default/country resolver results, unchanged retained range and blocked pricing validation. Old fingerprint-only records cannot satisfy a new offer's current-calculation check. No fabricated historical evidence. |
| Staleness and summaries | **Corrected gaps:** inventory saves refresh saved load summaries and retain the configured-city fingerprint protocol instead of downgrading it. Saved changes invalidate pricing/preparation/check fingerprints. Invalidated calculations cannot become fresh merely by reverting an edit. Original, previous, current, last-calculated and saved exact agreed price are distinct. | Integrated edit → stale → failed calculation → explicit successful calculation; immutable-offer regression suite. |
| Review validation | Group checks and documented contact remain explicit. Conversation-only replies do not save inventory or calculate prices. Failed/stale calculations cannot satisfy preparation. | Service and final-offer completeness/affected-group tests; current calculation checks include result/currency and inventory fingerprint. |
| Preview and immutable PDF | Actual renderer uses the official frame/logo, purple/orange styling, reference/revision, exact amount/currency, route, local timing/expiry, frozen scope/terms/exclusions and matching PDF explanation. | Actual prepared-offer PDF endpoint and branded renderer; desktop/mobile browser rendering. Preview/PDF does not change commercial stage. |
| Language, escaping and MIME | Spanish-only delivery remains independent of UI language. English preview remains available. Escaping, plain text, inline PNG/CID compatibility and frozen PDF/message bytes are retained. Support number is **800 966 0000**. | Communications branding, language, MIME and immutable-delivery tests. No historical content rewritten. |
| Payment link and sending | Existing exact-revision-bound link/readiness policy reused. Missing setup does not fabricate a button/link or bypass preparation. Sending still requires explicit confirmation, authorization, Spanish frozen content, exact revision, idempotency and provider-acceptance evidence. | Delivery browser test now follows the existing confirmation dialog before asserting ambiguous outcomes. Live link creation, outbound activation and provider acceptance are **not verified or enabled** by this work. |
| Writer boundary | Reuse the dedicated quote commercial transaction only for guarded review saves, deliberate calculation and immutable preparation. General database writes, pricing configuration, outbound and payment activation remain untouched. No schema change/startup DDL. | Ordinary read pool configuration unchanged. Production schema/readiness and authorized browser save acceptance are separate gates. |

## Existing automatic estimation, explicitly audited

The public/draft quote journey still computes provisional estimates as inventory
is captured, and its legacy draft list can request a recalculation. These are not
the saved administrative En revisión range. Review Clara returns inventory
proposals only; list and chat edits save without calculating a new range. The
administrator explicitly selects **Recalcular rango** after saving.

## Local verification

Named validation: `review-stage` (isolated database and browser tests), plus
`typecheck`. On 2026-11-04 both passed: **9/9 focused test files**, with no
external network or restored production data. The focused coverage includes:

- Shared atomic operations and ambiguity handling, historical unknowns.
- Real HTTP save → Clara proposal → persistence/reload → stale range → failed
  calculation → deliberate retry → version-bound audit → frozen final preview/PDF.
- Current inventory, ancillary/financial obligations and frozen-offer safeguards.
- Desktop/mobile Clara/list continuity, errors, conflicts and quote isolation.
- Review preparation persistence, Spanish/English previews, inline artwork,
  plain text/PDF MIME, and confirmed-send/ambiguous-provider UI states.

Additional service-operation and sourcing-bidding regressions exercise
recalculation locking, frozen commitments and the unchanged commercial handoff.
The integrated HTTP journey also forces the general connection read-only and
demonstrates that it stays read-only while the guarded review writer persists
the authorized target. Generated fixture screenshots/HTML are local evidence
only, not production screenshots or a delivered customer quotation. The normal
unauthenticated app screenshot shows the public landing page, not a verified
signed-in production review.

## Authorized production acceptance — no SQL required

**Status: not performed; target-specific approval required.**

1. Owner names a disposable quote/reference and authorizes its inventory edits
   and explicit range calculation. Separately authorize the bounded Clara
   messages (metered calls). Confirm who may perform the browser verification.
2. Sign in normally as an authorized administrator. Verify Nueva → En revisión
   remains available if appropriate, without trying to edit a frozen commitment.
3. Save an identified list correction, reload, check inventory/load and stale
   range. Have Clara ask a question, add a specific item, correct its quantity and
   delete that exact item. Verify chat/list continuity and save/reload again.
4. Select Recalcular rango deliberately. Inspect currentness and before/after
   evidence in the review UI; verify unchanged results also count. Do not alter
   city rates or substitute a different pricing writer if setup is unavailable.
5. Validate only confirmed groups. Prepare and inspect the exact revision's
   email/PDF, amount, currency, local timing, scope and expiry. Confirm stage is
   still En revisión. A preview is not customer delivery.
6. Record observed reference/review versions and pass/fail results without
   customer content. Stop and report a setup/schema/readiness error; do not run
   production DDL, broadly enable writes or ask the owner for SQL diagnostics.
7. Any real email requires **additional approval** of recipient, exact revision,
   final content/PDF and send. Only provider-acceptance evidence can establish
   delivery. Payment-provider activation and real payable-link creation remain
   out of scope even if a preview has a coherent payment section.
