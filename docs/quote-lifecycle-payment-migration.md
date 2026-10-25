# Quote payment and compatibility cutover contract

See [Commercial outcomes](commercial-outcome-contract.md) for additive migration
0060, terminal-outcome safeguards, pending cancellation sales-policy decisions
and the separate production/backfill approval checklist.

**Owner-approved policy and design contract only; no activation.** See the approval
ledger in `quote-lifecycle-policy.md`: full payment; min(send+48h, service−24h)
offer expiry; 24h grace after verified full payment then 50% of total, with the
actual non-refundable transaction fee subtracted after the percentage, and zero
at/inside 48h before service overriding grace. Expired unpaid offers close Lost
only after 24h and two evidenced follow-up attempts; admin reactivation requires
a fresh review/offer. Payment exceptions stay in finance review with no automatic
confirmation, refund or loss closure. Every refund initially requires super-admin approval; future
delegated approvers must be explicitly assigned, never inferred from quote rights.
No TOKU integration,
provider setup, migration, real sends, collection, refund or application code is
authorized by this document.

## 1. Provider-neutral payment contract

Payments belong to **quote + immutable offer revision**, not to a pre-created
operational service. Service ID is optional and attached after confirmation.
Retain existing service collection rows as historical evidence, not as new
quote-payment request IDs.

The current selected policy requires full payment of the disclosed final total.
Deposit/balance structures below describe future extensibility only; they are
not enabled policy. Store versioned policies so later policy/approver changes
do not rewrite terms already acknowledged for an existing paid revision.

The owner requires a central **Admin Settings → Commercial policies** editor for
all these rules. Section 11 of `quote-lifecycle-policy.md` defines its groups,
authorization, draft/preview/approval, version history and effectivity contract.
All domain commands/adapters consume the immutable policy pinned to the offer,
not mutable global settings. Implement this workspace alongside downstream
payment/expiry/cancellation and quote workspaces; it is not implemented here.

### Logical records (additive schema design, not executable DDL)

| Record | Required contract |
| --- | --- |
| Offer revision | Quote/review version, immutable snapshot/content hash, price/tax/currency, approved terms/policy version, full/deposit requirement (only when approved), required amount now, remaining balance terms, agreed timing+IANA zone+UTC start, prepared time, send evidence, first successful-send time, expiry and superseded/revoked reason |
| Customer acknowledgment | Verified customer identity or evidenced authorized assisted acknowledgment, quote/revision/content/terms hash, action/channel/time, evidence ref; never inferred from send or redirect |
| Payment request | Unique ID, quote ID, revision ID, purpose (full/deposit/balance), required minor-unit integer amount/currency, expiry, provider and merchant/account scope, provider request ref, idempotency key, state/version, activation/deactivation outcome; no service dependency |
| Receipt | Immutable provider transaction/settlement ID and event ID with account scope, request/revision/quote IDs, actual amount/currency, authoritative effective time, received/verified time, evidence ref and finance verifier; append corrections/reversals, never overwrite paid history |
| Allocation | Receipt-to-request/revision amount, approved policy, actor/evidence; sum allocated never exceeds verified available receipt; real duplicate transfers remain separate money |
| Reconciliation exception | Mismatch/late/unknown/unlinked/overpaid/reversal reason, receipt and revision refs, responsible finance owner, resolution/approval and customer disclosure |
| Refund | Separate intent/super-admin approval/provider result/amount/currency, original receipt allocations, original cancellation request time, verified-full-payment grace anchor, agreed service instant, actual non-refundable fee, policy band/exception, idempotency and evidence; cumulative refunds cannot exceed refundable settled funds |
| Delivery/outbox/audit | Exact payload hash and intended channel/recipient reference, durable intent, provider acceptance receipt/time, retries/reconciliation, no raw secrets/PII in general logs; quote state event and pending side effects recorded atomically |

Proposed request states: `prepared → active → satisfied`, or `expired`,
`superseded`, `cancelled`, `deactivation_pending`, `needs_review`. Payment
evidence can arrive in any state; record real funds even when the request can no
longer be paid. Link-disabled status is distinct from refunded and quote-cancelled.

### Adapter operations and guarantees

- `createRequest`: merchant scope, immutable quote/revision/request identity,
  approved amount/currency/purpose, expiry, safe return destinations and
  idempotency key. Returns provider request ID, protected hosted URL, actual
  provider expiry and capabilities. No provider-supplied amount becomes policy.
- `getRequest` / `getTransaction`: authoritative reconciliation using opaque
  refs; browser redirect is only navigation, never payment verification.
- `verifyEvent`: authenticate provider signature/replay window/account, parse
  event ID, provider transaction/request ID, amount, currency and effective time;
  reject unauthenticated/foreign-account data. Persist verified event before
  processing, dedupe account+provider+event and transaction allocations.
- `deactivateRequest`: idempotent reason+request version; reconcile actual
  provider result and retry safe known failures. Unknown result stays pending
  review, not “disabled”. If provider cannot deactivate/expire reliably, block
  new hosted-link activation until an approved compensating control exists;
  a hidden UI button alone cannot prevent payment via a copied external URL.
- `refund`: future distinct finance-authorized command with approval/policy,
  original transaction, currency/amount and idempotency. No refund command is
  emitted by this task or merely from cancellation/expiry.
- Adapter errors distinguish definitive rejection, safe retriable failure and
  ambiguous provider acceptance. Do not retry an ambiguous charge/send/refund
  blindly; reconcile by original identity.

Enforce one active request per revision/purpose unless split payments are
explicitly approved; replacement requests must deactivate predecessors. Different
real payments are never deduplicated simply because amounts match. All monetary
arithmetic uses currency minor-unit integers and approved rounding; no float sums
or silent FX conversion. Do not silently enable TOKU, Stripe or another provider.

## 2. Confirmation and races

Under one quote-scoped lock/transaction:

1. Authenticate customer/actor or provider event and verify company scope.
2. Load stage/version, exact current payable offer/review/terms, acknowledgment,
   approved policy and request; do not select “latest” in place of the requested ID.
3. Record/dedupe verified event/receipt and reconcile amount/currency/account/
   effective time. A receipt image without finance verification remains pending.
4. If valid timely verified allocations meet the approved required amount and
   no mismatch/late/reversal exception blocks it, change Sent → Confirmed once.
   Acceptance/payment evidence for another revision cannot satisfy this revision.
5. Atomically record confirmation audit and idempotent service-handoff intent,
   without needing mover acceptance. If the service already exists, retain/link
   it and flag inconsistencies; do not create a duplicate.
6. Perform external side effects from durable intents. Handoff failures show
   “confirmed, operations setup pending”; retry the intent without undoing valid
   payment or creating another collection.

At the exact expiry instant a payment is not timely under the approved interval.
Callbacks received after expiry and other late/partial/duplicate/reversed funds
are held for finance review under F3, even if an effective settlement timestamp
appears timely. Preserve that evidence; do not auto-confirm or auto-refund.
Unknown timing, incoming bank evidence or disputed funds
blocks loss and automatic disposition. Expiry and cancellation commands recheck
money/request state under the same lock; obsolete callbacks preserve receipts but
never silently reactivate an old request. Supersede/refund/reopen races use the
same quote lock plus unique event/allocation constraints.

No deposit/balance behavior is approved for current policy. Future deposit
policies would need independent approval and versioning; their balances must
remain separate receivables, not a reason to depend on mover assignment or
relabel a paid quote Lost. Refund/chargeback after confirmation preserves
paid/confirmed history and raises a financial/operational exception.

## 3. Link deactivation and reconciliation

Expiry, cancellation, loss, revision replacement and satisfied requests require
both server-side payment denial and provider link deactivation (where supported).
Track requested/completed/error/unknown results; a customer cannot pay via
API just because a scheduled expiry worker has not yet run.

Reconcile unresolved intents, provider events without local state changes, local
state changes without acknowledged provider deactivation, late funds, duplicate
transfers, partial receipts, disputes and refunds. Every discrepancy has an owner
and evidence; retry timing/escalation thresholds must be configured and approved,
not fabricated here. Reconciliation never automatically refunds, reallocates to
another quote, or closes paid sales as Lost. Provider settlement reports and
bank verification must balance receipts, allocations, refunds and net totals
per currency; status counts alone do not reconcile money.

## 4. Separate future TOKU handoff

TOKU is a future adapter, not the lifecycle authority. Before enabling it, owner
and finance must approve merchant/account, methods, settlement definition,
deposit/balance/refund rules, customer disclosures, event signature/replay
handling, duplicate-event guarantees, cancellation/expiry/deactivation semantics,
webhook downtime/replay reconciliation, refund support and accounting mapping.

Handoff inputs: approved immutable quote/revision/payment request, minor-unit
amount/currency/purpose, exact expiry and policy/acknowledgment refs. Outputs:
opaque provider request/transaction IDs and verified receipts. Never send
internal pricing/margins or unnecessary customer data. No dependency on a service
already existing, no service creation from a checkout redirect and no provider
webhook directly writing sales stages without the domain command.

Test in an isolated provider sandbox with synthetic data and external delivery
disabled until separately authorized. No credentials, live charges or TOKU
configuration are part of this packet.

## 5. Additive migration and rollout

1. **Freeze the contract, not live business:** retain the owner's L1/F1–F6/C1
   selections and disabled exceptions; any policy change needs renewed approval.
   Define a
   reviewed cohort and maintenance/coordination plan for all writer routes,
   jobs, imports and direct admin tooling. Do not pause or change production as
   part of documentation.
2. **Read-only inventory:** run authorized schema preflight and repeatable-read
   report; record report hash/time/scope. Reconcile actual sends, funds and
   existing services; queue every ambiguity. Preserve raw statuses, stage
   history, collection events, assignments/reservations, customer/company links,
   origin, creator/operator/follow-up ownership and all marketing attribution.
3. **Additive storage:** introduce nullable versioned commercial state,
   submission provenance, immutable offers/sends/acknowledgments, quote-scoped
   payment records and mapping/exception ledger. Keep old columns/table semantics
   intact. No destructive rename/drop, in-place status translation, startup
   seed conversion, automatic production schema push or inferred payment.
4. **Dry-run candidates:** one row per quote with raw values/hash, candidate,
   evidence refs, exception codes, proposed compatibility aliases, existing
   service link and proposed side effects (**none during mapping**). Null new
   state remains visible as “requires review”; don't default old quotes to New.
5. **Owner-reviewed cohort diff:** approve each deterministic evidence rule and
   exception resolution. Verify raw old state/version still equals snapshot
   immediately before applying; changed records are re-reviewed. Paid,
   service-active and unknown-finance records require priority human review.
6. **Shadow reads:** compare new views/counts against evidence, not old labels.
   No real sends, payment links, refunds, status changes or service creation
   during shadow verification. Define discrepancy stop criteria and require
   zero unresolved unsafe paid/send mappings in the activation cohort.
7. **Controlled activation:** separately approved migration transaction records
   mapping version/actor/report/old-state hash and writes only additive fields.
   Explicit cohort flag switches reads/writes together. Every legacy endpoint,
   settings editor, job and admin import must reject forbidden sales writes;
   no “new UI only” rollout. New quotes use new contract; old unresolved records
   stay on explicit read-only compatibility paths for unsafe commercial actions.
8. **Operational/payment activation:** no replay of legacy acceptance into new
   service/collection creation. Link existing service once; new confirmation
   emits handoff once. Retain explicit outbound/migration safety gates.
9. **Analytics cutover:** retain historical raw metrics/version and publish
   evidence-based funnel separately. Denominator is submitted non-draft quotes,
   expiration is a Sent attribute, operational completion is service state,
   verified money/refunds by currency are financial measures. Preserve partner
   and UTM attribution; do not backdate inferred transitions.

## 6. Rollback and stop conditions

Stop activation on mismatched hashes/versions, lost raw evidence/attribution,
paid-to-Lost mapping, unverified-to-Confirmed mapping, send ambiguity treated as
success, duplicate services/receipts, unexpected provider effects or any
unauthorized finance action.

Rollback switches the affected cohort's new UI/commands to a documented safe
read-only compatibility mode and disables **new** commercial/outbound intents.
Do not revive the legacy assignment-based confirmation writers as a “fallback”.
Keep receipt ingestion and read-only provider reconciliation running so incoming
funds are not lost; no new charges/refunds. Preserve additive audit/payment data
and mapping provenance; do not restore an old database snapshot over real new
receipts or delete new columns/records.

For quotes never acted on under the new contract, readers may show untouched raw
legacy values with explicit unverified badges. For quotes acted on (send,
receipt, confirmation, cancellation/refund or handoff), no automatic down-map:
hold for reconciliation and human-approved compensating commands. External
sends, settled payments, refunds and executed services are not reversible by
database rollback. Deactivate outstanding new payment links safely and confirm
provider results; unknown outcomes stay in review.

Before resuming, reconcile counts, money per currency, active links, services and
audit against the activation snapshot and subsequent events. Require owner
approval of recovery/cohort diff and rerun race/authorization/expiry contract
checks. No destructive clean-up of historical fields until a separately approved
retention and archival policy exists.
