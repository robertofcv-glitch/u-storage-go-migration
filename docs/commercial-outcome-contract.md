# Commercial outcomes and release gates

The current visible Cerrada grouping and reasoned manual-loss commands are
defined in [the current lifecycle presentation contract](quote-lifecycle-policy.md#current-presentation-and-manual-loss-contract).
That grouping supersedes the older exclusive completed-service use of Cerrada
below without changing the evidence or financial rules.

This is an additive forward-looking contract. It supersedes the former use of
unpaid Cancelada and “won” meaning Confirmada for **sales results** only. It does
not rewrite the submission-cohort conversion or cash history. It does not approve
a refund formula, commission, tax rule, statutory accounting recognition, live
provider action, historical backfill or production activation.

## Readiness integration

The owner chose to retain the shared-service readiness gate, including for
confirmed, fully paid services. The implemented shared-service commands now
require explicit current Operations and Customer Care readiness approvals before
departure, start and physical completion.

The guarded `perform` command records immutable physical performance and closes
the confirmed linked quote in the same transaction and quote/service lock.
The legacy transition endpoint remains restricted to hold/resume, not completion.
Payment, resource assignment and existing commercial completion evidence must not
be used to infer missing readiness approvals. Final administrative Customer Care
closure and timed warnings are not prerequisites for commercial Cerrada.

Successful-completion tests must establish guarded readiness; they must not bypass
the operational gate or fabricate approvals to make the journey pass.

## State and command matrix

| State | Allowed action / next state | Required evidence |
|---|---|---|
| Draft | Submit → Nueva | Existing guarded submission |
| Nueva | Claim → En revisión | Active quote-management authority; owner claim and audit atomically |
| En revisión | Send → Enviada | Existing immutable exact-offer provider acceptance |
| Enviada | Confirm → Confirmada | Verified full exact-currency payment, exact revision customer acknowledgment, valid offer window; reuse one linked service |
| Nueva / En revisión / Enviada | Structured loss → Perdida | No funds/uncertainty or operational service; reason and evidence; withdrawal uses `customer_no_longer_needs` or postponed reason |
| Confirmada | Guarded physical performance → Cerrada | Current Operations and Customer Care readiness, recorded departure/start, locked linked service, active-role execution authority, nonblank performance evidence, immutable physical/commercial completion identity/time/actor and quote audit in one transaction |
| Confirmada | Request, then approve cancellation → Cancelada | Prior confirmation and service; initiator/reason/requester/time/evidence/pinned policy; superadmin approval; resources released and financial obligations retained |
| Enviada / Perdida / legacy unpaid Cancelada | Controlled reopen → En revisión | Existing no-funds/no-service guards, reason, new offer revision; old links never re-enabled |
| Cerrada | No ordinary stage change | Financial refunds/reversals remain financial events, not cancellation or erased performance |
| Cancelada | Cannot complete or resume service | Preserve first confirmation and cancellation evidence |
| Historical / inconsistent | Review | Never infer successful performance from a date, old label, scheduled date, redirect or bare timestamp |

Cancellation and finish share `quote:<id>` serialization with payment recovery.
Finish rereads the current service **after** acquiring the lock; concurrent
duplicate finish calls return the same service and create one completion/feedback.
Pending cancellation blocks finish; an already finished service blocks ordinary
cancellation. No new claims exception or cancellation-with-started-service power
is granted. Operations retain scheduled/team assigned/en route/in progress/etc.

## Financial exceptions

| Evidence | Forward outcome |
|---|---|
| No funds / no uncertainty, customer withdrawal | Structured Perdida |
| Partial / pending / late / wrong-currency / uncertain / reversed funds before confirmation | Finance review; neither fabricated Confirmada nor Lost/Cancelled to close a form |
| Exact full verified acknowledged offer | Booking; not a completed-service sale |
| Verified customer cancellation before service | Existing pinned customer refund policy and superadmin approval, not automatic refund |
| Company or provider cancellation | Outcome may be cancelled after approval; refund entitlement remains individually undetermined. Do not infer entitlement from initiator |
| Additional-charge obligations | Existing independent finance review; no disposal by original-offer formula |
| Refund authorized / processing / failed | Preserve outstanding obligation; failed execution does not extinguish it |
| Partial successful refund | Completed returns counted once; outstanding = approved total minus successful returns, floored at zero |
| Full refund / provider reversal | Preserve collection/performance history; financial review/returns separate from outcome |
| Overpayment | Review; excess never increases completed contract value or earns cancellation credit |

## Sales credit and money: pending owner decision

Completed-service sales: one distinct quote with original confirmation plus an
immutable authorized completion linked to the same finished service. Credit stays
with **owner at original confirmation**, including unknown attribution, never the
current follow-up assignee. Confirmed bookings awaiting execution are separate;
completion does not add another booking to the sales total. Completed contract
value is the frozen offer total, not earned cash or accounting revenue.

Cancellation sales is **not activated**. Positive, disputed or undetermined amounts
are `null` / pending, not guessed positive or zero. Authoritatively fully returned
cancellations earn no sales count. Pending cancellation credit is shown separately
and excluded from credited sales. No commission/payroll/tax computation exists.

For owner confirmation only, a possible retained-money upper bound is:

`verified same-currency eligible settlement - successful refunds - remaining approved refund obligation`

where `remaining approved obligation = max(approved refund total - successful refunds, 0)`.
Do **not** subtract the approved total and successful refunds twice. This upper
bound is **not** an approved sales formula. Unknown entitlement blocks any amount;
transaction fees, taxes, additional charges, overpayments and reversals require
explicit treatment before activation. Pending approval is not zero obligation.

Examples (MXN, illustrative proposals only):

| Verified | Approved refund total | Succeeded returns | Outstanding | Candidate bound, NOT active sales |
|---:|---:|---:|---:|---|
| 10,000 | 4,700 | 0 | 4,700 | 5,300 before unresolved fee/tax treatment; UI pending |
| 10,000 | 4,700 | 2,000 | 2,700 | Still 5,300, not 3,300; UI pending |
| 10,000 | 4,700 | 4,700 | 0 | Still 5,300; UI pending |
| 10,000 | 10,000 | 10,000 | 0 | No sales credit |
| 10,000 | Unknown/disputed | 0 | Unknown | Pending, never assume 10,000 or zero |
| 10,000 | 0 | 0 | 0 | Pending sales-policy approval, not automatically earned |
| 11,000 on 10,000 offer | Unknown excess | 0 | Unknown | Finance review; excess 1,000 not sales |

Failed refund leaves the same obligation. A provider reversal never becomes a
second ordinary refund or a fabricated service cancellation; it marks financial
review pending reconciliation. Every currency is separate with integer minor-unit
arithmetic and no FX conversion.

## Report basis and reconciliation

All results reuse the existing inclusive UTC **submission-date cohort**, observed
through as-of, with the same owner/source filters as the funnel. This is **not**
a completion-date / recognition-period report. Original conversion and collections
remain explicitly labeled. Current outcome sales rows are distinct quotes, not
sum of receipts, sends, visits or personal attribution dimensions.

The personal submissions overview remains submission attribution (immutable creator
or event-time staff submitter), clearly labeled as current stages, not sales
credit. The separate personal sales-results request is server-scoped to the caller's
original confirmation ownership. Team report sales rows use that same basis;
unknown ownership is explicit. Other funnel attribution filters select a cohort,
not a reassignment of historical credit.

Cash: verified collections, successful refunds and remaining approved refund
obligations remain separate. Net cash retained is not earned sales, and excludes
neither unknown liabilities nor unexecuted obligations by implication. Financial
review counts/cancellation policy disclosures accompany the money projection.

## Compatibility and additive handoff

Apply the reviewed service-execution schema/guards
(`0062_service_execution.sql`) before the commercial outcome guards
(`0063_commercial_outcomes.sql`). Filenames enforce that prerequisite order for
the standard migration command too: commercial evidence validates the immutable
physical-performance record and the active Operations execution capability.
The local rehearsal launcher and focused database suites use that order.
No historical physical performance or commercial closure is backfilled.

`0063_commercial_outcomes.sql` follows the commercial foundation, reviewed offers,
finance and current handoff migrations. It adds immutable completion evidence,
cross-table identity/authority guards, terminal-service protection and deferred
atomic handoff validation, and extends the existing stage guard without weakening
payment/provenance rules. No UPDATE backfill or legacy reclassification is run.
The new history table is excluded from clean-launch setup exports.

The read-only report identifies verified command completion, historical finished
services requiring reconciliation, missing/inconsistent completion evidence,
legacy cancellations and broken booking handoffs, with quote/service links.
Historical finished/completed labels **are not** backfilled into Cerrada. Missing
evidence is review-needed. Historical collection and conversion definitions remain
available, not silently relabeled as successful performance.

Release checklist (not executed by this work):

- Owner confirms cancellation-credit amount, fees/taxes, liabilities, reversals,
  treatment of unresolved entitlement and company/provider cases.
- Separately review and authorize financial metric activation; positive
  cancellation credit remains disabled until then.
- Review additive SQL/schema prerequisites and guard installation on the intended
  deployment target, including retained-history references; preserve existing rows.
- Obtain explicit approval for any record-level historical reconciliation/backfill.
- Obtain separate production rollout approval, then verify authorized real sessions
  and permissions without enabling live refunds/messages as a side effect.

### Local verification

Use the isolated runner, not a connected customer database. It creates synthetic
fixtures per file; provider sends, live refunds and production activation are not
part of these checks.

```sh
npm run check
npm run build
node scripts/run-isolated-tests.mjs \
  shared/quoteLifecycle.test.ts shared/quoteSalesWorkspace.test.ts \
  shared/workflowStages.test.ts shared/commercialOutcome.test.ts \
  server/services/quoteLifecycle.db.test.ts \
  server/services/quoteFinance.db.test.ts \
  server/services/serviceOperations.db.test.ts \
  server/services/finalOffers.db.test.ts \
  server/services/quoteFunnel.test.ts \
  server/services/quoteSalesAttribution.test.ts \
  server/quoteFunnelRouter.test.ts \
  server/quoteSalesWorkspace.browser.test.ts \
  server/quoteWorkspaces.browser.test.ts \
  server/quoteFinance.browser.test.ts \
  server/paidHandoff.browser.test.ts \
  server/quoteFunnel.browser.test.ts
```

The rendered browser suites use test-only identity fixtures. They do not prove
real signed-in provider sessions; that remains an explicitly approved rollout
check. An anonymous preview must retain its sign-in boundary.

Servicios has one visible successful terminal destination, **Servicio realizado**.
Legacy `closed` records join performed/historical-finished records there only for
read presentation. Their persisted status, CX evidence and histories remain
unchanged. This grouping cannot satisfy commercial completion evidence or
recognize a historical RK opportunity. The existing guarded `perform` transaction
alone records attributable physical performance and the linked RK completion
atomically and idempotently. No second CX closing stage or command is enabled.
