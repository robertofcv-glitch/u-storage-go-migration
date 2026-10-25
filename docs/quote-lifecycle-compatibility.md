# Read-only quote lifecycle compatibility report

The additive [outcome compatibility handoff](commercial-outcome-contract.md)
describes the new read-only service/quote evidence report. No historical records
are backfilled or destructively relabeled, and finished timestamps alone never
establish Cerrada.

Repository inspection: 2026-10-15. **Source-level findings only; no development
or production customer dataset has been queried, changed or classified.** Record
counts, confirmed send coverage and verified-money coverage are therefore **not
measured**, not zero. Approval of a migration requires an actual authorized
read-only inventory and reviewed record-level diff, not this source report alone.

This report and the companion SQL are non-mutating analysis deliverables, not a
migration, startup hook or approval to run against production. No application
implementation is included.

## 1. Writer and consumer inventory

References are source symbols/routes rather than brittle line numbers.

| Surface | Current path / behavior found | Replacement contract and risk |
| --- | --- | --- |
| Shared definitions | `shared/workflowStages.ts`: nine quote keys; `normalizeQuoteStage` maps unknown to draft; `bidding_open`/`bidding`/`solicited` to Sent; `completed` to won | Six sales stages plus separate drafts; unknown → review exception. Never reuse normalizer for evidence-based backfill |
| Persisted definitions | `shared/schema.ts`: `QUOTE_WORKFLOW_STATUS`, `DISPATCH_STATUS`, `quotes.status`, `workflowStatus`, `workflowMode`, `workflowVersion`, `biddingStatus`, price/selection fields | Preserve raw independent fields and mode; add versioned commercial state rather than overwriting historical meaning |
| Public intake / wizard | `server/routes.ts`: `/api/quotes/partial`, `/api/quotes`, `/api/quotes/:id/link-user`; writes intake and submission `solicited`; `isPartial` and session idempotency coexist | Explicit draft/submission event; only completed submission enters New; public/authenticated/embedded/partner-branded entry share contract |
| Authenticated intake | `POST /api/client/quotes` writes intake after create; comment explicitly says creation is not final submit | Do not infer submitted from intake or mere existence |
| Assisted intake | Assisted draft create/update/resume/finalize aliases in `server/routes.ts`; finalize records `assisted_draft_finalized` and `quote_submitted`, writes intake | Preserve operator/customer/creator/follow-up attribution and explicit finalize evidence; no auth/ownership changes in this task |
| General storage writes | `server/storage.ts`: `createQuote`, `updateQuote`, `updateQuoteWorkflow`; latter mirrors bidding status and history | Route all stage-writing callers through one authorized/versioned command; generic partial writes cannot change business state |
| Legacy admin workflow | `PATCH /api/admin/quotes/:id/workflow`, open-/close-bidding, invitation and partner selection flows in `server/routes.ts` write bidding_open/selection; `storage.acceptBid` and `adminFinalApproval` write confirmed | Operational selection/bidding only; cannot prove customer offer sent or funds paid; prevent legacy bypass |
| Canonical stage commands | `server/serviceOperationsRouter.ts` quote transition and inventory-reopen routes, plus `/api/admin/quotes/:quoteId/workflow-status` alias in `server/routes.ts` → `transitionQuoteStage`, `reopenQuoteForInventoryRevision` | Existing generic terminal reason is free text, lacks approved structured codes and paid guard for all paths; replacement matrix required |
| Review and offer creation | `recordOfferRevision`, `recalculateReviewedQuoteEstimate`, quote review/inventory/service/add-on writes in `server/routes.ts` | Existing review version is useful concurrency evidence, not complete checklist. Snapshot all review categories; edits invalidate dependent evidence |
| PDF send | `POST /api/quotes/:id/pdf/send` → `assertQuoteOfferDeliverable`, `saveQuotePdf`, `sendQuotePdfEmail`; only truthy success invokes `markQuoteOfferDelivered` for admin | Exact customer recipient, revision and PDF/content hash must be pinned across provider call. Reconcile send succeeded/stage write failed; do not resend blindly |
| Send internals | `server/emailService.ts`, `server/services/durableDelivery.ts`, `shared/releaseOperations.ts`, inbox message schema | Durable provider acceptance is stronger than attempted/queued timestamps. Unknown/in-flight/review outcomes cannot be counted as sent; arbitrary custom idempotency keys and logs may not be joinable to a revision |
| Customer reads/decisions | `server/dispatchRouter.ts`: client detail, `toCustomerOfferRevision`, price-response → `recordCustomerDecision`/`rejectDispatchOffer` | Current latest revision visibility depends on normalized stage; acceptance uses extra pending stage and creates service immediately. Replacement keeps Sent until required verified payment and checks ownership/exact revision/validity |
| Payment updates | `serviceOperationsRouter` bank-transfer/hosted-link/verify/reject/waive/defer/refund/cancel/outcome routes → `updateCollection`, `confirmCollectionTx` | Currently service-scoped and one mutable collection; finance power shares quote-admin guard. Status updates do not constitute a complete receipt/refund ledger |
| Collection expiry | `expireCollections`, `startCollectionExpiryWorker`, manual `/admin/services/expire` | Current expiry releases reservations and may reset quote to pending; worker gated by migration mode/`COLLECTION_EXPIRY_APPROVED`, manual route distinct. Replacement expiry is quote-offer scoped, Sent remains Sent. Do not enable either path from this document |
| Service handoff | `ensureAcceptedServiceTx` called by customer acceptance; `handoffAcceptedQuote` requires won; `operationalServices` unique quote link | Current acceptance can create a service before payment. New payment request must exist before service; handoff only after payment-backed confirmation, idempotently |
| Assignment | `server/services/dispatchService.ts`: propose/release/respond write pending or won; acceptance plus collection verified/waived/deferred closes won | Partner responses must cease writing sales stage; reserve/assign/schedule independently; waiver/defer ≠ verified money |
| Operational execution | `transitionService` and checklist/timeline routes in `serviceOperationsRouter` | Keep service lifecycle independent, no sales “completed” stage; preserve service and assignment/reservation links |
| Configurable status API/UI | `/api/quote-workflow-statuses`, admin CRUD/reorder; `storage` status CRUD; `AdminWorkflowStatuses.tsx`, `useWorkflowStatuses.ts` | Editable keys/default/final flags conflict with invariant contract. Presentation customization only; existing custom keys go to reviewed mapping |
| Admin views | `AdminQuotes.tsx`, `AdminQuoteDetails.tsx`, `AdminOverview.tsx`, `AdminUserDetails.tsx`, `AdminActivity.tsx`, `QuotesManagement.tsx`, `AdminCommercialLifecycle.tsx`, `AdminDispatchConsole.tsx` | Mixed legacy labels/filters and nine-stage controls; replace actions, counts and workspace focus together; hide manual paid/sent shortcuts |
| Client/partner projections | `ClientDashboard.tsx`, client `ClientQuotes`, `ClientQuoteDetails`, `ClientMoves`, `ClientOverview`; `server/routes.ts` client/partner quote DTOs; `dispatchDtos.ts` | Some views derive confirmed/completed or hide prices using old labels. Scoped partner operational DTO must not expose private commercial/finance information |
| Analytics/export | `server/routes.ts` analytics counts by raw status, conversion based on confirmed/scheduled/in_progress/completed, revenue from finalPrice; `quoteOperationsExport.ts` exports raw workflow status | Submitted non-drafts are funnel denominator; confirmation uses payment evidence, service completion separate; revenue from reconciled ledger by currency, not quoted finalPrice. Keep raw export plus new versioned fields, never relabel historical metrics silently |
| Administrative database/import maintenance | Generic database tooling in `server/routes.ts`, `shared/tableMetadata.ts`, migrations/scripts/seed definitions | Treat direct table writes/imports as privileged maintenance, not a permitted commercial command; no startup backfill or seed rewrites; inventory actual scripts before cutover |

This inventory identifies inspected first-party runtime paths. New concurrent
changes and external/manual data writers require a fresh search before rollout;
it is not proof that a deployed dataset matches this schema.

## 2. Evidence hierarchy and known limitations

### Submission

Use a successful explicit submission/finalization event tied to the request.
`isPartial=true` indicates a wizard draft but conflicts with later evidence must
be reviewed. `isPartial=false` alone is not definitive for old authenticated
creates that wrote intake before explicit submission.

### Actual offer send

- `quote_offer_revisions.sent_at` defaults at **preparation**, because
  `recordOfferRevision` inserts the revision and then leaves Under review.
  `price_proposed_at`, generated PDF and `quote_documents` are not send receipts.
- `quote_customer_decisions` `offer_sent`/`offer_resent` and activity
  `quote.offer_sent`/`quote.offer_resent` are callback markers with revision IDs.
  `markQuoteOfferDelivered` currently chooses the latest revision when the
  callback runs, rather than pinning the pre-send revision. Concurrent edits
  can make the marker ambiguous.
- Cross-check these markers with the durable successful provider operation,
  actual intended customer recipient and exact payload/PDF/offer revision.
  An accepted transport operation proves provider acceptance, not customer
  opening or reading; keep later delivered/bounced receipts distinct.
- Legacy `delivery_operations` has key/hash/provider ID/state but no mandatory
  quote/revision foreign keys and no authoritative first-send timestamp column.
  `updated_at` may change on reconciliation; do not automatically use it as S.
  Custom send keys and generic email records cannot be safely joined by timing
  alone. Unprovable revision/recipient/time goes to exception queue.
- Partner invitation email, request-received notification, customer self-email
  of a PDF, offer preparation, acceptance or legacy label cannot replace an
  authorized final customer-offer send receipt.

### Payment

- `service_collections` links through `operational_services.quote_id` and stores
  one mutable amount/status/provider/reference/evidence/verified time per service.
  `service_collection_events` retains state changes, not individual immutable
  settled amounts or complete provider receipts.
- `verified` with verified time and external/evidence references is **candidate
  payment evidence**, not automatic proof of required paid amount, correct
  revision, settlement time, uniqueness or reconciliation.
- `waived`, `deferred`, zero amount, accepted bid, finalPrice, customer acceptance,
  `clientConfirmedAt`, mover acceptance and service creation are **not cash**.
- Preserve current and historical collection events, including refunded,
  reversed and previously verified. Do not interpret current unpaid/refunded
  status as “never paid”; any funds/history bar automatic Lost mapping.

### Service/assignment

Join all services by quote ID and assignments by quote/service references. Report
service ID/stage, assignment status, scheduled window and reservation status.
A service may predate payment under current code. Existing service/assignment/
fleet/crew links must never be deleted or used as implied payment/send evidence.

## 3. Legacy mapping candidates — evidence overrides labels

These are **candidates for review**, not instructions to rewrite fields.
The accompanying SQL deliberately returns `review_required`, never “approved”.

| Raw status family | Candidate only when supported | Mandatory exception conditions |
| --- | --- | --- |
| Partial wizard record, any label | Draft outside funnel | Any submission, sent/payment/service evidence conflicting with draft |
| `intake`, `pending`, `draft`, `solicited` | New if explicit submission proven, else draft/unknown for review | Missing submission; `solicited` normalizes to Sent today but often means submitted |
| `triage`, `reviewing`, `under_review` | Under review with submission/reviewer evidence | Missing review provenance; paid/service contradiction |
| `bidding_open`, `bidding`, `bidding_closed`, `selection` | New/Review according to actual submission/review; Sent only with customer send proof | Partner bidding/selection is not customer send proof; `selection` currently falls through unknown normalization |
| `sent`, `price_awaiting_client`, `awaiting_decision` | Sent with exact successful offer-send proof | No revision/provider/recipient receipt; prepared-only offer; mismatch/latest race |
| `accepted_pending_booking_payment`, `dispatch_planning`, `assignment_pending_partner` | Sent if successfully sent and payment requirement not yet fulfilled | Missing send, partial/unknown funds, service already created before payment |
| `confirmed`, `scheduled`, `in_progress`, `completed`, `closed_won` | Confirmed only with verified required payment, approved terms/acknowledgment and revision match | Assignment/completion/waiver/defer alone; policy unknown; preserve operational progress |
| `expired` | Sent + expired indicator only if send/deadline and no required verified payment proven | No real send/deadline; paid/partial/unknown money; cannot fabricate Lost |
| `lost`, `closed_lost` | Lost with no paid history/pending funds and approved closure evidence/reason | Any payment history/uncertain receipt, missing reason or mere expiry |
| `cancelled` | Cancelled after valid reason/authority and appropriate eligibility review | Paid refund/operational resolution unknown; don't assume refund |
| Null/unknown/custom-configured | None | Always explicit mapping review; no default New/Confirmed |

## 4. Read-only inventory and exception queue specification

Companion: [SQL evidence inventory](quote-lifecycle-compatibility.sql). It uses
only a read-only transaction and SELECTs; no application import, startup,
provider contact, write, or migration execution. It is a review input, not a
classifier authorizing cutover. Execute only in an explicitly authorized
environment after schema preflight; absent legacy tables stop the report and
require a reviewed schema-specific SELECT, never auto-create/migrate tables.

Required actual inventory before rollout:

1. Record environment, extraction timestamp, schema/version, immutable query
   hash, scope and snapshot consistency; use read-only repeatable-read transaction.
2. Return one row per quote, retaining raw status/mode/version, partial flag,
   provenance/owner/attribution references and linked evidence IDs. No contacts,
   addresses, message bodies, attachment data, credentials or payment-link
   secrets in shared reports.
3. Include **all** revision IDs and preparation timestamps, callback markers,
   collection status/event evidence and service/assignment links, not just latest.
   Separately reconcile actual provider sends/settlements without guessing joins.
4. Summarize counts by raw family, candidate, evidence quality, exception code,
   historical paid indicators and existing service links. Unknowns are a visible
   cohort, not excluded from totals. Do not fabricate any of these counts here.
5. Store proposed stage versus approved stage separately. Exception queue fields:
   quote ID, raw fields, candidate, codes, evidence refs/quality, assigned reviewer,
   opened/resolved time, decision, reason, approver and policy/report hash.
6. Suggested exception codes: `submission_unproven`, `draft_conflict`,
   `unknown_status`, `custom_status`, `send_unproven`, `send_revision_mismatch`,
   `send_time_unproven`, `payment_unproven`, `payment_revision_unlinked`,
   `historically_paid`, `waived_or_deferred`, `service_before_confirmation`,
   `paid_loss_conflict`, `reason_unstructured`, `deadline_unproven`,
   `timezone_unproven`, `policy_unapproved`, `reconciliation_pending`.
7. No unresolved record auto-migrates. Reviewer approval must cite evidence,
   never just repeat the legacy label. Customer money and running services get
   priority; preserve current operational access while blocking unsafe new
   commercial actions.

The source report is complete as an engineering inventory. Owner policy choices
are approved in the companion policy ledger. Record-level evidence coverage,
actual legacy mapping approval and financial activation/migration cohort approval
remain explicit gates; this report claims none of them. The inventory's per-record
`policy_unapproved` flag refers to missing approval/evidence binding for that
historic quote, not denial of the newly approved general policy.

## 5. Verification of the analysis deliverables

On 2026-10-15:

- `node scripts/run-isolated-tests.mjs server/quoteLifecycleCompatibility.db.test.ts`
  passed in a freshly generated synthetic PostgreSQL database, with workspace
  credentials stripped and outbound calls blocked by the existing test harness.
- The query ran inside a read-only transaction, returned one row per synthetic
  quote despite multiple send/collection events, left source records unchanged,
  withheld approved stage/send/payment claims, flagged previously verified money
  on a currently pending collection attached to Lost, and excluded private
  contacts, notes, addresses and evidence-reference contents.
- `npm run check` passed. `git diff --check` passed.

These checks validate SQL compatibility with the repository schema and safe
synthetic behavior, not historical provider delivery, actual settlement, policy
approval, signed-in UI, live data coverage or production readiness. No runtime
application code or UI was changed; no workflow restart was needed.

### Final approved-policy verification

The owner's finalized choices, including the later request for a central
Admin Settings policy editor, are recorded in
`quote-lifecycle-approved-policy.json`. Final SHA-256:
`3fce880721ac6722d3f805b970ca4fb9a1b63e85810684aa0a75d4ec585bad02`.
This is an approval-selection fixture, **not application
configuration**, and is not imported by application runtime code.

The final policy check exercised five refund examples (including exact 24h/48h
boundaries and service-cutoff precedence), five offer deadline examples (including
cross-zone/DST elapsed time), four automatic-loss eligibility combinations, and
super-admin-only refund/no-activation assertions. Relative document links were
checked. Earlier SQL and TypeScript checks remain applicable: only documentation
and the non-runtime approval fixture changed after those passed.

A read-only screenshot of `/` rendered the existing public landing page.
There were no application errors; expected development-key/WebGPU warnings
remained. No signed-in policy editor exists or was verified, and no financial
behavior was enabled.
