# Quantitative display boundaries

Use `shared/numberPresentation.ts` only at presentation boundaries.
`formatQuantity` uses the current Spanish/English locale, nearest-hundredth
rounding and no forced fractional zeros. `formatAmount` keeps two currency
decimals. `presentationNumberFormatter` preserves intentional lower precision,
but never allows more than two decimals. Missing, blank, malformed and nonfinite
values display `—`, not zero. Source strings must be ungrouped decimal numbers,
optionally with a decimal exponent; provider prose is not parsed.

## Audited surfaces

| Boundary | Coverage |
| --- | --- |
| Submitted moving request | Shared customer/assisted storage receipt |
| Storage choices | Wizard cards, accessible names, selected summary, recommendations, reference cards and both existing/move-out assessments |
| Saved scope | Storage snapshot/context, admin/client quote details, intake and operational requirements, bid packets |
| Inventory | Category weight/volume/density and inventory weight summaries |
| Commercial | Price ranges, offers, add-on percentages/catalog prices, finance/payment/checkout screens, service collections, pricing settings |
| Mover | Fleet capacities, vehicle-type options, proposals, bids, quote summaries and shared dispatch money |
| Analytics | Quantities, percentages, common chart tooltip and automation totals |
| New authored output | Legacy quotation PDF, immutable-offer PDF generation and final-offer manual sharing text |

Intentional integer and one-decimal displays remain lower precision. All editable
inputs, selection keys, exact snapshots, fit comparisons, calculations, database
values and request/URL construction remain independent of these strings.
Reference-card variants that round to the same label remain independently
selectable by their original exact measurements.

## Deliberate exclusions

- Identifiers, reference and unit codes, phones, dates, coordinates and technical
  JSON/debug payloads are not quantities.
- Provider-authored dimensions, promotions, labels and free text are not rewritten.
- Existing stored PDF bytes, historical messages, accepted terms, user-authored
  instructions and other frozen prose are not regenerated or edited.
- Email templates receiving preformatted prices retain the caller's formatting;
  existing callers already use currency formatting capped at two decimals.
- No schema/provider changes, outbound delivery, activation or publication.

## Verification

`npm run test:number-presentation` runs isolated formatter, rendered storage,
receipt, raw-selection, PDF and sharing regressions in both languages. The
existing raw-precision assertions on measurement inputs and saved snapshots remain.
`npm run test:storage-area` exercises the real wizard against browser-only
synthetic responses in its own isolated Vite server, including raw snapshots in
saves and final submission. `npm run check` and `npm run build`
cover the full platform.
