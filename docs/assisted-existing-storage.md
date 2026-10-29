# Assisted existing-unit assessment

> Customer-facing scope update: [Public and assisted quote parity](public-assisted-quote-parity.md)
> now authorizes and documents the same required existing-destination measurement
> experience for public, signed-in and embedded customers. Earlier statements
> below about preserving the public contract describe the original assisted-only
> work, not the current scope. Provider observations and rollout approval
> boundaries below remain unchanged.

Persisted measurements require `migrations/0023_assisted_existing_storage.sql`
through a separately approved schema rollout. The quote-loading compatibility
repair does not apply or authorize that rollout. Base quote reads and capture
readiness do not require these columns. Measurement detail/resume reads expose
`storageExistingMeasurementsAvailable: false` and omit the measurements when
either column is absent; they do not fabricate saved nulls or zeroes.
Entered measurements are rejected with `STORAGE_MEASUREMENTS_UNAVAILABLE`
(503) before saving other fields. Internal null resets remain safe without the
metadata schema. With both columns installed, values are read and written
explicitly in the quote transaction, preserving the migration's constraints.
New fields do not reuse suggested or selected rental-unit measurements.

For the isolated launch preview, inspect readiness with
`node scripts/activate-preview-storage-measurements.mjs`. The explicit `--apply`
option verifies the loopback target's dataset marker, creates a private database
backup, installs only the two measurement columns and positive-value checks,
and verifies existing quote records are unchanged. It never uses the inherited
database URL or changes source/production. Migration retries are idempotent.
This preview repair does not authorize a production schema rollout.

The optional columns intentionally are not part of the base ORM quote table.
Do not use a broad schema push/diff to delete existing optional columns: retain
the reviewed migration as their schema authority. No database/schema changes
are required for the loading repair. See `docs/quote-loading-release-handoff.md`.

Sales operators choose a floor area from the selected branch's scraped listing
or enter square meters themselves, and enter/edit estimated height in meters.
Returned listings are partial coverage, not a complete warehouse catalog or
proof of customer ownership or availability. A returned height may prefill the
editable estimate; if only capacity is reported, height is derived as capacity
divided by area. With neither, height must be entered manually.
Selecting a reference without a height or capacity clears a prior reference's
height. Decimal commas and decimal points are accepted in both UI languages;
submitted values are normalized finite positive numbers. Numeric representation
noise is deduplicated at 12 significant digits, retaining distinct height and
capacity variants. Displayed reference values retain up to eight decimal places.

Fit compares current inventory volume with area × estimated height. This simple
estimate makes no allowance for gaps, aisles or occupied space and is not a
packing guarantee. Missing/nonpositive inventory volume is unknown, not empty.
An insufficient estimate does not block the moving quote or create rental intent.
Move-outs do not require destination measurements.

## Read-only branch sizes, separate from rental recommendations

`GET /api/ustorage/reported-sizes?branchId=…` verifies the explicit active official
branch and its service coverage, then requests the official unfiltered listing
at `https://u-storage.com.mx/plugin/datos?loc=<externalId>&buscador=true`.
The provider response is grouped by external branch ID, category and unit ID.
The adapter rejects wrong/mixed branch identities. It reads all valid reported
areas/heights/capacities without requiring a rentable code, price, recommendation
rank or availability flag; any reported unavailable rows remain valid size
references. It never samples volume bands and never applies the rental
eight-option cap. The existing rental adapter and handoff remain separate.

Requests use one five-second deadline, reject redirects and responses larger
than 2 MiB rather than silently truncating, coalesce simultaneous requests for
the same branch, and cache at most 100 branch identities for 60 seconds,
including failures to bound outage fan-out. Browser refreshes are explicit
read-only requests; cached provider evidence can be up to 60 seconds old.
Aborted/late responses cannot replace another selected branch's sizes, and
refresh never rewrites entered measurements.

### Actual provider investigation — 2026-10-28 UTC

The public `buscar-bodega/` and branch-page JavaScript both call `plugin/datos`
with the exact branch's external ID and label it online availability. A
read-only request for Universidad (`loc=19`) returned 20 reported units and
19 distinct raw area/height/volume combinations, already more than eight.
The public branch pages expose generic category labels including “Agotado”,
not a verified per-branch catalog of unavailable or occupied historical sizes.
The inspected public code does not expose a historical/full-catalog switch.
The older `mejor` endpoint chooses a recommendation for a volume range.
Neither response proves complete coverage of occupied, historical or unavailable
units. No rental, reservation, provider authentication or customer write was made.

Consequently the API always returns `coverage: partial` and limitation
`historical_and_unavailable_sizes_not_proven`, with distinct reported, empty,
wrong-branch and error states. UI copy discloses partial coverage and keeps
manual entry. A complete existing-size catalog, including unavailable sizes,
**is not proven**; an authoritative provider feed or documented catalog contract
is still needed. Fixture rows marked unavailable prove our handling only, not
that the live provider currently exposes such rows.

## Display-only assessments

Move-in: green means positive fresh inventory is below 85% of area × estimated
height; yellow means missing data or a ratio from **85% through 100% inclusive**;
red means the estimated inventory exceeds capacity. The 85% threshold is a
conservative conversation prompt chosen to leave time to confirm usable space
before a nominally full estimate, not an empirically proven packing factor.
It reserves no space and changes no commercial or truck-capacity rule. Even
green requires checking occupied space, shape, access and stacking; it never
confirms free space or physical fit. Machine floating-point noise alone does
not turn decimal equality into an above-capacity result.

Move-out: compare declared moving inventory, not destination fit or mandatory
occupancy. A ratio **below 25%** prompts confirmation that the unit is partly
empty, only some contents are moving, or items are missing. This threshold is
only a conspicuous-disparity review heuristic, not a claim that a unit should
be full. From 25% through 100% inclusive the comparison is green; above capacity
is red and asks for measurement/inventory review, never a larger truck by
default. Missing measurements or stale/missing inventory are yellow/unknown,
not zero. Known numbers remain visible when the other evidence is missing.

Both directions expose icons, explicit status text, next actions and polite,
atomic result announcements. Red/yellow assessments alone do not block
completion or create rental intent. Existing assisted move-in measurement
validation is unchanged; move-out area disclosure, estimated height and skip
remain optional. Staff review uses complete unchanged inventory evidence,
not operational truck volume, and retires the assessment when inventory is edited.

## Persistence and evidence boundary

Assisted move-out now saves explicitly entered optional measurements after
the branch is verified, including saves carrying `toBranchId: null`; branch
or direction changes still retire old measurements. All size/assessment
surfaces use the same direction-specific rules, including review/admin reuse.
Optional public browser drafts retain their explicit branch/direction context
locally for resume, without sending trusted classification fields to the server.
Move-out saves are serialized as assisted saves already were. Entered optional
measurements are not silently dropped if capability becomes unavailable;
an explicit skip is offered even when resume fails before Services.

Isolated suites cover the unfiltered adapter, bounds, branch identity, more
than eight sizes, reported-unavailable fixtures, numeric/height variants,
threshold boundaries, delayed responses, refresh/manual values, bilingual
mobile/keyboard interaction, autosave, navigation, review and submission.
Disposable server tests install the reviewed measurement migration **only in
synthetic databases**, exercise save/reload/finalize in both directions, and
verify atomic failure plus unrelated reads/capture without either or both
measurement columns. No managed schema was changed by these tests.

Isolated browser/server checks use synthetic data and do not prove completeness
or freshness of the real scraped provider, nor authenticate a real staff session.
Live rollout readiness and a real persisted save remain separately approval-gated;
this task does not apply that rollout, publish, backfill or activate outbound services.

### Production troubleshooting — 2026-10-28

A user-provided support reference was matched read-only to a 503 PATCH on the
assisted-draft endpoint at 16:24:29 UTC. The screenshot showed the measurement
capability disabled. Current readiness code returns false when fewer than both
optional columns are visible; a query failure propagates instead. Missing
columns are therefore the strongest supported explanation, not a directly
verified production schema result: production SQL inspection was denied by the
database access control. No account/branch-specific permission failure was
established, and no production schema/data change was made.

The UI message now distinguishes mandatory existing-destination measurements
from optional origin disclosure, explains that values remain in the current
form rather than claiming they were saved, and does not imply repeated retry
will fix a missing rollout. Confirm both columns in an authorized read-only
production session before the separately approved measurement rollout; do
not bypass the capability guard or mark the customer as needing a new rental
to work around an existing-unit recording failure.

### Verification scope

For the subsequent production schema diagnosis, completed bounded managed
development preparation and merge/release handoff, see
`docs/assisted-bodega-completion-diagnosis.md`. The authenticated production
inspection supersedes the earlier access denial: both measurement columns and
both checks were absent. Development is now prepared; production save/reload
and submission remain unverified until the owner's post-release walkthrough.

Type checking, the platform dropdown audit and the production build passed.
The running public quote entry was visually checked at mobile width; real
signed-in production UI was not exercised. Routed browser fixtures exercise
both languages, full wizard save/review/submit, optional-schema failure and
explicit skip, and focused admin edit/reload using real assessment components.
Passing isolated files include:

- `shared/existingStorageAssessment.test.ts`
- `server/services/ustorageReportedSizesService.test.ts`
- `server/services/ustorageAvailabilityService.test.ts`
- `server/services/storageStep4Journey.contract.test.ts`
- `server/services/storageMoveContext.contract.test.ts`
- `server/assistedStorage.integration.test.ts`
- `server/assistedStorage.browser.test.ts`
- `server/existingStorageAssessment.browser.test.ts`
- `server/adminStorageAssessment.browser.test.ts`
- `client/src/components/quote/NuevaIntake.browser.test.ts`
- `server/submittedStorage.integration.test.ts`
- `server/submittedStorage.browser.test.ts`
- `server/quoteSubmission.integration.test.ts`

Use `node scripts/run-isolated-tests.mjs <file paths>`; each database is synthetic
and outbound services are isolated. Server evidence includes assisted move-in
and move-out finalization, public optional-origin finalization with a narrow
ineligible rental receipt, and submission without optional measurement columns.
Public destination measurement writes remain outside the existing supported
public contract; this work does not widen that permission.

Broader exploratory checks were not green: `server/commercialJourney.integration.test.ts`
submits an assisted existing-unit fixture without required measurements and
expects a fleet reservation to be confirmed while the current outcome is
tentative; `server/quoteWorkspaces.browser.test.ts` did not finish within the
five-minute run window. Those checks do not establish a full commercial
end-to-end baseline. No financial, staffing or authorization rule was weakened
to satisfy them; focused admin editing and storage handoff evidence above
passed independently. They require separate fixture/journey investigation.

### Wizard navigation recovery

See `quote-navigation-recovery.md` for controlled reproduction of the retained-
inventory measurement rejection, bounded save/estimate recovery, matching
Back/Next pending states and ordered Retry/autosave acknowledgements. Those
navigation checks do not authorize or certify target-specific save readiness.
Required existing-destination measurements and optional origin skip remain
distinct; rejected required measurements are never dropped to advance.
