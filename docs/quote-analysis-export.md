# Quote analysis CSV

The existing **Quotes → Export CSV** link exports all authorized current quote
records, including visible drafts, rather than the current page/filter results.
The existing quote-module, Quotes section and draft-ownership guards still apply.
An explicitly supplied valid `status` query parameter scopes the export.

## Coverage and format

One row represents one quote. Existing operations columns remain, followed by:

- Every current base quote business column, explicitly allowlisted. The client
  session identifier and storage redemption/exchange/reference-hash identifiers
  are deliberately excluded.
- Current administrative/work-queue stage, distinct from raw stored stage and
  workflow. Evidence-unavailable flags remain explicit.
- Estimate low/high/currency, stored legacy final price, proposed price fields,
  latest offered total and explicitly accepted offer total/currency. The legacy
  `final_price` has no standalone stored currency: export a currency only when
  the selected bid establishes it, otherwise mark `not_recorded`. Never borrow
  an estimate currency or treat administrative Programada placement as payment.
- Current lost-reason code, Spanish/English label, actual written explanation and
  closure time. Reopened leads retain separate last-loss-history fields.
- Customer contact/account, company, creator/current follow-up owner, owners at
  sending/confirmation and the same submission/generator evidence as the existing
  lead-generator report. Profile names describe the present retained account.
- Acquisition and campaign evidence, storage context, dates/availability, capacity,
  inventory items/quantities/dimensions, services, add-ons, invitations and bids.
  Service/add-on catalog descriptions and base prices are marked as present-day
  catalog data, not historical quoted prices; frozen offers remain separate.
- Named JSON detail columns for stage/audit/activity history, offer revisions,
  delivery state, customer decisions, payment receipts/events, cancellation/refund,
  additional charges/receipts, price adjustments, dispatch/sourcing, operational
  services and document metadata.

Related collections stay in JSON cells rather than multiplying quote rows.
Each separately loaded collection has a status and count. Missing optional tables
are marked `unavailable_schema`, not zero activity. Column/query errors fail the
export explicitly instead of hiding unreadable records. Protected ledger,
commercial-agreement and operational collections require the same Quotes
management authority as their current APIs; other viewers see `restricted`.
Loss-only finance evidence is limited to the reason and written explanation.

Timestamp columns use ISO UTC; calendar preference fields retain their recorded
date strings. Currency groups are never converted or combined. Gross verified
receipt totals are grouped by currency and are **not net revenue** or a booking
metric; refunds/cancellations remain independent records.

UTF-8 BOM, CRLF record separators, quoted fields and spreadsheet-formula
neutralization support Excel. Raw files/PDFs, access links/tokens, credentials,
provider payloads, account recovery data and payment banking credentials are not
exported. Document metadata is included. Very long JSON cells may exceed Excel's
display limits; the CSV itself retains the complete reviewed business content
and can be parsed with Power Query or another CSV/JSON analysis tool.

## Audit, not a new history screen

Export requests write to the existing `activity_logs` table using the authenticated
caller, not a caller-supplied identity:

- `quote.csv_export_requested`
- `quote.csv_export_prepared`
- `quote.csv_export_response_completed` / `quote.csv_export_response_aborted`
- `quote.csv_export_failed`

The export reference correlates the records and response header. Prepared and
terminal records contain row/column counts, filename, byte count, schema version
and SHA-256 fingerprint, but no exported customer values or quote arrays.
No CSV bytes are released unless the requested/prepared audit writes succeeded.
If a terminal audit write fails, the earlier durable preparation record remains.
HTTP completion proves server response completion, **not** that the user saved or
opened the file. HEAD requests do not generate exports/audit download events.

Large CSV output is validated/fingerprinted, then streamed with backpressure from
the same in-memory observations; there is no second database pass or temporary
customer-data file. No new tables, production DDL or visible history UI are added.
