# Manual assignment and exact-agreement authorization

## Operational fulfillment after the sale

The saved commercial method is not changed in order to supply an existing
service. Services has a dedicated fulfillment context: it displays the manual
agreement read-only and reuses exact company/vehicle selection, reviewed Mover
terms and dispatch/personnel commands without the Commercial route editor or a
second manual-send approval.

The protected deferred-Mover contract accepts an unstarted service in
`confirmed`, `preparing` or `ready_for_service`, provided it has not departed.
It retains the exact service and offer identities, frozen manual authority,
current customer-send evidence, full payment, exact appointment/timezone and
version checks. An existing active assignment, bidding obligation, started,
completed or cancelled service remains blocked. Fulfillment eligibility failures
carry their own reason instead of being silently presented as no fulfillment.

Shared preparation authority is narrowly scoped to the linked service. CX does
not receive Commercial route management, internal-terms confirmation, credential
approval or an Operations role. An external Mover must still respond through its
own authorized company. Selection and review reserve nothing; real dispatch
reservations and their statuses remain separate. See
`service-preparation-workspace.md` for the owner click-through checklist.

## Release boundary

`migrations/0082_manual_deferred_sourcing.sql` is an additive, separately
approved installation. It creates immutable manual command receipts and their
unique command key. ORM schema export alone does not install the guard.
The runtime checks the columns, usable primary/unique indexes and exact enabled
append-only guard. Missing or altered installation blocks manual authority.

This task does **not** install production DDL, enable direct/bidding launch,
send live messages, initiate payments or authorize existing obligations.
The local preview rehearsal and isolated runner install this migration only on
their existing marker-verified synthetic targets. Production installation must
use the project's approved migration process.

Normal Commercial/review, payment, service numbering, audit and identity
contracts remain prerequisites. No separate manual launch flag or Mover
participation installation is required.

## Commercial journey

1. In **Método de asignación**, choose **Asignación manual**, enter a meaningful
   note (at least ten characters) and press **Guardar método**. One
   versioned, row-locked command saves the method and note, without completing
   the subsection. Review these saved details and explicitly check
   **Asignación confirmada**. The checkbox is reversible and survives refreshes;
   unchecking it does not delete the method or note.
   This can precede Precio y fecha and sibling checks. It means the assignment
   is managed offline, outside the platform; no platform Mover acceptance or
   resource reservation is recorded. A dropdown or unsaved note is not evidence.
2. Save the exact city-local appointment and independently approved customer
   price in **Precio y fecha**. The appointment is not restricted to supply
   windows. Original requests remain unchanged and visible. A blocked date or
   date outside the original availability requires explicit acknowledgment and
   a reason of at least ten characters.
3. In **Vista previa y envío**, separately acknowledge the exact saved agreement
   and press **Autorizar acuerdo**. The saved assignment note is reused; no second
   note entry or return to Asignación is needed. The command records the authenticated administrator, authority basis,
   agreement ID, review/sourcing/commercial versions, preparation/job hashes,
   appointment, currency, price, preference difference and reason.
4. Prepare, preview and explicitly send the exact offer. Preparation binds the
   approval to the resulting offer ID/version and resulting commercial version.
   Merely ignoring the commercial counter or allowing an arbitrary increment
   would authorize unrelated changes. Payment request/bind/recovery all use the
   same exact-revision preflight.

The saved assignment is an `assignment` receipt with a versioned
contract, actor/time/note, sourcing version and job hash. Explicit checkbox actions
are separate append-only `assignment_check` receipts tied to that saved assignment.
The latest checked/unchecked action controls subsection completion. Existing
`assignment`, legacy `route` and exact-agreement `confirm` receipts never invent
a checkbox click. They retain their saved evidence and require the explicit check
before new preparation or sending while under review.
`assignment_review` receipts preserve it across review saves only when the job
is unchanged, including independent price/date and sibling checkbox changes.
Review-version drift without that verified binding, job or method changes
require new confirmation. Restoring old values cannot revive old confirmation.

Original confirmation, approval and offer-binding receipts are append-only. Command retries
reuse their exact key, actor and payload; conflicting reuse fails. The manual
confirmation UI keeps an uncertain payload across reload in session storage.

Changing the saved note or method invalidates its checkbox. Withdrawing and
rechecking also requires a new exact-agreement authorization before preparing or
sending an unsent quote; already-sent contractual snapshots remain protected.
Manual mode does not display **Historial de Movers**, but does not delete that
history or bypass retained-obligation checks.
There is no automatic send or automatic acceptance.

Changes to the agreement, source job or method invalidate unsent send authority
and its previews. Restoring prior field values cannot restore an old version.
Unresolved/sent deliveries, funds, accepted Mover terms, existing services and
assignments retain their controlled reconciliation/replacement requirements.
The send operation may revalidate its **own** in-progress delivery claim, never
another claim or an ambiguous result.

## Evidence of prior obligations

Retained commitments and current rounds are read directly; pending/accepted
terms are not cancelled by choosing Manual. Legacy accepted invitations/bids
and active operational assignments remain protected. Query failures and partial
schemas are errors, not empty histories.

An entirely absent optional sourcing table is only permissible for a quote with
zero sourcing version, no sourcing cohort, and no sourcing audit history.
Subsequent manual-only commands require the matching immutable route receipts
and their recorded absent-table evidence. Disappearance of history that existed
when Manual was chosen blocks further commands. Optional participation, launch
tables and direct/bidding guards are not a blanket prerequisite for a clean
manual journey.

## Customer and Operations handoff

Customer email/PDF use the saved appointment and price and explicitly disclose
Mover pending, fleet/personnel not reserved and no agreed end time. The internal
approval ID is omitted from the customer JSON projection.

The offer's `fulfillment` contract is:

```json
{
  "version": 1,
  "mode": "deferred_mover",
  "mover": "pending",
  "resources": "not_reserved",
  "serviceEnd": null
}
```

The internal offer separately retains `manualSourcingAuthorityId`. Full verified
payment plus required customer acknowledgment use the existing idempotent
booking transition. The one normal operational service copies this frozen
fulfillment evidence and the offer/approval references, without manufacturing
a Mover, assignment, staff, reservation, or service end time.

Later Operations allocation must use that service and the normal protected
fulfillment workflow; it must not create another booking or pretend the
commercial deferral was accepted Mover terms. Current reservation readiness
remains independent of the frozen sale-time evidence.

## Focused verification

- `server/services/finalOffers.db.test.ts`: confirmation, exact retries,
  stale revisions, API authorization, missing guards/history, outside-window
  and blocked dates, offer binding, uncertain sends and deferred paid handoff.
- `server/sourcing.integration.test.ts`: existing direct/internal/bidding and
  protected-obligation behavior, including route-only intent.
- `server/manualSourcing.browser.test.ts`: actual rendered price/date,
  confirmation and delivery gating, uncertain reload recovery and optional
  sourcing setup independence.
- `server/reviewJourney.browser.test.ts`: the full review shell marks Allocation
  complete only after the separate explicit checkbox confirmation, independently of send authority.
- Existing final review, offer delivery, Finance, service handoff and sourcing
  regressions, plus `npm run check`.

### Explicit-checkbox verification

The ten files in the scoped `manual-assignment` suite passed in bounded
isolated batches (94 tests total), along with `npm run check` and the whitespace
diff check. Coverage includes real database/API authorization and concurrency,
saved legacy receipts remaining unchecked, check/uncheck/recheck persistence,
uncertain-response exact retries after reload, note edits invalidating the
checkbox, independence from price and sibling confirmations, and unchanged
direct/bidding behavior.

The rendered manual journey uses the actual review components with synthetic
identity and intercepted transports; no real customer quote or provider was
modified or contacted. The preview application was restarted and served on port
5000. Its unauthenticated screenshot rendered the public landing page, not the
signed-in review screen; no real signed-in session was verified. Existing preview
role-guard startup warnings remain separate from this change.

This update adds no database objects and does not replace the installed
append-only protections.
