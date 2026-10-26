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
a setup failure. Administrative readiness/publication checks reject a
missing/invalid published boundary. Optional customer capture and catalog reads
instead continue with Commercial review, without claiming verified eligibility.
Do not drop configuration after activation;
disable enforcement through the audited policy control if an explicitly approved
rollback to the previous geographic behavior is needed.

The fresh-launch export deliberately excludes this state: its audit contains
prior actors and its operational approval must not be silently carried to a new
environment. Prepare/review the target environment explicitly. No user/prospect
schema changes are included; the independent public quote schema rollout remains
responsible for quote-save readiness.

## Browser Maps setup

The client lazy loader reads `VITE_GOOGLE_MAPS_API_KEY`. This is **separate** from
the server's `GOOGLE_PLACES_API_KEY`; never copy the server key into a `VITE_*`
variable. Browser keys are inherently visible in client bundles/network requests.
Secure entry protects the setup process, not secrecy after bundling; Google Cloud
restrictions protect the browser credential.

Owner setup (requires access to the intended Google Cloud project):

1. Create/approve a **distinct** browser key, restricted to **Websites (HTTP
   referrers)**. Allow the actual approved HTTPS preview host with `/*`, including
   the host used when opening preview in a new tab. Do not allow all websites or
   guess a published hostname. A task fork's preview host may differ from main.
2. Enable and API-restrict this key to **Maps JavaScript API**. The coverage
   editor's search calls `/api/places/autocomplete` and `/api/places/details`;
   those are server proxies using **Places API (New)** and the server key.
   No browser Places/search library or separate Geocoding API is used here.
3. Confirm billing readiness, bounded quotas and billing alerts. This checklist
   does not authorize changing Google Cloud credentials, restrictions or quotas.
4. Enter only the approved browser key as `VITE_GOOGLE_MAPS_API_KEY` through
   Replit **Secrets**, never chat, source, screenshots or logs. Restart the
   **Start application** development workflow and reload preview. Retry alone
   cannot pick up a key absent from the running Vite environment.
5. With an authorized existing admin session, open the city editor. Confirm a
   real Google base map, available official branch markers, saved draft/published
   overlays and a search for a non-personal public place. Do not save, publish,
   change policy or edit existing boundaries during this check.

**Production is separate:** Vite substitutes `VITE_*` at **build time**.
Configuring a production runtime secret or restarting an old compiled bundle
does not update its key. Under a separately approved rollout, configure the build
environment's browser key, approve its actual published HTTP referrer, rebuild
and deploy. This task does not approve that rollout or production verification.

Missing-key, network/timeout and Google authorization errors have separate safe
guidance. `gm_authFailure` is observed even after map construction; authorization
errors require the owner to check API enablement, HTTP referrers, billing and
quotas, without assuming which failed. Retry removes failed loader state and
reinitializes maps, not coverage data; completed local draft geometry and pending
drawing vertices remain in memory. Reloading/restarting the page is different:
unsaved local work is not durable across a full page reload. Save an existing
valid draft deliberately before a restart if retaining it is necessary.
Provider/setup failures are never out-of-area determinations.

The editor uses supported native editable `google.maps.Polygon` paths.
Each pending corner has a marker; the distinct starting marker and **Cerrar
polígono / Close polygon** close the shape after three distinct corners.
Double-click is not a finish action; double-click zoom is disabled while drawing.
**Cancelar zona / Cancel area** removes only the pending outline. Save,
impact review, address test and publication require closing or cancelling it
first. Completed-zone counts never silently count an unfinished outline.

Native draggable corners and midpoint insertion handles (including the closing
edge) operate on stable MVC paths. React records edits without replacing the
polygon during the gesture. Invalid shapes remain editable locally; validation
prevents persistence and explains the issue. Conflicts and failed requests
preserve local geometry. Saved GeoJSON rings are explicitly closed, with no
duplicated closing corner in the editable path.

It does not use DrawingManager or
the removed Google Drawing Library. Multiple disconnected polygons are supported.
Holes and antimeridian-spanning shapes are explicitly unsupported.
Google's [native editable shapes](https://developers.google.com/maps/documentation/javascript/shapes#user-editable)
remain the editing implementation, not a replacement toolkit. The former
[Drawing Library](https://developers.google.com/maps/deprecations#drawing_library_deprecated_as_of_aug_8_2025)
is unavailable as of May 2026.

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

Confirmed outside-area notices also provide a change-address action and the
existing Commercial telephone channel, **800 966 0000**, in both languages.
Unknown errors and unavailable/unresolved lookups are not labeled outside.
An unavailable lookup for one endpoint cannot hide a geographic denial already
established independently by the other endpoint's trusted location or branch ID.
Valid published geometry continues to filter warehouses even when an address
lookup cannot establish the context city. If the geometry/state itself cannot
be retrieved, public branch discovery retains its optional fallback and returns
`coverageReviewRequired: true`, not verified geographic eligibility.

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

Browser-map repair verification also covers missing configuration (no provider
request), failed/empty scripts, authorization rejection before and after map
construction, a stalled script timing out and successful retry while that old
request remains pending. Editor retry preserves exact unsaved vertices and
published/branch layers without re-fetching or writing coverage; public recovery
retry retains the selected quote address. These remain synthetic checks.

### Live preview check after secure browser-key entry

On 2026-10-26 the owner entered `VITE_GOOGLE_MAPS_API_KEY` through Secrets and
the development workflow was restarted. A real browser on the preview HTTPS
origin loaded the application's actual lazy loader without substituting Google's
script. Google initially reported **`RefererNotAllowedMapError`** after map
construction. The owner subsequently added the exact preview host (`/*`) to the
distinct browser key's allowed websites. The follow-up real-browser check
verified **real base-map tiles**, `tilesloaded` and map idle, and a screenshot
showed the Google map centered on Mexico City. There were no provider
authorization errors. No restrictions were changed by the agent, and no
production rebuild or deployment was performed.

Server-proxied autocomplete and details for **Ciudad de México** resolved a real
location successfully. The public coverage endpoint returned HTTP 200 with no
public cities or branches in this isolated preview; no sample boundaries or
markers were written to fill that gap. Signed-in editor access, private saved
draft/published overlays and official branch rendering remain unverified with
the real provider in that signed-in editor. The capture browser has no existing admin session, and
authentication was not bypassed. The isolated synthetic suite verifies those
layer/retention contracts separately; it is not a live editor sign-off.
