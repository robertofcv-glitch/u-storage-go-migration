# Operations fulfillment: owner acceptance

## Boundaries before republishing

This change connects application workflows. It does **not** install production
database protections, opt in companies, enable direct allocation/bidding, publish,
send live messages, take payments or reserve live resources. Use existing
**Task #537** for production prerequisites; do not infer readiness from a green
synthetic test. Existing **#201/#210** own approved real-account verification and
**#470** owns the target-specific internal rehearsal.

Republish only through your separately approved release process. No SQL is needed
for the following screen checks. A missing-setup message is a reason to stop and
complete #537, not to keep clicking or bypass a protection.

## Who can act

Use a non-impersonated administrator with existing Quotes module and manage
authority, plus service access. This change does not grant Commercial mutation
rights to a read-only Operations account. Operations/CX preparation approvals
retain their independent capabilities and do not replace Mover acceptance.
External companies respond as an active authorized member of the exact company.
Internal sourcing confirmation remains an explicit reviewed administrator action,
not automatic acceptance. Resource assignments still require the existing Mover
assignment response.

## Screen walkthrough

Use an approved test account/booking in the approved environment. **Stop before
any send, payment, acceptance or reservation on real data unless that exact
target and action have separate approval.**

1. Open **Operations → Services**. A paid service without fleet must display
   **Pending Operations / Mover pending**, not dispatch confirmed. Open it and
   note its `USG-…` number and originating quote.
2. Compare the **agreed commercial terms** with **current operational assignment**.
   Requested dates remain requested preferences; the frozen appointment is the
   customer agreement. Mover commitment and assigned resource interval are
   separate. The original confirmation evidence does not turn green merely
   because Operations later resolves resources.
3. **Manual deferred route:** on the same service, use Allocation to choose an
   eligible actual company, document compensation/terms, define the end of the
   service interval and its validity. The start/timezone must preserve the paid
   customer appointment. No duration or driver is inferred. Confirm exact internal
   sourcing terms or obtain the external Mover's company-scoped acceptance.
   Reload the service after a response from a different portal.
4. **Direct route:** check the accepted company and exact interval before
   selecting resources. The fleet search must not include another company's
   vehicles or replace the interval with a morning/afternoon block.
5. **Bidding route:** compare the selected winning bid's accepted company and
   interval with Operations. For zero bids, use the reasoned **Commercial
   bidding-to-direct fallback before customer sending**; it retires invitations
   without erasing history, then follows direct acceptance and the same service.
6. In **Dispatch planning**, select actual units, preview the real roster, inspect
   staffing/conflicts, then **Propose assignment**. This writes tentative resource
   reservations, not a second service or a new sale. Before clicking on real data,
   obtain the separate reservation approval described above.
7. In **Mover → Assignments**, verify the exact interval, units and service scope,
   then accept/decline only with approval. After an accepted paid assignment,
   reload Operations: actual vehicle and personnel reservations must be confirmed.
   Check the same service number and unchanged customer amount/appointment.
8. A decline/cancelled proposal releases its tentative resources and leaves the
   paid service pending. Retry resources against the same accepted company/window.
   A missing duration, expired commitment, unconfigured buffers/schedules, capacity
   shortfall or staffing conflict must remain unresolved with an error, not undo
   payment or fabricate resources.
9. **Replace / reschedule** requires a reason and current assignment version.
   Same-window staffing repair revalidates capacity and availability and can finish
   an already-paid accepted handoff. It cannot move an accepted/paid appointment.
   Company/time changes requiring new accepted terms must stop for protected
   Commercial/Operations amendment handling; changing the ordinary sourcing route
   is not an amendment and no automatic reassignment is provided.

## Synthetic evidence and remaining release checks

The isolated fixtures reuse the current review/offer/finance setup; they do not
claim baseline customer/assisted fixture repair owned by #295:

- `server/services/finalOffers.db.test.ts`: manual explicit customer send,
  authoritative funds plus acknowledgment, one service, protected sourcing,
  duplicate proposals, cancellation/reproposal, real fixture roster and confirmed
  reservations; frozen offer/service and original handoff evidence retained.
- `server/sourcingBidding.integration.test.ts`: internal/external direct,
  winning-bid and zero-bid fallback through explicit send, acknowledgment,
  verified funds, single service and company-scoped staffed fulfillment.
- `server/operationsFulfillment.browser.test.ts`: actual Operations screen in all
  three routes, blocked manual planning before acceptance, exact non-half-day
  interval, company-filtered units, roster preview and proposal on the same service.
- Existing dispatch concurrency, personnel, service-operations, finance and
  paid-handoff regressions cover directly affected transactional/readiness paths.

All fixture databases are disposable, outbound is paused, and any transport
acceptance is injected synthetic evidence. These checks do not establish live
provider delivery, live payment processing, company setup, production schema,
real-account permissions or permission to make a live reservation.

The focused run passed 198 checks across the ten files above and the directly
affected dispatch, personnel, service-operations and finance regressions.
`npm run check` (TypeScript and platform-dropdown audit) also passed. Initial
regression failures were corrected and the affected files rerun successfully.
The preview server restarted and served its public landing page; a signed-out
screenshot cannot verify authenticated Operations. The actual service screen was
verified with synthetic signed-in browser fixtures, not a real account.
Preview startup also reported an existing role-protection installation warning;
this task did not change role setup or claim that warning was resolved.

Pending release work remains #537 and the separately approved real-account and
rehearsal tracks above. Preserve the existing tentative/confirmed semantics:
this release introduces no pre-sale hold duration or automatic dispatch policy.
