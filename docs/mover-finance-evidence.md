# Mover Finance evidence contract

This is read-only financial visibility, not a payable ledger. Finance access
requires the selected active staff role's `module:payments` (or superadmin `*`),
independently of company, document and fleet permissions. Existing company
workspace access still governs access to the surrounding directory. Payments
also offers a finance-only company selector for accounting staff without
company-management permission. Source
inspection and CSV use the same financial authority and company projection.
No customer or personnel identities, addresses, bank references, receipt
attachments, payment links, provider payloads or arbitrary event metadata are
returned. No new Mover-team financial grant is inferred from operational roles.

## Field-by-field evidence

| Field | Authoritative source | Meaning / limit |
| --- | --- | --- |
| Proposed compensation | `sourcing_commitments.compensation/currency/terms/status` | Explicit commercial selection proposal, never earned or paid. Includes historical/current flag. |
| Accepted compensation | Same record with `status=accepted` | Agreement evidence only. Does not establish due date, earned recognition or settlement. |
| Bid amount | `quote_bids.amount/currency/status`, explicit bid amount basis | Proposal, even when selected. Do not add to selected compensation; these may describe the same work. |
| Assignment without commitment | `dispatch_assignments` | Operational identity with unknown compensation, not zero. |
| Service stage | `operational_services` via that company's exact assignment | Context, not financial recognition. A successor assignment is not attributed to the former Mover. |
| Internal fleet | `mover_profiles.is_internal` | Internal accounting context, never inferred external commission. |
| Earned / due | No authoritative recognition or payable-schedule source exists | Unknown with missing basis. Completion or acceptance cannot calculate these. |
| Mover paid / settlement / adjustment | No authoritative Mover settlement source exists | Unknown, not zero, irrespective of customer receipt or provider reversal. No manual settlement recording is authorized. |
| Commission / net | No approved recorded commission/deduction formula exists | Not configured / Unknown. Never use customer price minus compensation or sample percentages. |
| Customer receipts | `quote_payment_receipts`, `quote_additional_charge_receipts` | Separately labeled customer context, raw source status and currency. Verified does not mean Mover paid. |
| Customer refunds | `quote_refunds` plus original cancellation calculation currency | Separately labeled customer context. Never use current quote currency, infer Mover deductions or assume pending execution succeeded. |
| Customer reversals | Whitelisted `quote_finance_events` types | Event presence only; event does not record an authoritative amount. Refunded, chargeback and reversed chargeback stay visible for review; no netting. |
| Cancellation | Cancellation record or quote cancellation stage | Review flag only; does not cancel or settle any Mover payable. |
| Currency discrepancy | Customer receipt currency compared with explicit commitment currency | Review comparison, not proof that either source is wrong. No conversion or mixed totals. |
| Period | Source `created_at`, bid `submitted_at`, receipt `effective_at` | Inclusive UTC filter dates, explicitly labeled source-date period, not earned period. Service window retains recorded timezone separately. |

## Incomplete data and reconciliation

Each source reports available, unavailable (missing table/column), or not
configured. An available source with no records is empty; unavailable is never
reported as an empty complete ledger. Optional reads use savepoints in a single
read-only repeatable-read transaction. Other failures fail the request.
An unavailable contributing source marks displayed rows `incomplete_sources`.

Reconciliation compares source-backed compensation against operational status,
customer-payment context and missing settlement/recognition evidence. Filters
include dates, exact currency, stage and exception. Source disclosure preserves
the source ID, basis, terms and service window; it does not upgrade evidence.
No saved reconciliation notes/statuses are introduced; there are no write APIs.
No amount changes, provider requests, balances, payouts or schedules are created.

No totals are claimed: bids can overlap commitments, proposed amounts are not
income, currencies differ and settlement evidence is incomplete. Display rounds
to the shared two-decimal monetary convention without altering source precision;
CSV includes two-decimal display values alongside exact source decimals and the
filtered authorized projection, including unknown-value explanations, with
spreadsheet formula protection. Typed period and source-availability metadata
rows preserve incomplete/unconfigured context even when no evidence rows match.
