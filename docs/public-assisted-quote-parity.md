# Public and assisted quote parity

## Scope and authority

Customer capture now uses the existing-destination assessment already used by
assisted sales. This is a shared-wizard change, not another quoting wizard,
schema activation, public signup change, or permission grant. No publication,
production migration, historical repair, real customer submission, delivery,
payment, rental operation, or paid provider validation was performed.

The shared number-presentation implementation was already present. It is reused
without changing its formatting policy: displayed reference area may round
`5.946` to `5.95`, while selection, draft, submission and stored evidence retain
`5.946`. Area × height and inventory-based calculations use raw values.

## Parity matrix

| Behavior | Before | Result |
| --- | --- | --- |
| Details, official branch identity, city-local availability/preferred/blocked dates, inventory and additional services | Already shared | Same controls, stable service IDs/quantities and persistence contracts; audience step orders preserved |
| Branch size cards/carousel, manual m²/estimated-height entry, reference-height derivation, partial listing disclosures and qualified fit status | Shared components, existing destination gated to assisted | Customer destination now mounts those components with customer Spanish/English wording |
| Required existing destination measurements | Assisted only | Both capture paths require positive finite area and estimated height; public finalization validates persisted metadata, not browser claims |
| Old drafts without measurements | Readable | Still readable; wizard requests missing evidence before submission, server rejects incomplete finalization |
| Existing-unit measurements in public drafts/final submission | Public move-out only | Verified existing destination also supported through the same optional-schema metadata reader/writer |
| Review and saved customer detail | Wizard destination review assisted only; customer detail omitted evidence | Customer review and saved detail show evidence using the shared read-only components; client response explicitly exposes safe measurement fields |
| Missing measurement capability | Existing guarded writes | Required measurements are not silently dropped. Error retains input and explains separately approved enablement; optional origin offers explicit skip/retry |
| Unknown or stale inventory | Shared estimate evidence | No conversion to zero. Assessment uses inventory-signature-matched estimate; saved detail uses a validated matching saved inventory-load snapshot, otherwise unavailable |
| Move-out size/height | Optional and already shared | Still optional, explicit opt-in/skip, area-only entry supported, no destination-fit assertion |
| Storage-choice restoration after inventory navigation | Customer reset/default diverged from assisted | Same-branch/direction ownership and evidence retained; no automatic public new-rental default |
| Context/ownership retirement | Branch/direction clearing already shared; public ownership relied on UI resets | Existing UI resets retained; server also clears measurements when ownership becomes undecided/new rental, even for older callers omitting resets |
| Branch verification before Services progression | Assisted guard stricter | Customers cannot advance with an unverified selected branch |
| Initial branch hydration | Asynchronous response could replace edited endpoints | Each endpoint is guarded independently; edits to that endpoint/unmount retire its response, while date/contact initialization and edits to the opposite endpoint do not |
| Final review save | Submit-first pages saved; some signed-in callback paths did not | Every wizard final callback now follows an acknowledged save of current inputs |
| New-rental external exit | Already shared submit-first receipt handoff | Preserved: request first, then optional exact-unit revalidation; existing/move-out cases not eligible; no frozen-evidence mutation |

### Intentional audience differences

- Public guest contact precedes inventory; no account is required to submit.
- Signed-in customers keep their existing shortened step order and workspace
  authority; viewer access remains read-only.
- Assisted drafts use authorized admin endpoints and isolated sessions.
- Public allowances, guest ownership/verified claiming, lead acquisition and
  partner attribution remain customer-specific. No assisted origin, operator
  identity or allowance exemption is copied to a customer payload.
- Fit colors have visible textual guidance and non-color icons. A red or yellow
  estimate does not prohibit a moving request or guarantee packing.
- Neither measurement nor assessment changes truck sizing or price formulas.

## Verification sources

Run the bounded packet with `npm run test:quote-parity`. Tests use temporary
PostgreSQL databases and synthetic browser/API/provider fixtures. Schema
preparation and removal inside those tests affect only disposable fixtures;
external transports remain isolated.

- `assistedStorage.browser.test.ts`: paired assisted/customer existing destination
  assessment, Spanish mobile / English desktop, reference raw precision,
  manual overrides, unavailable sizes, fit warnings, review, submission,
  optional move-out and missing-capability recovery.
- `quoteNavigationRecovery.browser.test.ts`: guest, signed-in customer, assisted
  and legacy step orders in both languages; customer and assisted measurement
  retries, delayed/out-of-order acknowledgements, changed inventory, contact
  retention, network/timeout recovery, Back/Next and duplicate activation.
- `assistedStorage.integration.test.ts`: authenticated assisted and customer
  route persistence, existing destinations and origins, ownership/context
  retirement, schema capability failure, atomic rollback and recovery.
- `quoteSubmission.integration.test.ts`: real guest and signed-in HTTP
  save/finalization, old incomplete drafts, validation, raw stored values,
  repeated concurrent submit receipts, customer detail serialization,
  ownership/access isolation and guest submit-before-access.
- `repeatQuote.browser.test.ts`: actual public, partner-branded and embed pages
  reopen an unmeasured existing-destination local draft, require measurements,
  submit/retry with the exact branch and raw evidence. Reservation entry remains
  a separate regression. A fresh confirmed-reservation case supplies an initial
  branch ID and rental start with no restored draft, holds the branch response
  across date initialization and pickup editing, and verifies the branch and
  preferred date through final submission. Both languages and desktop/mobile
  are exercised.
- `clientStorageEvidence.browser.test.ts`: actual customer saved-detail page
  with a synthetic signed-in identity, bilingual destination/origin evidence,
  optional missing height, unavailable inventory, read-only controls and no
  rental action or write.
- Existing assessment, carousel, ancillary capture and submitted-storage suites
  cover non-color status, keyboard/touch behavior, catalog IDs/quantities,
  exact-unit handoff, popup failure and immutable submitted evidence.

## Actual preview observations

- Restarted the existing `Start application` workflow and confirmed clean startup
  on port 5000. No alternate application or authentication bypass was created.
- Captured `/quote` at 390 × 844: real Spanish guest step 1 renders with the
  five-step indicator, endpoint controls and city-local availability UI; no
  manifest rendering error. This did **not** exercise subsequent assessment,
  draft saving or submission on the real preview.
- Read the actual preview service policy: branch moves enabled in both
  directions; general moves disabled.
- Read the preview's feature availability: migration protection remains active,
  payments/WhatsApp/CRM remain paused, and email remains unavailable without its
  required shared store. These protections were not loosened for parity testing.
- A read-only check against the launcher’s explicitly loopback rehearsal
  PostgreSQL target found both measurement columns already present. No
  measurement migration was applied to it by this work. This is not evidence
  about the managed development or production database.
- Real signed-in customer/staff screens, real Clerk session transitions,
  external listings, provider calculations, delivery and rental exits were
  **not** exercised in preview. Signed-in and subsequent-step evidence above
  comes from isolated fixtures, not real-provider acceptance.

## Recorded verification outcome

- `npm run check`: passed, including the platform-dropdown audit.
- `npm run build`: passed. Existing dependency comment/chunk-size warnings and
  the `server/productionSeed.ts` CommonJS `import.meta` warning remain; the build
  completed successfully and was not published.
- All files in `npm run test:quote-parity` passed in the focused split runs
  described above. The number-presentation unit suite also passed.
- The first split run exposed two stale fixture expectations: move-in
  measurements were formerly forbidden, and guest Back includes Contact whereas
  staff Back does not. The tests were corrected without weakening the new
  measurement requirement; the full affected integration/navigation files then
  passed on rerun.
- The latest corrected navigation packet passed all eight language/audience
  combinations, and the new saved-detail browser test passed destination/origin
  cases in Spanish mobile and English desktop.
- The real HTTP guest/signed-in evidence tests passed, including the authorized
  saved-detail response, repeat concurrent submission receipts and preservation
  of raw measurements.
- Completion validation found an overbroad hydration guard: initializing
  reservation dates could discard an unchanged reserved branch. The guard now
  checks each endpoint independently. The fresh confirmed-reservation fixture
  passed in both languages after holding all branch responses behind one shared
  gate, preserving pickup edits, rental-start preferences and exact destination
  identity through submission. The paired assisted/customer storage browser
  regression, type check and production build also passed after this correction.

## Release boundary and bounded acceptance

The published website has not changed. Publication and target-specific schema
activation are outside this task. Existing measurement-rollout and live-listing
verification work remains separately approval-gated; this work does not replace it.

After an independently approved rollout:

1. Verify the actual target has both measurement columns and reviewed guards.
   Do not infer readiness from this fork's loopback rehearsal.
2. With approved test identities/data, compare guest, signed-in customer,
   assisted, partner-branded and embedded existing-destination capture in both
   languages. Reopen an old draft, provide area/height and verify saved detail.
3. Verify a valid official branch against current listings; unavailable listings
   must retain manual entry, and stale inventory must remain unavailable.
4. Check Back/Next, refresh, failed saves, changed branch/direction/ownership,
   dates, contacts and add-on IDs/quantities. Confirm no duplicate submission.
5. For existing/move-out requests, confirm no new-rental exit. For a separately
   approved new-rental test, confirm the moving receipt precedes the optional
   exact-saved-unit handoff and no booking/payment confirmation is implied.
6. Keep outbound protections and public budgets in place. Any real-provider,
   real-session or submission test requires its own approved boundary; do not
   replay customer records.
