# Dynamic quote worklist

Cotizaciones opens Kanban unless `view=list` is explicitly selected. The list
uses the same authorized, deduplicated collection and filters as the board.
Only the list is paginated (25 quotes per page). No assignment, payment or
commercial-stage permissions are added.

## URL contract

The existing `search`, `stage`, `owner` and verified submission `cohort=mine`
parameters remain independent. Additional parameters:

- `origin`: `public`, `assisted`, `self_service`, or `unknown` (capture mode,
  never an inferred marketing channel).
- `creator`: known original creator ID, `mine`, or `unknown`. People come only
  from the viewer's returned worklist, not an assignment directory. Unknown
  includes absent identity and retained references whose identity is unavailable.
- `owner`: also offers `unknown` for assigned references with unavailable identity,
  separately from `unassigned`.
- `sort`: `amount`, `volume`, `createdAt`, or `moveDate`.
- `direction`: `asc` or `desc`; default is creation date descending.
- `page`: positive bounded integer. Impossible pages clamp after all required
  sources settle successfully; filtering/sorting resets the page.

Malformed enum/page values use safe defaults. Other URL state, including an
explicit list choice, is preserved when changing filters. Column visibility is
session-local component state, not part of the filter URL contract.

## Values and ordering

Customer quote amount precedence is proposal → final → suggested → estimate.
A valid zero remains zero; a present invalid value is unknown rather than a
lower-priority price. Each displayed value identifies its source and currency;
missing currency remains explicit. No exchange-rate conversion is performed.
Amount ordering uses fixed alphabetical currency groups, with unknown currency
after known currencies, then numeric ordering within each group. Invalid or
absent numeric amounts are last in both directions. All sorting precedes
pagination and ties use quote ID for deterministic ordering.

Volume is only the saved `requiredVehicleVolumeM3`; no calculation from home-size
categories, storage floor area or inventory is introduced. Missing/invalid
measurements display an em dash. Dates sort by saved timestamps; missing/invalid
dates remain last.

Original entered-by identity is not replaced by the current owner, customer or
verified submission actor. Optional acquisition-history failures do not erase a
known capture mode. Partial-source failures show only loaded matches, never a
verified total or a verified-empty result.

The all-operations CSV keeps its original scope and ignores the table filters
and ordering.
