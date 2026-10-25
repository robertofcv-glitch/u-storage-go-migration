# City-local scheduling verification

This record covers the task checkout, synthetic test databases and development
preview. It is not a production-data certification or rollout approval.
See [the authority contract](city-local-time-contract.md) for field ownership,
timestamp conventions, compatibility and the create/edit/read/output inventory.

## Passing checks

- `npm run check` and `npm run build`. The build retains the existing large-chunk
  warning and the `productionSeed.ts` CommonJS `import.meta` warning.
- The configured ancillary-services selection passed as part of the broader
  isolated run:
  `shared/ancillaryServices.test.ts`,
  `server/services/ancillaryServices.db.test.ts`,
  `server/ancillaryServices.integration.test.ts`,
  `server/ancillaryServices.browser.test.ts`,
  `server/ancillaryCapture.browser.test.ts`,
  `server/services/finalOffers.db.test.ts`,
  `server/services/quoteFinance.db.test.ts`.
- The focused isolated run passed **10 files, zero failures**:
  `shared/cityTime.test.ts`, `shared/timestampContract.test.ts`,
  `shared/timezone.test.ts`, `shared/reviewPreparation.test.ts`,
  `server/services/cityAppointments.test.ts`,
  `server/services/finalOffers.db.test.ts`,
  `server/services/serviceOperations.db.test.ts`,
  `server/partnerJobs.integration.test.ts`,
  `server/partnerJobs.browser.test.ts`,
  `client/src/components/quote/FinalQuoteReview.browser.test.ts`.
- Additional isolated coverage passed for intake availability, resource calendar
  boundaries, dispatch/service execution, finance/additional charges, storage
  move-context compatibility, paid service handoff and immutable offer artifacts.
  The broader 14-file regression run finished **12 passed, two failed**, as
  described below; it must not be represented as an entirely green regression.
- After switching the Commercial city picker to the public, read-only scheduling
  city list, the final-review browser test passed again. Preparing offers does not
  require permission to read or modify city-configuration administration.
- After reconciling the newly merged direct-allocation implementation, type
  checking and the build passed again, and its affected isolated selection passed
  **five files, zero failures**: `server/sourcing.integration.test.ts`,
  `server/sourcing.browser.test.ts`,
  `server/services/dispatchService.integration.test.ts`,
  `server/services/finalOffers.db.test.ts`,
  `server/services/quoteFinance.db.test.ts`. The selected-partner-window guard is
  retained: the city-resolved pickup instant must still fall within that original
  UTC operating interval. No allocation or confirmation rule was relaxed.
- Completion review identified a proposal-expiry readout regression in the merged
  allocation path. After correcting it, seven affected files passed:
  sourcing integration/browser, dispatch integration, finance database, service
  execution/database, service operations/database and paid handoff browser.
  Clock-controlled cases check the exact proposal-validity boundary, one
  millisecond later and one minute later. Expired proposals still cannot promote
  tentative holds or authorize new offers, while an already paid booking with
  confirmed vehicle and individual-person reservations remains confirmed.
  Sourcing summaries remain secured, existing intervals stay unchanged, and
  validation-only departure checks do not silently revoke those commitments.

Tests run with `node scripts/run-isolated-tests.mjs <file paths>`. Every database
test uses a fresh synthetic database; no restored customer data was used.

### Timezone and browser coverage

Deterministic cases cover Mexico City, Cancún, Hermosillo, Mazatlán, Tijuana and
Matamoros in winter/summer; Tijuana spring gaps and repeated autumn hours;
cross-zone midnight boundaries; overnight/multi-day elapsed intervals; strict
offset-bearing timestamps; frozen-context preservation after configuration
changes; and review/pricing invalidation after a reviewed city selection changes.
Gap inputs fail instead of normalizing. Repeated times need an explicit earlier
or later occurrence. A submitted local time and contradictory instant fail.

The rendered final-review fixture uses the actual form, shared customer/admin
appointment rendering, partner interval rendering and the actual styled calendar.
It runs **Spanish and English in UTC, Asia/Tokyo and America/Los_Angeles**:

- The same Tijuana pickup remains on its origin-local date at 23:30.
- Editing it to 23:45 produces the same `06:45Z` payload in every browser.
- Requested `2030-07-15` remains the same calendar date.
- The calendar's rendered `data-today` highlights the origin's July 15 while a
  Tokyo viewer is already on July 16, not just an unchanged summary string.

`scripts/check-move-date-ui.mjs` also passed ES/EN at 1280, 768 and 375 pixels
against the running development preview with synthetic city/branch responses.
It checks single/range selection, rendered selected days, clearing, keyboard
navigation, limits, reopening, preference round trips and layout. The script
waits for the calendar overlay to detach before clicking a date-status row;
otherwise an immediate click can be consumed by its closing animation.

### Preview

The existing `Start application` workflow starts successfully on port 5000.
A screenshot of `/quote` confirmed the public Spanish intake renders its origin
city selector and an actionable configuration requirement before opening the
calendar. It does not silently select the viewer's zone. No sign-in bypass was
added. Development Clerk and experimental WebGPU warnings are not evidence of
production authentication or browser support.

## Unchanged-baseline failures

The following broader failures were reproduced against an **unchanged source
snapshot of this task fork's base**, using the same dependencies and existing
runtime brand components/fonts. The initial archived baseline could not run
without those locally present assets. No application guards or business policies
were weakened to make the tests pass.

- `server/commercialJourney.integration.test.ts`: the customer journey expects a
  confirmed reservation but receives `tentative`; the assisted journey requires
  the verified customer's acknowledgment of the exact offer terms.
- `server/vehicleAvailability.integration.test.ts`: the fixture receives
  `409: Explicit Mover company context required. Reopen this editor.`
- `server/vehicleAvailability.browser.test.ts`: it waits for visible `Crew Norte`
  while the only matching node is a hidden select option.

The same two fleet failures occur in the task's broader regression run.
This comparison does **not** certify the latest independently merged main branch
or imply that these journeys are production-ready. Allocation, confirmation,
identity/context authority and unrelated fixture repair remain outside this
city-local contract.

## Limitations and rollout gates

- Real signed-in customer, Commercial, administrator and Mover sessions were
  **not verified**. Rendered role fixtures do not replace provider-backed sessions.
- Production data, configured city mappings and historical database writer
  conventions were not inspected. The Drizzle UTC serialization/deserialization
  contract was inspected and tested; arbitrary raw SQL writers are not certified.
- No column conversion, historical repair/backfill, accepted-appointment rewrite,
  reservation rewrite, sent-artifact replacement, message replay or deployment
  was performed. Missing/conflicting evidence remains a review state.
- The model still has one agreed pickup/start plus duration/operating interval;
  there is no fabricated delivery appointment or mandatory new delivery field.
- External rental-provider historical date shapes and live contractual evidence
  require review. Only verified calendar dates are treated as calendar dates;
  unresolved timestamps are not converted using a viewer's device zone.
- Live city configuration/historical evidence review and real-role timezone
  verification are separately proposed, owner-approved follow-up work.
