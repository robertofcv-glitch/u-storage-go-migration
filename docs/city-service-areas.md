# City service areas: preparation and separately approved rollout

## Current boundary

This change does **not** approve operational city boundaries, activate coverage,
enable intercity operations, run production DDL, publish the app, enable outbound
delivery, or remove any read-only/sales launch guard. No real boundaries are
inferred from municipal borders, a branch radius, a drive time, or Google city
names. The owner must draw and review them.

Google renders maps and resolves locations. Application-owned, versioned
MultiPolygon geometry decides eligibility. Existing official/active catalog,
branch-connected/general mode, allowed direction, proximity, reservation,
availability, and commercial rules remain independent. Geographic inclusion is
not branch approval, warehouse stock, pricing readiness or dispatch readiness.

## Additive schema handoff

Review **only** `migrations/0029_city_service_coverage.sql` for this feature.
It creates one platform configuration row, with:

- global revision, geographic enforcement **false**, intercity **false**;
- separate per-city saved draft and published geometry/version;
- append-only application audit entries for draft/publish/policy actor and time.

The ORM definition is in `shared/schema.ts`. DDL/default-row creation is not run
by startup, HTTP requests, post-merge setup, or this implementation. Applying the
file requires separate approval in the intended environment. Do not run the
entire historical migration directory as a shortcut. Production schema approval
is separate from application deployment and from geographic activation.

An entirely absent table represents **not installed**, not approved coverage:
existing behavior remains off, public readiness is false, and admin saves refuse
until the reviewed schema is installed. A present table missing its singleton is
a setup failure. With enforcement enabled, a missing/invalid published boundary
for any active city fails closed. Do not drop configuration after activation;
disable enforcement through the audited policy control if an explicitly approved
rollback to the previous geographic behavior is needed.

The fresh-launch export deliberately excludes this state: its audit contains
prior actors and its operational approval must not be silently carried to a new
environment. Prepare/review the target environment explicitly. No user/prospect
schema changes are included; the independent public quote schema rollout remains
responsible for quote-save readiness.

## Browser Maps setup

The client lazy loader reads `VITE_GOOGLE_MAPS_API_KEY`. It must be a distinct
browser-restricted Maps JavaScript API key: permit only the approved development
and eventual published HTTP referrers, and restrict APIs to the browser APIs in
use. Configure quotas and billing alerts. Never reuse or expose the server's
`GOOGLE_PLACES_API_KEY`. The latter continues serving server-proxied Places
Autocomplete, Details and Text Search. Maps loader setup errors are not
out-of-area determinations.

The editor uses supported native editable `google.maps.Polygon` paths,
click-to-draw and an explicit finish action. It does not use DrawingManager or
the removed Google Drawing Library. Multiple disconnected polygons are supported.
Holes and antimeridian-spanning shapes are explicitly unsupported.

## Review and publish

Open the existing Pricing → Cities settings and expand **Área de servicio /
Service area** for the intended city. Existing `module:settings` authority gates
all private endpoints, including preview and address testing.

1. Search for the city; draw/edit/delete the intended areas. Published geometry
   is a distinct non-editable overlay, never an implicit saved draft.
2. Test full addresses against the **current local draft**. Unresolved addresses,
   provider failure and outside-area results differ. Only real resolved locations
   receive endpoint pins.
3. Save the draft. Failed saves retain the local drawing. Drafts never govern
   customer checks or public map data.
4. Review impact. The preview lists newly included/excluded **active official**
   branches. Its editable quote count is a **conservative revalidation scope**,
   not a claim that every counted quote is now outside coverage. Every editable
   quote is checked at its next endpoint change or finalization; no historical
   quote is rewritten. Existing sent/paid/frozen commitments are preserved.
5. Explicitly confirm publication of that saved draft/version. Global revisions
   prevent another editor, city activation/deactivation, or policy change from
   being overwritten by stale work. Published city interiors cannot overlap,
   including an inactive city's saved published region.

Coverage revision/publication and authoritative quote writes share a transaction
lock held through the final persistence operation. Public coverage is `no-store`;
eligibility is never cached as authority. Only successful provider point
resolutions are cached, for five minutes and at most 500 entries per process.
Legacy/saved text resolution requests canonical provider addresses and display
labels. When Text Search returns multiple candidates, it accepts only a unique
whole-address match (or a whole display-name-plus-address match). Comparison
normalizes case, accents and punctuation, not numbers, units, street names or city
names. No exact match or multiple exact matches stays unresolved; a second
candidate alone is not grounds for rejecting an exact selected address. Draft
saving, completion, new-offer revalidation and text-context branch discovery use
this same contract.

The public API exposes only active published cities, eligible branch locations,
revision and policy/readiness flags. It never returns drafts, audits, customers,
quote IDs, contacts or quote impact counts.

## Activation checklist — separate owner approval required

- Confirm reviewed published geometry for **every** active configured city.
- Confirm at least one official, active, otherwise eligible branch inside each.
- Test boundary edges/vertices, islands, nearby excluded areas, a shared border,
  branch URL prefills, reservations, assisted sales and a normal public quote.
- Confirm Maps JavaScript rendering under actual restricted browser credentials
  in desktop and mobile ES/EN. Synthetic browser tests do not establish this.
- Review the included/excluded branches and the conservative editable-quote
  impact. Existing offers/bookings remain readable; do not retroactively remap.
- Recheck quote-save schema readiness using the independently reviewed rollout.
- Only after approval, change **coverage enforcement** in the admin controls.
  This is not the intercity switch. Readiness alone never activates anything.

**Allow intercity moves stays off.** Its future geographic effect permits
endpoints in different active published cities, never an uncovered endpoint.
Turning it on supplies no intercity prices, dispatch, appointment authority or
operational capability. Those require separate approval and implementation.

## Contract and caller coverage

- `shared/serviceCoverage.ts`: finite/ranged GeoJSON, closure, degeneracy,
  intersection/complexity limits; edges/vertices included; shared-border
  ambiguity is rejected instead of choosing a city by ordering.
- `server/services/serviceCoverage.ts`: trusted server Places or canonical branch
  points, active-city membership, same-city/intercity policy, filtered branches.
- `quoteEligibilityService` and storage persistence: complete creation, endpoint
  edits, assisted drafts, final submission and reviewed route edits; incomplete
  deferred starts cannot become complete without checks.
- `quoteSubmission` and final offers: authoritative current-revision validation
  at new finalization/send, not unrelated historical reads or payment receipts.
- Branch browse/search, recommendations, proximity, availability, reservation
  handoff/redemption and URL-prefill selection retain their independent checks.
- Shared AddressAutocomplete / QuoteWizard cover public, saved-address text,
  assisted and embedded intake. Editing retires stale place/location/coverage
  evidence. Delayed responses cannot reinstate eligibility.
- Availability-calendar origin evidence is independently resolved against the
  geographic contract before choosing days. It does not change reviewed
  contractual cities, timezones or frozen appointments.

Failures use `COVERAGE_OUTSIDE`, `COVERAGE_INTERCITY_DISABLED`,
`COVERAGE_AMBIGUOUS`, `COVERAGE_UNRESOLVED`,
`COVERAGE_PROVIDER_UNAVAILABLE` and `COVERAGE_SETUP_UNAVAILABLE`. Only the first
three are geographic/policy rejections; provider/setup failures are retry/setup
states, never a claim that an address is outside. The recovery action opens the
in-app map without clearing form text, inventory, contacts or dates.

## Verification

Run the disposable synthetic suite, never live synthetic bookings:

```sh
node scripts/run-isolated-tests.mjs shared/serviceCoverage.test.ts \
  server/serviceCoverage.integration.test.ts server/serviceCoverage.browser.test.ts \
  server/services/quoteEligibilityService.test.ts \
  server/services/quoteEligibilityService.integration.test.ts \
  server/storageBranchVerification.integration.test.ts \
  server/assistedStorage.browser.test.ts server/services/finalOffers.db.test.ts
npm run check
npm run build
```

The new browser suite uses a synthetic Google Maps API and intercepted Places
responses. It verifies bilingual mobile recovery, real DOM focus/Escape and
fullscreen behavior, visible-map layer configuration, markers, stale results,
draft creation/deletion/save/preview/publish. It is **not** evidence of a live
Google Maps render, real provider eligibility, stock or an authorized booking.
