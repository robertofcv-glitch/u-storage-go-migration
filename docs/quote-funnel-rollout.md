# Quote funnel analytics: semantics, evidence and release gates

The [commercial outcome extension](commercial-outcome-contract.md) adds separately
labeled booking/completed-service results on the same submission cohort and keeps
cash/conversion history intact. Cancellation sales credit is pending approval,
not activated or silently treated as zero.

## Release status

Implemented and validated on disposable synthetic databases only. **Not a
production migration, financial activation, provider certification or rollout
approval.** No real messages, charges, refunds, production queries/writes or
publishing were performed. TOKU remains a separate workstream.

The owner-approved full-payment policy is recorded in
`quote-lifecycle-approved-policy.json` and `quote-lifecycle-policy.md`.
`shared/quoteLifecycle.ts` supplies the gates used by finance commands and
analytics: 100% verified coverage in the offer currency is necessary.
Acceptance, receipt upload, deposits, partial payments, waived/deferred balances,
service creation and partner acceptance are not substitutes. Reviewed final
offers also require the customer's exact-revision acknowledgment, with unresolved
receipts and overpayments held for reconciliation. No financial rule was relaxed
to improve conversion.

## Report contract

Admin Analytics contains the canonical report from
`GET /api/admin/analytics/quote-funnel`. Access requires an active admin role and
`module:analytics`; quote-edit permission alone does not grant financial
reporting access. Read-only repeatable-read transaction, bulk history reads,
no provider calls, no reconciliation, no report persistence or materialized
data edits, `Cache-Control: no-store`. Private addresses, contact details,
evidence references, notes and payment links are not in the report.

The UI supports inclusive UTC `from`/`to` dates, marketing `source`, owner and
one attribution role (`creator`, `current`, `send`, `confirmation`, default
current). Empty owner means all; `unassigned` explicitly selects missing
identity. Date filters select opportunities by their **first durable
submission**, not by send/settlement dates. When submission evidence is absent,
creation selects the cohort only; it does not establish a submission time.
An upper filter date is not historical time travel: current state and money
are observed at report `asOf`.

### Counts and conversion

- One opportunity is one quote ID. Drafts never enter submitted volume.
  Partial saves, resends, repeated verification, revisions, assignments and
  reopens never add opportunities.
- Submitted volume includes non-draft legacy records as a disclosed segment.
  Legacy labels never establish review, successful sending or confirmation.
- Stage **reached** is an evidence-backed unique count; **current** is the
  explicit present commercial state. A confirmation lacking valid evidence
  appears separately in Unknown confirmation rather than as verified reach.
- Conversion is percent (0–100), unique reached / submitted cohort, not
  sequential stage-to-stage conversion. No denominator gives an unknown
  percentage. Historical/unknown counts are visible beside the denominator.
- Sent requires successful revision delivery evidence, including final-offer
  provider acceptance bound to the frozen recipient. Preparing a PDF is not a
  send. Latest revision invalidation never erases an actual earlier send.
- Verified-confirmed reach also requires an immutable confirmation milestone
  and current-revision full-payment evidence. Cancellation retains that
  milestone and conversion; cancellation is not unpaid loss.
- Expiry is a deadline indicator on Sent, not a seventh sales stage or Lost.
  Expiring means due within 24 hours, expired means deadline <= asOf.
  Automatic loss still needs the separate approved timeout and follow-up rules.

### Timing and ownership

- Median first review/send/payment times run from the durable first submission.
  Final-offer send time uses recorded provider acceptance, not a later
  reconciliation/send-marker write; legacy callback timestamps remain segmented.
  Payment time means first verified money, not full-coverage confirmation time.
  First response means first durable human review, send or recorded follow-up;
  assignment and automated acknowledgments do not count. The report cannot
  measure an unrecorded phone call.
- Every metric reports known and unknown samples. Missing submission/milestone
  times, reversed dates and future timestamps do not become zero or “now”.
- Stage duration sums observed intervals on stage-change audit events.
  Each reentry starts a new visit; prior visits stay in completed hours.
  Confirmed, Lost and Cancelled stop duration accumulation. The final matching
  nonterminal interval runs through asOf. Missing/inconsistent intervals are
  excluded, not reconstructed from lastUpdated. Database revision breaks ties
  between stage events sharing a millisecond.
- Creator means original assisted staff creator; public/customer creation
  has no invented employee credit. Current assignee controls live follow-up
  workload for New/Review/Sent. First-send and confirmation owner snapshots
  preserve historical credit after reassignment. No assignment rewrites
  marketing source. Missing employees remain unassigned/unknown.

### Money, by currency

- Offered: latest successfully sent revision total per opportunity, not every
  send/revision summed; cancellation/expiry do not erase it.
- Collected: verified quote receipts across revisions/currencies. Legacy
  verified service collections are a separate compatibility source. Mirrored
  collections for reviewed final offers are excluded to prevent double-counting.
- Refunded: only succeeded refund ledger amounts, never proposed, authorized,
  processing or failed refunds.
- Net retained = collected − succeeded refunds. Actual transaction fees are
  not subtracted again; this is retained customer funds, not profit.
- Pending refunds = approved cancellation obligation − succeeded refunds,
  floored at zero. Failed execution leaves the obligation outstanding.
  Pending approval and finance-review eligibility are disclosed as unresolved,
  not silently added to approved balances or treated as zero obligation.
- Legacy refunded/currently nonverified money indicators without a reconciled
  ledger amount are disclosed and excluded; no amount or currency is fabricated.
  Historical event-only evidence still requires the compatibility report.
- There is no FX conversion or cross-currency grand total. This is cumulative
  money for the submission cohort, not financial-period cash accounting.
  The compatibility API's old `totalRevenue` field is MXN net retained only;
  the old misleading revenue/conversion cards are no longer shown.

## Executable evidence

Run tests only with `scripts/run-isolated-tests.mjs`; it strips inherited
credentials and creates a fresh loopback PostgreSQL database for each file.
Tests requiring business guards explicitly install the three reviewed commercial,
final-offer and finance migrations, not only the ORM schema.

Validated suites:

| Suite | Evidence |
|---|---|
| `server/services/quoteFunnel.test.ts` | Unique cohort, filter attribution, revision/resend deduplication, reentry/live/terminal timing, legacy unknown timestamps, separate currencies, cancelled paid revenue, partial/processing/failed refunds, expiry, acknowledgment/full-payment failures |
| `server/quoteFunnelRouter.test.ts` | Actual admin/module authorization, unauthenticated/customer/partner/sales denial, malformed/repeated filters, safe response, no-store |
| `server/services/quoteFinance.db.test.ts` | Receipt/verification/acknowledgment gate, concurrent idempotency, partial/late/mismatched money, permission and direct-write bypasses, urgent deadlines, expiry restart, unpaid Lost, paid cancellation approval, partial/failed refunds, partner callback invariants; report agrees with actual stored ledger |
| `server/services/quoteLifecycle.db.test.ts` | New → Review → Sent → Confirmed, immutable creator/owner snapshots after reassignment, scope lock, append-only milestones, direct evidence-mutation guards |
| `server/services/finalOffers.db.test.ts` | Actual frozen review/revision, isolated delivery success/uncertainty and retry, exact revision access and stale response restrictions |
| `server/services/serviceOperations.db.test.ts`, `serviceOperations.test.ts`, `dispatchService.integration.test.ts` | Service/partner order and concurrency, waiver/deferred nonconfirmation, reservation/resource permissions, price revision/reopen contracts |
| `server/quoteSubmission.integration.test.ts` | Current merged submit-first, duplicate/partial retry, authenticated/guest ownership and persisted date preferences |
| `server/quoteLifecycleCompatibility.db.test.ts` | Read-only inventory dry run; unknown labels, historical paid/refunded money and paid-loss conflicts; snapshot unchanged before/after; no inferred mapping |
| `server/quoteFunnel.browser.test.ts` | Real report component in English/Spanish, filter requests, correct percent units, all six detail links, refund display, denied/retry, narrow viewport |
| `server/quoteWorkspaces.browser.test.ts` | Real admin/client quote pages through every stage, revisions/expired offers/paid cancellation displays, full details and inventory available, both languages/desktop/mobile, stale/denied mutations |

Browser fixtures intercept API responses and mock provider identity only inside
the test server. They do not install a production auth bypass and do not prove
hosted identity-provider login or real-provider settlement. The preview admin
route correctly renders sign-in without a session; its signed-in live-account
UI was **not** verified.

### Verification record — 2026-10-15

- Ten selected contract/integration files passed (96 tests after the additional
  delayed-send timing regression); the two affected files were rerun after final
  aggregation changes and passed.
- Both isolated browser suites passed. No browser application errors.
- `npm run check` and `npm run build` passed. Build retains the existing large
  bundle and CommonJS `import.meta` warnings; these are not provider failures.
- `npm run check:move-dates` passed all eight English/Spanish cases at
  1280/768/375/320px, including painted day highlights, keyboard, clearing,
  range limits, reentry and preference safeguards. An initial run was interrupted
  by the preview restart, not an assertion failure; the complete uninterrupted
  rerun passed.
- Synthetic reconciliation of one cancelled paid quote: offered/collected
  MXN 10,000; succeeded refunds MXN 2,000; net retained MXN 8,000; remaining
  approved refund obligation MXN 7,700. Provider operations were not executed.
- Preview server started cleanly under its existing migration/outbound safety
  gates. No new schema migration or business backfill is needed for this
  read-only report.

## Reviewed release and reconciliation checklist

The record-level SQL remains `quote-lifecycle-compatibility.sql`; the write,
stop and recovery boundaries remain `quote-lifecycle-payment-migration.md`.
The synthetic dry-run passed without data mutation. Real cohort counts, money,
provider receipts, production timezone interpretation and actual legacy mapping
remain **unmeasured**, not zero or implicitly approved.

Before any separately authorized release:

1. Record owner/finance approval, named cohort, pinned policy/customer disclosures,
   schema/guard preflight and tested recovery procedure. Preserve both Stripe
   and existing manual methods; no provider switch is implied.
2. Run an authorized read-only inventory; retain digest, timestamp and scope.
   Reconcile each quote's raw state, submission, actual send, payment allocation,
   currency, creator/current/send/confirmation ownership, service and refunds.
3. Review every ambiguous mapping individually. No legacy label may create
   send/payment timestamps or financial credit. Incoming/partial/uncertain
   money blocks Lost. Review proposed diff and unchanged source versions.
4. Shadow the report against quote-detail finance views and bank/provider
   evidence. Per currency: verified collections equal verified allocations;
   succeeded refunds equal refunded ledger; net = collected − refunded;
   approved pending = approved obligation − succeeded refunds. Confirm one
   service/receipt allocation per identity, no mirrored service double-counts.
5. Stop on any unverified confirmation, paid-to-Lost mapping, unexplained
   money delta, lost historical attribution, ambiguous send presented as sent,
   duplicate delivery/service/payment or unauthorized financial action.
6. Re-run contract/integration/browser and submission/date checks after merges.
   Separate sandbox credential/method tests and owner-approved financial
   activation from code readiness. Publishing/cutover is not performed here.
7. Obtain explicit release approval before migration or activating any new
   outbound job/cohort. New routes being read-only is not migration approval.

Recovery: disable new commercial/outbound commands and show safe read-only
history; retain additive audit and payment data, collection ingestion and
reconciliation. Do not roll back real receipts/refunds via old database restore,
delete evidence, reactivate superseded links, or restore assignment-based sales
confirmation. Reconcile events since the release snapshot and obtain approval
for compensating commands before resuming. An unsent code-only report can be
reverted independently; no provider effects need undoing for this work.

See `toku-integration-contract.md` for the separate future adapter.
