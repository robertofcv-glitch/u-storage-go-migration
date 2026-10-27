# Missing quote visibility: RK-000037

## Target and read-only findings

Investigated on 2026-10-27. The deployment lookup identified
`https://u-storage-go.com.mx` as the published primary URL. The owner supplied
`/admin/dashboard/quotes/59b212b8-209b-4344-9d2c-3e19a8d3fc16`
and confirmed that its detail page currently opens while signed in.

Authorized, read-only production-replica queries resolved that exact ID to
RK-000037, rather than matching on a customer name or copying preview data:

| Persisted evidence | Result |
| --- | --- |
| Record exists | Yes |
| `is_partial` | `true` |
| `commercial_stage` | `NULL` |
| `workflow_status` | `intake` |
| `quote_origin` | `public` |
| Created | 2026-10-27 05:59:12.646 UTC |
| Last updated | 2026-10-27 06:00:58.384 UTC |
| Admin creator | None |
| Commercial sent / confirmed timestamps | Both absent |
| `assisted_draft_closures` row | None |
| Quote-target `admin_deletion_operations` row | None |
| `guest_quote_submissions` row | None |
| `pre_quote_notifications` row | None |
| `quote_activity_log` / `quote_status_history` rows | None |

The base record and related evidence above were read together in one SELECT.
No contact details, session proof, notification payloads or credentials were
exported. The initial access attempt failed authentication; after the owner's
reply, authorized production queries succeeded.

## Explanation and disposition

This is a retained public **partial draft**, not a missing submitted quote.
There is no observed submission evidence contradicting that persisted state.
A folio, detail-page access, or an operational Nueva/intake label does not
establish submission. Lack of a final offer sent to the customer would not, by
itself, justify excluding an otherwise submitted Nueva request.

The application behavior investigated before the subsequent Iniciada request
explains the exclusion:

- `server/storage.ts` uses a left user join, so an absent customer account does
  not remove the quote. It excludes discarded IDs and projects commercial state.
- `classifyHistoricalQuote` classifies this unstaged partial record as `draft`.
- `server/routes.ts` restricts partial-record reads to the creator or superadmin.
  This public record has no admin creator, so the superadmin draft boundary
  applies; do not grant other staff access just to reveal it.
- `partitionSalesQuotes` separates drafts from the received collection and
  deduplicates eligible submitted records.
- `AdminQuotes.tsx` places authorized non-assisted partial records in
  **Venta asistida y borradores**, as **Borrador parcial**, using the existing
  detail route. They do not count toward **Cotizaciones recibidas**.

**No production data repair or runtime behavior change is indicated by these
findings.** Keep the record in its draft workspace. Do not set `is_partial=false`,
assign Nueva, fabricate receipts, recreate the quote, or infer deletion.
Any actual submission must go through the normal customer-authorized completion
flow and its validation, not an administrative visibility workaround.

## Subsequent owner-approved product change

The owner subsequently requested that all saved drafts appear as **Iniciada**
quotes, share the normal quote visualizations and deletion controls, and allow
Commercial to finish customer/public and assisted starts over the phone.
That changes the intended product behavior rather than contradicting the
read-only finding above. It does not retroactively submit RK-000037.

See [Started quote commercial flow](started-quote-commercial-flow.md) for the
implementation boundaries, affected surfaces, tests and pending published check.
The earlier draft-only visibility and customer-only completion descriptions
above record the investigated baseline, not the new intended workflow.

## Verification and limits

New isolated regression cases reproduce this record's classification shape
with synthetic identities. They check draft/detail classification agreement,
duplicate suppression, draft exclusion with optional evidence available or
unavailable, no read-time mutation, and an independent submitted Nueva request
appearing once without final-offer send evidence. Existing access tests cover
creator/superadmin boundaries; none were relaxed.

Executed checks passed: `npm run check`, and the isolated runner for
`shared/quoteSalesWorkspace.test.ts`, `shared/quoteLifecycle.test.ts` and
`server/services/assistedDraftAccess.db.test.ts` (nine tests). A preview capture
of the protected admin URL rendered the public landing page without a signed-in
session; it did not verify the admin workspace.

Production database evidence is real; regression fixtures are not published
verification. No signed-in browser session was available to this investigation:
the actual live detail JSON and collection JSON were not compared in the same
session. The owner's successful detail-page check is owner-supplied evidence.
The deployed code revision and the exact source of the reported Nueva label
were not established. No claim is made that this record now appears in the
published draft panel, or that a published received-panel defect was repaired.

For a final signed-in check, a superadmin should refresh the published
Cotizaciones page, open **Venta asistida y borradores**, and find RK-000037
exactly once as a partial draft. In the same session, compare GET
`/api/admin/quotes` with GET
`/api/admin/quotes/59b212b8-209b-4344-9d2c-3e19a8d3fc16`.
Only share the target's classification fields and HTTP status, not an entire
collection, contact data, cookies or tokens. If the current live responses
disagree with this snapshot, investigate that evidence before selecting a fix.

No deployment, production writes, recovery execution, outbound activation or
changes to ownership, payment, audit history or authorization were performed.
