# Quote lifecycle and commercial policy contract

## Sent payment monitoring and manual-first confirmation

Enviada is scoped to the current accepted offer: same quote number, explicit
offer revision, frozen PDF/message/recipient, validity and dashboard destination.
Historical accepted PDFs remain downloadable as evidence, including after
supersession; they never regain checkout authority. Current managed payment
artifacts retain their existing payment-readiness restrictions.

Receipt capture, verification and booking confirmation are separate commands.
`confirm_booking` requires the exact current offer ID, full verified coverage,
acknowledgment and the existing revision/window/exception conditions. Verification
alone does not leave Enviada. There is no fleet or date/time gate. Missing
schedule remains an indicator on Cerrada – Programada.
Provider evidence and recovery use the same idempotent confirmation contract;
recovery cannot promote manual or unproven historical collection statuses.
No payment provider or automatic confirmation rollout is enabled by this change.

Reminder previews do not send or renew an offer. Deliberate email dispatch
rechecks the current valid offer/payment request under the quote lock. Existing
duplicate, expiry, contact and ambiguous-delivery policies remain authoritative.
The manual WhatsApp copy/open action is not evidence of automated delivery.

An unpaid, unobligated quote may return to review with a required explanation.
The existing guarded retirement of payment requests and sourcing runs atomically
with reopening. Accepted partner obligations, uncertain delivery/deactivation or
incoming funds require reconciliation instead. Editing and recalculation remain
in En revisión. Replacement offers use the same quote number and a new revision;
old sends, estimates and payment attribution remain intact.

## Paid amendment authority and difference settlement

Paid changes are linked, versioned proposals, not unpaid reopenings. The original
confirmed quote, offer, receipt attribution and service ID remain unchanged.
One open amendment is permitted at a time. Draft revisions retain audited terms;
preparation freezes exact Spanish HTML/PDF and recipient. Recalculation evidence,
an exact subtotal/tax/fee breakdown and an operations review reference are
required. These are references to deliberate manual review, not an automatic
pricing or resource/schedule application.

Connected email sends the exact prepared proposal using a durable, version-bound
claim. Unknown transport outcomes require accepted-message reconciliation, not
resending or a manual override. External communication may be recorded only
with explicit evidence; opening a preview or composer never records delivery.
Customers see only sent amendments and their exact documents, not internal
review/bank references. Pending adjustments and reconciliation remain visible.

All amounts use exact minor-unit arithmetic in the original currency:
previous agreed total = original total + settled signed differences.
Verified original and linked supplemental funds minus executed adjustment
refunds must reconcile to that agreement before another proposal can be prepared.
10,000 → 12,000 collects 2,000; 10,000 → 8,000 proposes a 2,000 return.
Pending/failed/duplicate/reversed or unowned funds cannot invent coverage.

An increase atomically creates and binds one existing additional-charge request.
The deliverable uses explicit manual external instructions, receipt evidence and
authorized verification; it does not fabricate a hosted provider URL. Declining
an unpaid amendment retires its payment instructions without rewriting charge
terms. Late money remains an attributed receipt requiring finance reconciliation.

A decrease uses a separate non-cancellation refund record. Super-admin approval
is required before execution, current actual funds are rechecked, and processing,
succeeded and failed statuses require execution reference/evidence. A proposal or
approval is not an executed refund. A failed refund requires a new reviewed
proposal/approval before retry; active/succeeded reservations prevent duplicate
returns. Reversals or uncertain funds stop settlement. A failed/declined
amendment never cancels the original booking.

Settled financial amendments route subsequent cancellation entitlement to the
existing individual-finance-review branch, not an invented revised cancellation
formula. Supplemental funds retain their separate review rule. No new penalty,
fee, commission or revenue formula is approved. Full refund plus replacement
charge, automatic operations changes and live provider execution remain outside
this contract.

The additive `0080_quote_price_adjustments.sql` migration creates amendment and
refund evidence/guards; it does not backfill historical finance. The managed
development schema must be prepared through the established schema process
before release. This work performs no production migration or publication.

## Current presentation and manual loss contract

The current commercial tracker is **Nueva → En revisión → Enviada al cliente →
Cerrada**, with drafts/**Iniciada** separate. Cerrada groups the unchanged stored
states `confirmed` (**Cerrada – Programada**), `completed` (**Cerrada – Realizada**),
`lost` (**Cerrada – Perdida**) and `cancelled` (**Cerrada – Cancelada**).
`commercialGroup` is presentation only. Existing API values, stage links and
`closed_won` / `closed_lost` compatibility aliases retain their meanings. The
`closed` group filter now includes all four, each quote once; `booked` and `won`
remain compatible substate aliases.

Programada means payment-confirmed, even with **Fecha/hora pendiente**. It does
not reserve resources or require a fleet assignment. Realizada continues to
require immutable successful linked-service performance. Pending cancellation
requests retain the authoritative state until approval; Cancelada preserves
initiator provenance, financial obligations and refund status, and never proves
that a refund succeeded. No sales, cancellation-credit or accounting formula changes.

Authorized quote-management staff may deliberately close an open submitted Nueva,
En revisión or Enviada opportunity without completing the normal review checklist.
The shared dialog requires a preset category and case-specific explanation,
including Otro motivo. Stable ES/EN categories live in `shared/quoteFinance.ts`;
`customer_unreachable` imposes no invented contact attempts or numeric threshold.
The existing automatic expired-offer reason, grace period and follow-up evidence
thresholds remain distinct and unchanged.

The existing commercial command serializes authorization, expected-version and
idempotency checks with finance/payment writers. Closure then uses the guarded
finance loss workflow: authoritative funds/outcome/service evidence is checked,
old payable offers are superseded only after external link retirement is proven,
and unresolved provider operations stay recoverable blockers rather than being
hidden. Unaccepted sourcing is retired using one-way cancellation/withdrawal;
accepted terms or live dispatch work require Operations reconciliation. Historical
Nueva placement is never proof of no obligations. Nothing is deleted or sent.

Immutable activity records retain previous state, reason code, explanation,
actor, timestamp and offer revision. Historical losses without a known structured
category remain uncategorized. Controlled unpaid loss reactivation requires a
reason, retires prior offers and advances the offer revision into En revisión.
Cancelled paid services cannot be reopened through this command.

Reporting exposes unique current closed substates and loss-category breakdowns,
including duplicate/invalid and uncategorized separately. Existing submission
cohorts, historical attribution, currency-separated monetary values and financial
recognition formulas remain unchanged. Programada and Realizada are disjoint
current substates, never two sales for one quote.

`migrations/0079_manual_quote_loss.sql` is a source-only reviewed guard migration;
it is not installed at startup. Manual closure fails explicitly if the guard is
missing or stale. This work does not approve production schema/data changes,
historical category backfills, live messages or publication.

The older policy text below is historical where it conflicts with this section.

Forward outcome contract: [Commercial outcomes](commercial-outcome-contract.md)
adds Cerrada, restricts new cancellation to confirmed services, and separates
bookings from completed-service sales. Older unpaid-cancellation/won-stage wording
below is historical, not authority to override that contract or activate credit.

Status: **owner-approved lifecycle and commercial policy — not an activation instruction**.
Prepared from repository evidence on 2026-10-15. This packet changes no application
behavior, records, provider configuration, sends, charges, or refunds.

Related contracts:
- [Read-only compatibility report](quote-lifecycle-compatibility.md)
- [Payment, migration and rollback contract](quote-lifecycle-payment-migration.md)
- [Partner sourcing workflow and outcome compatibility](partner-sourcing-workflows.md)
  — the later outcome extension adds Cerrada and restricts new Cancelada to
  post-confirmation services. This document retains the approved financial rules;
  its older outcome mapping must not override that forward contract. No historical
  reclassification or financial-policy change is approved by the sourcing packet.

## 1. Authority and approval boundary

The requested sales sequence is **Nueva → En revisión → Enviada al cliente →
Confirmada**, with **Cancelada** and **Perdida** outcomes. Wizard drafts are outside
this six-stage funnel. Scheduling, bidding, mover acceptance and execution are
operational state, not sales stages.

The sequence is the owner's stated requirement. The owner approved the lifecycle,
review checklist, permissions, reason lists and customer acknowledgment in the
approval forms, including the follow-up resolving refunds and automatic closure.
Only decisions explicitly recorded below are approved; provider-specific setup,
exceptional actions and production activation remain separately gated. Existing
verified/waived/deferred collection behavior is evidence of implementation, not
approval of a deposit, credit, cancellation fee, or refund policy.

No financial behavior may be enabled until an approval record identifies the
owner, decision time, exact document revision/content hash, selected rules,
effective date, affected cohort, exceptions and customer terms version. No
non-response, task acceptance, label change, or engineering merge equals commercial
approval. A subsequent material change requires renewed approval.

### Approval ledger

| ID | Decision to approve | Current status / safe boundary |
| --- | --- | --- |
| L1 | Matrix, permissions, review gates, views and reason codes below | Owner approved lifecycle, review checklist, permissions and reason lists |
| F1 | Full payment or booking deposit; exact required amount/calculation, rounding, tax/currency basis, remaining balance deadline and methods | Owner selected **full payment**; verified required amount is the full disclosed final total. No deposit or ordinary remaining balance. Method/tax/rounding configuration must be explicit before activation |
| F2 | Offer deadline, urgent override authority and no-fixed-time rule | Owner changed formula to **min(successful first send +48 hours, agreed service start −24 hours)**. Original −12h proposal is superseded. No window-only fallback approved; urgent overrides retain explicit authorization/disclosure gate |
| F3 | Partial, late, duplicate/overpaid, reversal and reconciliation treatment | **Owner approved finance review:** record funds; no automatic confirmation, refund or loss closure while unresolved. No automatic top-up acceptance, late acceptance, excess disposition, reversal recovery or FX allocation is authorized |
| F4 | Cancellation eligibility by service timing/progress and initiator; refund time thresholds, amounts/formula, fees and exceptions | **Owner approved tiered schedule:** first 24h after verified full payment: full minus transaction fee; then 50% of total minus fee; at/within 48h before service: zero, overriding grace. **Every refund initially requires super-admin approval**, regardless of amount; future approvers must be explicitly assigned |
| F5 | Required customer disclosures and revision-scoped acknowledgment | Owner approved acknowledgment of exact offer/approved terms, including the finalized F1–F4 schedule; do not infer consent |
| F6 | Waiver/defer/zero-price exceptions and who may authorize them | Disabled in replacement contract unless expressly approved |
| C1 | Structured reasons and loss closure after expiry, including waiting period/contact attempts and authority | **Owner approved:** unpaid expired Sent → Lost only after **24 elapsed hours and two recorded follow-up contact attempts**, with no funds or unresolved payment evidence. Authorized quote admins can reactivate into Review with a fresh offer |
| M1 | Read-only mapping results, exceptions, cohort cutover and rollback plan | Future approval of actual dry-run diff required |

### Approval record and superseded answers

The owner explicitly selected “Full payment” and approved customer acknowledgment.
Their deadline comment was: “offer is good for 48 hours or until 24 hours before
service… whichever is less time” (spelling normalized, meaning unchanged).

The first response contained inconsistent refund instructions:

- In payment terms: cancellation until 48 hours before service with full refund
  minus transaction fee.
- In cancellation terms: 24 hours to cancel with full refund minus transaction
  fee; thereafter 50% until 48 hours before service; at 48 hours before service,
  zero refund.

The owner resolved the conflict in a second explicit form response by selecting
“24-hour grace, then 50%, then zero”. The selected option explicitly starts grace
at verified full payment and makes the 48h pre-service cutoff override grace.
They selected “half the total minus fee” (10,000 paid, 300 fee → 4,700), a closure
delay of 24 hours, two required contact attempts, and “Hold for finance review”
for payment exceptions. These choices supersede “full refund until 48h” as an
unconditional rule. The first response's super-admin-only refund authorization
and later assignable approvers remain in force.

Approval source: two owner-submitted interactive forms in this project, first
approving the lifecycle/full payment/disclosure and modifying offer validity,
second resolving refund/closure/exception rules. Approval consolidation recorded
at **2026-10-15T03:08:43Z**; this is the documentation recording time, not an
invented provider event or exact response timestamp. The machine-readable
selection record is [quote-lifecycle-approved-policy.json](quote-lifecycle-approved-policy.json).
Its content digest is recorded in the compatibility report's verification section.
Policy effective cohort/date, customer terms version and provider configuration
must be approved and recorded at downstream activation; they are not authorized
by policy approval or this document merge.

Policy configuration should allow later policy versions, without retroactively
changing terms acknowledged for an existing paid quote.

## 2. Separate dimensions and invariants

Contract stage keys for downstream implementation: `new`, `under_review`, `sent`, `confirmed`,
`cancelled`, `lost`. Do not rename production keys in place.

- Draft/submission: `draft` versus a server-recorded submission event/time;
  `isPartial` is legacy evidence, not sufficient proof for ambiguous imports.
- Offer revision: prepared, send pending, successfully sent, expired,
  superseded or revoked. Expiry is **not** a seventh sales stage.
- Customer decision: unanswered, accepted, changes requested or declined,
  scoped to one exact offer revision; acceptance alone does not confirm.
- Payment: request and immutable receipts, verified funds, remaining amount,
  reconciliation/refund/dispute status. Uploading a receipt is not verification.
- Service: confirmed/scheduled/team assigned/en route/in progress/finished/
  on hold/cancelled, independent of sales. Commercial confirmation does not
  promise that a mover has already accepted or a fleet is assigned.
- Ownership: customer identity, assisted operator, creator, follow-up owner,
  company scope and marketing attribution remain separate and preserved.

Every move uses a single server-owned command boundary with current stage,
review version and offer revision preconditions, idempotency, quote-scoped lock,
transactional audit and durable side-effect intents. Unknown stage keys fail
closed into compatibility review, never default to New or Confirmed.

**Paid quotes cannot become Lost**, including partially paid or subsequently
refunded quotes. Use cancellation and financial resolution with preserved
receipt history. A payment reversal creates an exception, not a sales loss.

## 3. Roles and authorization

These are approved capability boundaries, not new roles granted by this document:

- **Quote operator:** active platform quote module + quote management grant,
  scoped to permitted company/records; may own/review and prepare/send.
- **Sales supervisor:** separately authorized to close/reopen unpaid quotes,
  approve urgent deadlines and resolve review exceptions.
- **Finance verifier:** separately authorized to verify receipts/reconcile
  funds. Quote edit permission is not a finance/refund grant.
- **Refund approver:** initially an active super admin for **every amount**;
  quote management, finance verification and service permissions do not imply
  refund authority. Design for explicitly assignable future approvers with
  audited grants and scope, but enable no delegates or threshold bypass now.
  Exceptional refunds outside the schedule need explicit owner-approved
  exception terms/evidence; approval to process a normal refund is not a blanket
  power to alter policy.
- **Customer:** verified access to own quote; can acknowledge an exact
  revision, accept/request changes/decline, submit payment evidence and request
  cancellation. These actions do not grant stage-edit privileges.
- **Partner/company dispatcher:** only scoped operational assignment/resources;
  no commercial stage, customer pricing, payment verification or refund powers.
- **System:** only evidence-backed automated business events under an approved
  policy version; cannot invent approvals or bypass missing grants.

Missing/inactive/custom permissions are denied or queued for review, not treated
as legacy unrestricted access. Platform settings may customize presentation,
not stage keys, transition guards, finality, finance rights or evidence rules.
Generic workflow edits, database-admin edits, legacy routes, provider callbacks
and bulk jobs must not bypass this boundary.

## 4. Entry/exit and transition matrix

All rows require authorized record access and append-only audit with actor,
company, source command, UTC time, raw previous state, reason/evidence refs,
expected versions, correlation/idempotency key and policy version. Evidence
attachments remain access-controlled; audit/logs must not include their contents.

| Stage / Spanish label for both admin and customer (English) | Entry evidence | Allowed manual moves / authority | Business-action moves and side effects |
| --- | --- | --- | --- |
| `new` / Nueva (New) | Explicit submitted request, durable ID, contact channel and submission provenance; incomplete review fields are allowed | Operator → En revisión; supervisor → Cancelada or Perdida with valid reason and no funds | Submit from draft exactly once; assign follow-up owner or visible unassigned queue. No offer/payable link/service is created |
| `under_review` / En revisión (Under review) | Reviewer/owner and review version; outstanding items visible | Supervisor → Cancelada or Perdida if no funds; no move back to draft/New just to hide history | Only completed review + immutable offer + successful customer send → Enviada. Preparing PDF/offer or notifying a partner does not move stage |
| `sent` / Enviada al cliente (Sent to customer) | Exact approved review snapshot, offer revision, successful send receipt/channel/time and disclosed terms/deadline | Operator → En revisión for evidenced change request/revision **only if no funds**; supervisor → Perdida if unpaid with approved closure reason/evidence; cancellation through eligibility command | Acceptance and partial/awaiting-validation payment stay Sent with indicators. Verified required payment + revision acknowledgment → Confirmada; no assignment prerequisite. Expiry stays Sent, disables payment and creates follow-up. Resend same revision neither resets deadline nor duplicates receipt |
| `confirmed` / Confirmada (Confirmed) | Verified required payment against approved policy and correct revision/currency; customer acknowledgment; no unresolved mismatch/late-payment exception | No arbitrary downgrade, loss, or repricing. Authorized cancellation command → Cancelada only under approved eligibility/refund rules | Exactly-once operational handoff after confirmation; show scheduling separately. Payment reversal opens finance exception without erasing confirmation history |
| `cancelled` / Cancelada (Cancelled) | Valid cancellation request/initiator, reason, approver, eligibility decision; financial and operational resolution references when applicable | No normal reopen; supervisor may create a linked replacement request, preserving cancelled record and funds | Disable offer/payment requests, record or queue provider deactivation, notify through approved send flow, request operational cancellation separately. Cancellation never itself proves refund completion |
| `lost` / Perdida (Lost / Offer not proceeding) | No verified funds or unresolved incoming-payment evidence, approved structured reason, closure actor/time and follow-up evidence | Authorized quote admin may reactivate → En revisión only after rechecking funds, recording reason and invalidating old offer; never resurrect payable links | Disable offer/payment links; preserve revisions/attribution. Automatic expired-offer closure requires expiry +24 elapsed hours **and** two recorded follow-up attempts; missing either keeps Sent |

All edges not listed are forbidden. New/Review can be lost only for a genuine
sales outcome, not draft abandonment or technical failure. Sent revisions with
partial funds, disputed verification or possible late settlement go to financial
review, not ordinary reopen/loss. Paid scope/date changes require a linked change
order/new revision approved by finance and the customer; never overwrite the
paid revision or reuse its payment request.

## 5. Required review before a final offer can be sent

Each item records value/snapshot, reviewer, checked-at time, evidence source and
review version. Unknown is a blocker; not-applicable requires an explicit reason.
Any material edit invalidates dependent review/estimate/offer acknowledgment.

| Area | Required checks and customer validation |
| --- | --- |
| Contact | Name, usable email/phone, preferred channel/language, quote ownership/access verification distinct from merely receiving a lead; assisted entry identifies operator and customer |
| Route and access at **both** locations | Exact address/branch identity, floors, stairs/lifts (size/booking), loading/parking and walking distance, vehicle access, permits, entry contact and relevant photos; distinguish unknown from no restriction |
| Inventory | Items, quantities, dimensions/weight/volume where relevant, fragile/high-value/oversize items, packing state, disassembly and media evidence; customer validates the resulting inventory snapshot, not merely original uploads |
| Date preferences | Inclusive availability start/end, ranked preferences **in original rank order**, blocked dates, feasibility and conflicts at both ends; preference does not become a promised date |
| Service timing | Agreed local start/end/window and IANA timezone at each relevant location, explicit UTC instants and offsets, date-change/cross-zone handling; reject ambiguous/nonexistent local times until resolved. Legacy `moveDate` must not silently supply a service start |
| Hours/restrictions | Building/storage opening hours, loading slots, holidays, elevator restrictions, travel/crew constraints, blocked-date overlap and customer-approved exceptions |
| Scope | Moving/storage direction and branch, included services and add-ons (packing/unpacking/boxes/insurance), exclusions, coverage/insurance limits and third-party dependencies |
| Price | Final line items, tax/fees/discounts, currency, total and approved estimate source; no conversion of estimates/bids into an accepted customer offer |
| Payment/cancellation terms | Approved F1–F6 version, exact amount due now, balance deadline, offer expiry, methods, late/partial handling, cancellation/refund rules, no implied deposit/waiver |
| Customer validation | Who validated, channel, time, exact review+offer versions and terms/content hash, evidence reference and any corrections. Silence, account creation and email delivery are not acknowledgment |

Send gate: all applicable items checked, latest estimate/review consistent, actual
terms approved, explicit service timing or approved F2 fallback, valid positive
deadline and immutable customer-facing snapshot. If customer validation is
collected off-platform, operator records the actual message/call evidence and
validated version; cannot check a box on the customer's behalf without evidence.

## 6. Stage-focused views

Every admin view shows customer, quote number, follow-up owner, elapsed time,
next action, current review/offer versions and exceptions. Customer views exclude
internal notes, margins, private evidence and partner bids.

| Stage | Admin focus/actions | Customer focus/actions |
| --- | --- | --- |
| Nueva | Received summary, contact, ranked availability/blocked dates, provenance, owner/claim and start review | Request received; submitted summary; request corrections; no payment CTA |
| En revisión | Checklist and blockers at both locations, inventory/date/access validation, scope and commercial terms; prepare/send only when complete | Team reviewing; resolve requested details; no provisional price as a final offer |
| Enviada al cliente | Exact sent snapshot and receipt, expiry and remaining time, acceptance, full amount required/verified, payment evidence, next follow-up and attempt count, reopen/close controls subject to guards | Final offer, scope, agreed time+zone, full-payment and refund terms, acknowledge/accept/request changes/decline and pay only while valid; expired banner “Oferta vencida — solicita actualización”, no active payment button |
| Confirmada | Full-payment evidence, cancellation request and calculated refund band/fee, super-admin refund approval, handoff result/retry and service link; operational state separate | “Pago requerido verificado; cotización confirmada”; service scheduling/assignment explicitly pending or current, no false mover confirmation; cancellation/refund eligibility with the exact acknowledged policy |
| Cancelada | Initiator/reason/approver, deactivation, service cancellation and refund status tracked independently | Cancelled explanation and refund amount/status/deadline only as actually approved/processed; contact support |
| Perdida | Structured closure, contact attempts, no-funds check, attribution and controlled reopen | “La oferta no continúa” with appropriate explanation; request a fresh review, never pay an old link |

Drafts have a separate continue/delete-or-abandon experience and never inflate
New, response-time or conversion counts. Expired, accepted-awaiting-payment,
partial payment, financial review and unassigned are filters/indicators, not
sales stages.

## 7. Owner-approved structured reason lists

Store stable code, localized customer-safe label, internal explanation, source,
actor/time and evidence refs. `other` always requires detail and supervisor
review; no reason may conceal verified funds.

| Lost code | Spanish / English | Evidence |
| --- | --- | --- |
| `price_declined` | Precio no aceptado / Price declined | Customer refusal tied to revision |
| `competitor_selected` | Eligió otra opción / Another provider selected | Customer statement |
| `date_unavailable` | Fecha no disponible / Date unavailable | Feasibility review and customer outcome |
| `scope_unserviceable` | Servicio no disponible / Scope unavailable | Reviewed scope/capability gap |
| `customer_no_longer_needs` | Ya no requiere el servicio / No longer needed | Customer withdrawal before paid commitment |
| `no_response_after_followup` | Sin respuesta tras seguimiento / No response after follow-up | Documented unanswered follow-up; automatic expired-offer closure uses the more specific code below |
| `expired_offer_closed` | Oferta vencida cerrada / Expired offer closed | Expiry +24 elapsed hours + two recorded follow-up attempts, with no funds/unresolved payment evidence; expiry alone insufficient |
| `other` | Otro motivo / Other reason | Required explanation and approval |

| Cancellation code | Spanish / English | Evidence / limitation |
| --- | --- | --- |
| `customer_requested` | Cancelación solicitada / Customer requested | Verified requester and eligibility/financial decision |
| `duplicate_request` | Solicitud duplicada / Duplicate request | Linked canonical quote; funds never moved automatically |
| `invalid_request` | Solicitud inválida / Invalid request | Documented invalidity, restricted internal detail |
| `provider_unable_to_fulfil` | No podemos prestar el servicio / Unable to fulfil | Supervisor approval; handle paid commitment/refund separately |
| `force_majeure` | Fuerza mayor / Force majeure | Evidence and owner-approved exception |
| `other` | Otro motivo / Other reason | Required explanation and approval |

Partner declining an assignment triggers operational replanning, not Lost.
Refund requests, chargebacks and disputes are financial outcomes, not loss
reason codes. Cancellation of an already-started/finished service is blocked
pending an approved exception/claims process.

## 8. Owner-approved deadline formula and examples

Given successful first send time `S` and agreed service start `T`, the owner selected:
`expiresAt = min(S + 48 elapsed hours, T − 24 elapsed hours)`.
This explicitly supersedes the original 12-hour pre-service proposal.
Use UTC instants for arithmetic and show IANA zone, local date/time and offset.
Payable interval is `[S, expiresAt)`; at equality payment is disabled.

Successful send means durable provider acceptance for the exact offer payload
and intended customer recipient, not “prepared”, attempted, queued or read.
If provider outcome is unknown, reconcile; do not invent `S` or automatically
resend. A later bounce/delivery failure creates follow-up, not silent extension.
Preview the intended deadline before sending; freeze the actual deadline on
first success and ensure the customer saw those exact terms. If delivery latency
would change disclosed terms, require a newly disclosed revision rather than
quietly altering the customer's offer. Same-revision resend never extends it.

| Example | Successful send S | Agreed start T | Result under approved formula |
| --- | --- | --- | --- |
| Normal / Mexico City (UTC−06) | 2026-10-15 10:00 = 16:00Z | Oct 20 09:00 = 15:00Z | Oct 17 10:00 = 16:00Z (48h cap) |
| Near service / Mexico City | Oct 15 10:00 = 16:00Z | Oct 16 16:00 = 22:00Z | Oct 15 16:00 = 22:00Z (T−24h; 6h validity) |
| Exactly 24h before / Mexico City | Oct 15 10:00 = 16:00Z | Oct 16 10:00 = 16:00Z | Candidate equals S: **blocked**, explicit authorized deadline required |
| Urgent 8h / Mexico City | Oct 15 10:00 = 16:00Z | Oct 15 18:00 = Oct 16 00:00Z | Candidate Oct 14 18:00 local is past: block; authorized supervisor could explicitly approve Oct 15 14:00 local = 20:00Z, with reason and customer disclosure |
| Cross-zone | Oct 15 10:00 Mexico City = 16:00Z | Oct 16 13:00 Tijuana (UTC−07) = 20:00Z | Oct 15 13:00 Tijuana / 14:00 Mexico City = 20:00Z (4h validity) |
| DST fallback | Oct 31 12:00 Tijuana (UTC−07) = 19:00Z | Nov 3 12:00 Tijuana (UTC−08) = 20:00Z | Nov 2 11:00 Tijuana = 19:00Z (48 elapsed hours, not two identical local clock times) |
| Invalid/elapsed service time | S ≥ T | Already begun/past | No deadline available; correct timing/review, never override into past |
| Window only | Oct 15, ranked dates and blocks known | No agreed start instant | Block automatic final expiry/payment; do not substitute a preference or midnight |

Urgent override requires `S < explicitDeadline < T`, actor with explicit
authority, reason, policy/version, displayed timezone and customer acknowledgment.
It is never automatic and does not mean waiving payment.

If the owner wants a window-only rule, they must approve how to choose the
**earliest feasible unblocked date** within the window, determine a feasible local
start time/opening hours and timezone, handle capacity and empty windows, and
disclose that this is not a scheduled service promise. Rankings must still be
preserved for review. Until that rule exists, timing must be agreed explicitly.

Expiry disables unpaid payment requests at the server and provider where
supported, records deadline/revision and opens assigned follow-up. It leaves
stage Sent. Automatic Lost closure is eligible only at `now >= expiresAt + 24
elapsed hours` **and** after two distinct recorded follow-up contact attempts.
The expiry event opens follow-up work; preparing/queuing a message, duplicate
replays and ambiguous sends do not count as completed attempts. Record channel,
attempt time, actor, outcome and evidence reference; at least two genuine attempts
in the expired-offer follow-up must be evidenced. If the second attempt occurs
after the 24h delay, closure waits for it. Recheck stage, revision, payment
history and unresolved funds under the quote lock at closure, record system actor,
policy version and `expired_offer_closed` reason, and close at most once.
Any paid/partial/uncertain incoming money blocks automatic Lost closure.
Reactivation by an authorized quote admin returns to Review with an audit reason,
fresh review/offer/send/deadline and canceled old links; it never resets old
receipts, acknowledgment or deadline in place. Follow-up attempt counts belong
to the specific expired offer, not lifetime lead contacts.
Funds arriving around expiry are reconciled under F3, not silently discarded,
automatically refunded or used to reopen an expired offer.

## 9. Owner-approved financial decision table

| Situation | Approved control | Boundary / evidence before action |
| --- | --- | --- |
| Full payment | **Owner selected:** required verified amount equals full disclosed final total | Explicit currency, taxes/rounding and payment methods before activation |
| Booking deposit | **Not selected / disabled** for current policy | Future policy/version approval required; no deposit assumption or current balance plan |
| Partial payment | Record receipt, stay Sent with finance-review indicator; never Lost | No automatic top-up acceptance, confirmation or refund. Finance resolves evidence/allocation; any refund requires super admin |
| Verified payment before deadline but callback late | Finance review; preserve authoritative funds-effective time plus receipt verification | No automatic confirmation from late callback, browser redirect or uncertain timestamp. Resolve the exception explicitly under approved policy |
| Funds effective at/after expiry | Finance review, no automatic confirmation/reactivation | No automatic honoring, reallocation or refund; explicit finance resolution, any refund requires super admin |
| Duplicate webhook | Same provider event/transaction counted once | No commercial fee; technical idempotency mandatory |
| Real duplicate transfer / overpayment | Record distinct receipts, flag excess and hold for finance review | Never double-count funds, auto-refund or auto-retain as credit; refund requires super admin, not ordinary quote rights |
| Currency/amount/revision mismatch | Finance review; no confirmation from an unrelated receipt | No automatic FX, cross-quote netting or revision allocation |
| Cancel before payment | Verified customer request/authorized admin decision under reason list; disable links, preserve history | No settled funds to refund; no new cancellation fee authorized. Notify and audit cancellation separately |
| Cancel after payment, before start | Authorized cancellation request plus **super-admin approval for any refund**; not Lost | Use the exact tiered schedule and recorded non-refundable transaction fee below; approval delay does not change the request's band |
| Cancel during/after service | No ordinary automatic cancellation/refund; 48h cutoff gives zero scheduled refund | Exceptional claims/remedies go to super admin/owner with evidence; no automatic policy exception |
| Provider failure / force majeure | Escalation and documented service impact; no automatic financial disposition | Owner-approved exception terms/evidence needed; no invented provider-failure percentage |
| Refund amount thresholds | **Every refund initially requires super-admin approval regardless of amount.** Cancellation ≠ refund; retain immutable refund ledger | Future delegated approvers must be explicitly assigned under later policy; no threshold bypass now. Actual fee/settlement evidence required; no invented processing SLA |
| Waived/deferred/zero-price | Legacy states flagged, not treated as verified cash | Explicit exceptional policy, authority, credit limit/due date and customer wording; otherwise disabled |
| Chargeback/reversal | Preserve paid history, hold finance/operational exception for review | No automatic confirmation/refund/recovery/loss; prevent double-refunding reversed funds and reconcile evidence |

### Exact cancellation/refund calculation and boundary examples

For an ordinary fully paid quote:

- `P`: time full payment became verified for this revision (grace anchor).
- `C`: server-recorded time of the authenticated cancellation request; later
  processing/approval does not shorten the customer's eligibility.
- `T`: agreed service start as an instant, with the disclosed service timezone.
- `A`: verified full paid total for this offer in its currency minor units.
- `F`: actual evidenced non-refundable transaction fee for that payment, not an
  assumed percentage or newly invented cancellation fee. If unknown, finance
  review blocks calculating/issuing the refund until verified.

Evaluate service proximity **first**:

| Condition, evaluated in order | Refund before remaining-funds cap |
| --- | --- |
| `C >= T − 48 elapsed hours` | `0`, even if `C < P + 24h` |
| `C < T − 48h` and `P <= C < P + 24h` | `max(0, A − F)` |
| `C < T − 48h` and `C >= P + 24h` | `max(0, 50% × A − F)` |

At exactly 24h after verified payment the 50% band applies if more than 48h
remain before service. At exactly 48h before service the refund is zero.
Invalid chronology/unverified funds, prior partial receipts, chargebacks,
duplicate/excess payments or uncertain timing require finance review rather than
automatic application of this ordinary-payment table.

Refunds cannot exceed remaining refundable settled funds after prior refunds/
reversals. Do not subtract the same fee repeatedly, reset grace on a replay, or
issue duplicate refunds. A customer with multiple cancellation requests keeps
the original authenticated request/evidence for that cancellation; approvals
cannot create extra entitlement. Calculate in currency minor units. If halving
an odd minor-unit total requires rounding, the selected payment configuration
must disclose its rounding rule before offering payment; no silent rounding/FX
or fee estimate is permitted.

Example with `A=10,000`, `F=300`, payment verified Oct 15 10:00, service Oct 20
10:00, all in America/Mexico_City:

| Cancellation request | Result before prior-refund/settlement cap |
| --- | --- |
| Oct 16 09:59 (within grace; service >48h away) | 9,700 |
| Oct 16 10:00 (exactly 24h after payment) | 4,700, **not** 4,850 |
| Oct 18 09:59 (just before service cutoff) | 4,700 |
| Oct 18 10:00 (exactly 48h before service) | 0 |
| Payment Oct 19 10:00, cancellation Oct 19 11:00 for same service | 0; service cutoff overrides 24h grace |

All nonzero refunds require super-admin approval before a provider refund intent
is dispatched, with amount/currency/fee evidence/policy/reason/audit references.
Zero scheduled refund still permits a cancellation request and its operational
handling; do not falsely display “refunded”. No alternative approver or automatic
refund is enabled by this policy. Customer-requested ordinary cancellations use
this schedule; exceptional remedies need separately documented owner approval.

Required F5 disclosures: itemized total/currency/tax, full versus deposit and
exact amount due now, balance timing, agreed service time/zone versus tentative
preferences, offer expiry, what confirmation guarantees, accepted methods and
verification delay, partial/late/duplicate payment rules, cancellation/refund
cutoffs/fees/exceptions and support channel. Record explicit acknowledgment of
the exact text/version/time and customer identity before payment/confirmation.
Price/date/scope/payment-policy changes require fresh disclosure and
acknowledgment. Never pre-check consent or infer it from delivery, login or payment
redirect. The policy choices are approved; commercial activation still requires
provider/payment method/tax/rounding configuration, versioned customer-facing
terms, effective date/cohort, access grants and separately reviewed rollout.

## 10. Acceptance scenarios for downstream implementation

- Submitted request without login or complete access details is New, not Draft;
  unknown access details block final review, not lead capture.
- Prepared offer, partner invitation, selection or legacy `sent` label without
  customer send evidence cannot establish Sent.
- Failed/unknown send does not start expiry; same successful send replay does
  not duplicate events or extend validity.
- Valid acceptance without payment remains Sent; verified required payment
  confirms even with no mover assignment; assignment alone never confirms.
- At expiry payment is denied by server even if an old tab shows a button;
  expired unpaid Sent stays Sent with follow-up. Paid/partial quotes cannot be
  Lost through manual, bulk, legacy or automated routes.
- Concurrent payment/expiry/revision/cancellation commands serialize and
  reconcile real money; old revision callbacks cannot confirm a new offer.
- Cancellation, provider link deactivation and refund have independent durable
  statuses and retry/reconciliation evidence.
- Existing service without verified quote payment is preserved and reviewed,
  never deleted, recreated or interpreted as proof of payment.
- Unknown/custom legacy status is visible in exception queue; historical
  attribution, raw stages, receipts and timestamps remain unchanged.
- Expired offer at +24h with only one follow-up attempt stays Sent; at two attempts
  but +23h stays Sent; at both thresholds closes Lost only after fresh no-funds
  checks. Paid/uncertain funds block closure even when both thresholds are met.
- Reactivating Lost preserves history and requires Review and a fresh offer/send;
  old requests cannot become payable again.
- Refund boundaries reproduce 9,700/4,700/0 in the example above; the 48h service
  cutoff wins over a recent payment's grace period. Quote/finance admins cannot
  dispatch even a small refund without super-admin approval.

## 11. Required central Commercial policies workspace

**Explicit owner requirement:** “make sure we have a place where we can later
adjust all of these rules” (spelling normalized).

Downstream implementation must provide **Admin Settings → Commercial policies /
Políticas comerciales**, discoverable from the existing
`/admin/dashboard/settings` screen. A settings tab or linked subpage is acceptable;
there must be one authoritative policy editor, not separate hardcoded financial
constants or competing settings across quotes, service operations and providers.
**This page does not exist as a result of this documentation task.** It is a
required deliverable of the downstream payment/expiry/cancellation and
stage-focused workspace implementation, coordinated with stage authorization
and audit; do not add a duplicate standalone task.

### Editable policy groups

| Group | Controls required in the central workspace |
| --- | --- |
| Payment | Full-payment requirement; future explicitly approved deposit amount/basis/balance terms; permitted currencies/methods, tax/rounding behavior; current exceptions remain disabled unless explicitly approved |
| Offer validity | Elapsed hours from successful send (initially 48), hours before agreed service (24), urgent override authority/evidence, and any later explicitly approved date-window fallback |
| Cancellation/refunds | Grace anchor/window (verified full payment/24h), service cutoff (48h), cutoff precedence and equality, refund bands (100%/50%/0%), fee source and order of deduction, exceptional remedy rules and customer wording |
| Refund approvals | Initially super-admin-only for every amount; later explicitly assigned approvers with scope/limits, grant/revoke history and approval requirements. Editing a policy cannot silently grant finance/refund powers |
| Payment exceptions | Finance-review handling for partial/late/real duplicate/excess/reversed/mismatched funds; allowed resolution authorities; no automatic disposition without separately approved policy |
| Expiry follow-up/loss | Closure delay after expiry (24h), minimum recorded attempts (2), eligible reasons, follow-up requirements, finance holds, and authorized admin reactivation rules |
| Reasons and disclosures | Versioned loss/cancellation reason taxonomy and bilingual customer labels/text; required evidence per reason, disclosure/acknowledgment text and customer terms versions. Retired codes remain readable historically |
| Effectivity and history | Current approved version, upcoming version/date/cohort, draft editor, named approving actor, structured change reason, before/after diff, approval/activation audit and historical read-only versions |

### Required editor behavior and safety controls

1. Show current values, definitions, units, timezone semantics and customer-facing
   examples together. Save draft separately from **Approve/Activate policy**;
   no activation from merely editing or saving.
2. Initially only an explicitly authorized super admin can approve/activate
   commercial policy changes; ordinary quote/settings/finance grants cannot
   bypass it. Read/edit permissions must be explicit and audited. Future
   delegated refund approvers are separate from policy activation rights.
3. Validate cross-field rules and preview examples before activation: normal/
   urgent offer dates, refund amounts including the fee, exact 24h/48h
   boundaries, overlapping bands, negative amounts, unknown fees, DST/cross-zone
   cases, follow-up counts and duplicate/late funds. Reject ambiguous/invalid
   drafts, stale edits and configurations without required disclosures.
4. Persist immutable approved policy versions and effective scope. Snapshot
   version/content/terms hashes into each offer, acknowledgment and payment
   request. New settings affect newly prepared offers in the approved cohort,
   **not** previously sent/accepted/paid offers, existing grace clocks,
   cancellation requests, settled funds, follow-up history or service promises.
5. Changing an unpaid already-sent offer requires explicit supersession,
   deactivation of old payment links, a fresh send and renewed customer
   acknowledgment. Changing paid scope/terms requires an evidenced change-order
   process; a settings edit cannot rewrite the paid contract.
6. Provide a read-only version history and side-by-side diff with actor, reason,
   approver and effectivity. Restoring an earlier configuration creates a
   **new** approved future-effective version; never deletes policy history or
   overwrites customer commitments. Display affected/new-only cohort counts
   before activation; no bulk retroactive financial rewrite.
7. All quote/send/payment/refund/expiry/loss commands and provider adapters use
   the same pinned server-side policy version. The client editor and provider
   dashboards are not policy authorities. A missing/unapproved policy blocks
   financial actions rather than falling back to code constants or environment
   variables.
8. Protect non-configurable invariants: no paid quote Lost, no confirmation from
   mover assignment/browser redirect/unverified receipts, no paid historical
   rewrite, no automatic double refund or unacknowledged terms. Changing these
   would require a separately approved contract redesign, not an ordinary knob.

Acceptance: an authorized admin can find the page from Settings, draft a new
deadline/refund/closure policy and preview its effects, but it affects no quote
until super-admin approval/effectivity. Existing accepted offers retain original
values. A later assigned refund approver can act only within an explicit grant,
not merely because their name was added to a draft settings form.

### Bidding compatibility

New bidding rounds are sourcing activity, not customer offer delivery or sales
confirmation. Historical bid records are not remapped or replayed. See
`docs/bidding-allocation-evidence.md` for the separately disabled rollout,
reviewed low–high invitation packet, deadline-authoritative selection and reasoned
direct fallback. Partner bid amounts never become customer prices or assumed
payouts. Exact-revision final-offer sending and verified-payment/acknowledgment
requirements remain unchanged.
