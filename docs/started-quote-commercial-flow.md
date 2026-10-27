# Iniciada: complete commercial-flow canvas

## Product contract

Every retained, unsubmitted moving-request quote is shown as **Iniciada**
(English: **Started**) in the authorized Commercial workspace. It remains the
same saved quote, not a replacement or a submitted request. It shares list,
Kanban, search, stage/owner filters, detail, CSV and existing superadmin deletion
controls with other quotes.

Iniciada **replaces** the former user-facing Drafts/Borradores terminology;
there is no parallel Drafts category. Navigation, continuation/recovery,
discard dialogs, empty/error states and funnel exclusions use quote/Started
terminology. Internal keys, endpoints and historical audit identifiers retain
their compatible names.

The persisted lifecycle value is still `draft`; no backfill or schema migration
is required just to display the stage. Existing records with a real formal
commercial stage retain that stage even if an old partial flag is inconsistent.
Discarded records stay excluded. Nothing in this change restores discarded or
deleted records.

## Surface and transition map

| Area | Treatment |
| --- | --- |
| Public/customer autosave | Retains its real ID, folio, owner, session, source and saved fields; appears as Iniciada, not Nueva. Mere visitors/calculations without a saved quote are not invented as quotes. |
| Assisted creation / existing customer / new lead | Existing customer matching, explicit lead association and retry keys remain; initial quote appears as Iniciada. |
| Commercial list | One worklist combines submitted and started quotes, deduplicated by ID. Its tab now says Solicitudes y cotizaciones so “received” is not misrepresented as formal submission. Errors do not silently show a zero total. |
| Kanban and filters | Iniciada has its own column and filter, same responsive card views and owner/search filters; no drag-to-submit or drag-to-confirm. Phone and original public/assisted source are visible. |
| Capture tab | Started quote shortcuts refer to the same IDs as the normal list and board; they are not a separate Drafts entity or category. |
| Detail and persistent lifecycle | Shared Iniciada label and initial lifecycle step; Continue opens the saved public/assisted request in the phone editor. |
| Phone editor | Uses the same ID and hydrates original route, dates, inventory, contact and optional-storage decisions. Save/resume do not submit or create an account. Editing never replaces original employee/creator/source with the collaborator. |
| Staff access | Active authorized Sales workspace users may view all starts. Public and assisted starts may be continued by the team. Legacy/unresolved origins remain visible for review but are not assigned an invented source or enabled for unsupported submission. Customer and unrelated staff access is not widened. |
| Discard | Separate from permanent deletion. Original creator/superadmin authority for eligible assisted starts remains; reassignment or collaboration gives no new discard right. Public starts cannot use assisted discard. Newer main-project superadmin-only public/other-origin discard controls are retained through their own guarded endpoint and readiness check. |
| Permanent deletion | Existing SuperAdminDelete controls are available in normal quote list/board/detail, draft cards and the saved phone editor. The same server eligibility checks, dependency preview, exact confirmation and audit apply. No production deletion is executed by this work. |
| Actual submission | Phone finalization validates saved route, home size, date choices, positive inventory, customer contact, service eligibility and required storage decisions. Only successful submission moves the same quote to Nueva. |
| Guest access after phone submission | An actual successful public guest submission records its real email receipt at that time for later verification/claiming. This does not claim the customer's account for the employee, invent a historical submission, or send messages. |
| Repeated/concurrent submission | Parent-row locking and existing completion recovery preserve one record and one actual submission event. Submitted records reject stale draft saves. |
| Follow-up | Draft work is capture/preparation. Existing formal quote detail/follow-up workflows take over after submission; no sent-offer event is fabricated. |
| Commercial review / final offer | Existing Nueva → En revisión → Enviada al cliente rules remain. Formal submission is not final-offer sending. Immutable sent commitments are not rewritten. |
| Booking / payment / performance | Existing financial and payment evidence remains required for Confirmada; service completion remains required for Cerrada. Iniciada creates neither bookings, payments nor operational services. |
| Personal attribution / sales reporting | Personal submitted totals and current-state breakdown exclude Iniciada. Viewing/resuming/saving does not earn submission or sales credit. Actual phone submission records its real actor while retaining original provenance. |
| Customer views | Shared labels show Iniciada in quote views and recent-quote overview. Unfinished records do not inflate dashboard pending/active/completed counts or move-offer/service buckets. Existing customer ownership and workspace checks remain. |
| Operations export | CSV retains raw workflow status and adds explicit commercial state and Spanish/English labels, so intake is not confused with submitted Nueva. Formula protections remain. |
| Optional storage handoff | Existing submit-first receipt/retry/handoff remains; rental exits do not fabricate submission or alter frozen quote evidence. |
| Outbound and launch safeguards | Existing read-only, fresh-launch, service-area, outbound and commercial-activation controls remain. No new automatic email, CRM replay, payment or deployment is activated. |

## Regression evidence

- Shared lifecycle/workspace tests: Iniciada classification, separation from
  submitted Nueva, deduplication, filtering/counts and zero submitted/sales total.
- Real authenticated route/database tests: customer-owned and guest public
  starts, Sales collaboration, unrelated/client denial, invalid completion
  staying partial, unchanged provenance, same-ID concurrent finalization, one
  submission event, true guest receipt, no customer notification, stale-save
  rejection, unresolved-origin visibility, discard boundaries and storage.
- Browser fixtures: bilingual list/board parity and stage filter at desktop,
  tablet and narrow mobile widths; personal metrics exclude starts; public
  continuation uses the same ID; editor restores persisted public identity and
  route without creating/submitting another quote; lifecycle stage displays.
- Existing suites also cover retained discard, guarded writes, customer
  workspace isolation, staff Sales access and operations export.

These are isolated synthetic fixtures, not a signed-in production browser
session. Exact command outcomes and any limitations are reported at completion.

### Additional broader-check limitations

The wider `server/clientWorkspace.integration.test.ts` run reports
“Independent onboarding grant survives” failing in its multi-Mover-role case,
including after synchronizing with newer main-project changes. Its other seven
cases passed. No unrelated role implementation was changed to force this
broader check to pass.

The earlier legacy-capability permission-array failure in
`server/assistedSalesAccess.integration.test.ts` no longer occurs after the
main-project synchronization: that entire check passed on the merged code.
Both quote list/board and discard browser suites, and the real authenticated
continuation/submission suite, also passed after conflict resolution. The
newer superadmin-only customer-discard functionality is retained, using
Iniciada/quote terminology and its separate protections.

The full `server/quoteWorkspaces.browser.test.ts` run reached a former
“No matching quotes” copy assertion and failed. That assertion is updated for
the new worklist wording. The focused Iniciada/Nueva desktop/mobile bilingual
matrix passed; the entire extended editor/payment journey is not claimed as a
passing rerun.

## Published target and approval boundary

Read-only production evidence identified RK-000037 as an intact public partial
draft with no observed submission, discard or deletion evidence. It must remain
Iniciada until someone genuinely completes and submits it.

No production write, restore, deployment, outbound activation or historical
receipt backfill is part of this change. After a separately approved rollout,
an authorized user must confirm that this exact saved quote appears once in
the worklist and Iniciada column, opens the same ID, and remains unsubmitted
until actual completion. Published rendering has not been verified by local
fixtures or an unauthenticated screenshot.
