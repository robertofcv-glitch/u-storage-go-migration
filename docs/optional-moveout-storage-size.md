# Optional origin-bodega size

For a verified U-Storage origin, the Services step offers an optional existing
unit size disclosure. It is not a rental selection and never requires a new unit.

- Opt-in requests reported sizes from that exact branch's separate unfiltered
  reported-size adapter, without an inventory-volume filter, rental ranking,
  eight-option cap or generic fallback catalog. Coverage is explicitly partial.
- Customers can choose a reported area or enter their own square meters.
  Height is optional; listing height or capacity/area can prefill it.
- Area alone is saved. With valid area and height, the UI compares estimated
  unit volume with the current inventory volume as a review signal.
- Inventory weight and volume still determine truck recommendations.
- The unit may be partly empty or only some contents may be moving. Below 25%
  inventory/capacity is a yellow confirmation prompt, not an occupancy error;
  from 25% through 100% is green and above 100% asks for measurement/inventory
  review in red. These are display heuristics only; no truck is increased by
  this comparison. Missing/stale inventory is unknown, never an assumed zero.
- Failed/empty listings retain manual entry. Skipping clears recorded optional
  measurements. Branch/direction changes retire the old unit's measurements.
- The review step shows entered measurements. The public save route validates
  them and requires a canonical storage origin; missing persistence fails
  explicitly and atomically, never silently acknowledging unsaved information.
- Both assisted and public paths persist optional area/height, support decimal
  commas or points and share the same direction-specific read-only assessment.
  If recording is unavailable, entered values are retained visibly and saves
  fail explicitly; the optional information can be deliberately skipped, even
  when a resumed save fails before Services.

See `docs/public-assisted-quote-parity.md` for current customer/assisted parity
and its verification boundary. Existing-destination area and height are required;
the move-out disclosure described here remains optional for both audiences.

See `docs/assisted-existing-storage.md` for provider investigation, catalog
limitations, request bounds, heuristic rationale and isolated evidence.

## Release boundary

The optional metadata uses the existing reviewed
`migrations/0023_assisted_existing_storage.sql`: two nullable numeric fields and
two positive-finite-or-null validation checks. It remains outside mandatory
base quote projections and quote-saving readiness.

Read-only managed development and production inspections on 2026-10-26 UTC
found both metadata fields absent. No managed schema or production data was
changed for this feature. Preparing these two fields/checks requires a separate
bounded approval; it is not covered by the earlier prospect-schema repair.
The UI leaves optional recording unavailable on targets lacking these fields,
while allowing quotes to continue normally.

After approved development preparation, review the additive Publish diff,
preserve all data and launch guards, and verify actual production metadata
capability and a save/reload before declaring this feature live.

## Verification

Type checking and the production build pass. Disposable browser tests cover
Spanish/mobile and English/desktop opt-in, reported suggestions, height
derivation, manual override, invalid input, area-only save, listing failure,
review and opt-out. Isolated database tests cover persistence, invalid values,
canonical origin checks, context clearing, explicit missing-schema failure and
continued quote capture without measurements. Availability-adapter and public
submission regression suites also pass. No live customer/provider writes were
used for this evidence.
