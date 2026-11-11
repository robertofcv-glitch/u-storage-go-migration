# Partner sourcing workflow and implementation handoff

**Latest three-route assessment:** [End-to-end availability](end-to-end-availability-assessment.md)
distinguishes current implementation from the approved, not-yet-implemented
manual deferred-sourcing route. Its manual appointment/send-before-Mover exception
supersedes this document's two-route-only assumptions, not direct/bidding guards,
accepted obligations or release controls. No activation is authorized.

Status: **reviewable specification only; not implemented behavior or activation approval**.
Reconciled against repository source and queued contracts on 2026-10-24.
No schema, permission grant, partner account, invitation, payment, reservation,
backfill or production deployment is created by this document.

### Implemented unified work projection

The reviewable specification below remains a policy boundary, not activation.
The current Mover Jobs and administrative Mover Jobs section share the read-only
`server/services/moverWork.ts` projection. It groups bidding opportunities, direct
proposals, upcoming work, in-progress services and retained history. Invitations,
selected commitments, accepted commitments, paid bookings and accepted assignments
have independent evidence counts; they must never be summed into “confirmed jobs.”
An invitation represented by its selected commitment and a commitment/assignment
represented by its service are not repeated as extra current jobs. Standalone
historical bids remain read-only; no modern invitation, range or selection is
inferred from them.

Company scope comes from active membership for `/api/partner/work`; the independent
company-administration permission protects
`/api/admin/operations/partners/:id/work`. The response is an explicit reference
DTO, without customer contacts, financial packets, competing bids or personnel
details. Quote and service drill-downs retain their own authorization. Partner
drill-downs reuse existing invitation, commitment and assignment response commands.
Changed company context retires queries; failed reads hide stale counts rather
than showing zero. Missing read schema reports unavailable, while disabled launch
controls and absent write guards do not prevent reading retained installed data.

The impact view retains affected proposals, accepted commitments and paid/assigned
obligations. Unprotected proposal issues direct staff to Commercial; accepted,
sent/unresolved-customer-offer and paid/assignment obligations require Operations
and the existing financial/customer safeguards. A review link is not permission
to cancel or replace accepted work. No new protected replacement command is
introduced. Eligibility changes never delete evidence, release resources, cancel
services or change the commercial payment outcome.

New authority checks retain the quote → document-policy → participation/company
lock order. Document-policy table locking also prevents a new required document
from appearing between eligibility validation and commit. Membership response
authority is row-locked and rechecked after waiting for participation changes.
Profile completion, current method eligibility and current company document
compliance remain prerequisites; exact resource fit stays on the existing
Operations assignment boundary.

## 1. Authority and commercial outcome compatibility

Commercial chooses **direct allocation or bidding per quote**. Operations manages
one partner identity eligible for either or both methods. Launch starts with
internal-fleet and first external-partner direct allocation; new bidding is a
separately gated later capability, never a replacement for allocation.

The fixed bidding journey is: invite partners with the builder's preliminary
low–high range → wait until the bidding window closes → Commercial selects →
Commercial reviews the final customer price and sends the final customer email
with its payment link. Commercial may instead switch to direct allocation,
including for zero bids or another recorded reason. No customer winner selection
or automatic lowest-price selection is part of the new journey.

### Source hierarchy

1. The latest owner outcome contract, **Complete Commercial Outcome Logic**
   (`.local/tasks/commercial-completion-sales-credit.md`), specifies
   **Nueva → En revisión → Enviada al cliente → Confirmada → Cerrada**.
   **Perdida** is an unconverted opportunity; **Cancelada** branches after prior
   confirmation and a linked service. Terminal branches are not sequential steps.
2. [Approved financial policy](quote-lifecycle-policy.md) and
   [approval ledger](quote-lifecycle-approved-policy.json) retain their financial
   authority: full verified payment of the exact final offer, exact-revision
   acknowledgment, approved validity, exception review and refund authority.
   The outcome extension does not authorize a new refund, commission or tax rule.
3. [Commercial stage experience](commercial-stage-experience.md), paid-service
   handoff, vehicle-calendar and personnel contracts supply integration boundaries.
   Queued work is a dependency, not evidence that the behavior already exists.
4. Current source and [dispatch repair evidence](quote-dispatch-workflow-evidence.md)
   describe compatibility, not permission to restore older lifecycle definitions.

**Known contract drift:** current `shared/quoteLifecycle.ts` has no Cerrada key;
the older policy/experience documents allow unpaid Cancelada and stop at
Confirmada. Those older outcome definitions must not be copied into new sourcing.
The outcome implementation owns additive keys/guards/reporting and reconciliation;
this document neither renames production keys nor rewrites the approved financial
selection record. Historical cancelled records remain readable as recorded.

Confirmada requires full verified current-revision payment **and** exact-revision
customer acknowledgment, and creates/reuses one linked operational service. It is
a booking, not completed-service sales credit or proof of fleet availability.
Cerrada requires authorized successful completion on that linked service with
actor/time/audit evidence. Cancellation and completion serialize on that identity;
a cancelled service cannot complete and completed work cannot ordinarily cancel.
Unconfirmed no-funds withdrawal uses structured Perdida. Partial, pending,
uncertain, late or reversed funds require finance review, not a fabricated
confirmation, cancellation or loss. Paid history is never changed into Perdida.
Confirmation/completion cannot double-count sales; unresolved cancellation
revenue remains pending under the outcome contract, not a sourcing calculation.

## 2. Current foundations and required compatibility work

The implemented Mover lifecycle/readiness boundary is documented in
[Mover lifecycle and readiness](mover-lifecycle-readiness.md). Company approval,
document compliance, method participation, resource prerequisites and exact job
fit are independent; directory eligibility is not a resource guarantee.

All findings below are source-level, not verified production behavior.

| Source | Reuse / boundary | Gap for the new sourcing flow |
| --- | --- | --- |
| `shared/schema.ts`: companies, mover profiles, memberships | Stable partner identity; `partnerCompanies` aliases mover profiles; `isInternal` is a designation | Add independent reviewed direct/bidding eligibility, not duplicate accounts or a new company type; missing configuration is setup-needed |
| `shared/schema.ts`: quote invitations/bids and quote winner fields | Preserve invitation, bid, selection and rejection history | Legacy `selectedBidId`, `assignedMoverProfileId`, `partnerSelectionStatus` are not independent new winner authorities |
| `server/routes.ts`: open/close bidding, invite/bulk invite/deadline, accept/review/final approval, client select/rank, mover bid submit/edit/withdraw | Explicit compatibility adapters and authorized history reads | Overlapping close routes, nullable deadlines and generic workflow writes are not the new round contract; submit/edit do not establish the required open-round/deadline guards |
| `server/storage.ts`: `acceptBid`, `clientSelectBid`, `adminFinalApproval` | Historical behavior must remain identifiable | Old paths can select via customer and copy bid amount into `finalPrice`; never call them for new sourcing without delegation to the guarded shared boundary |
| `server/services/dispatchService.ts` | Quote lock, partner-owned vehicles/crews, capacity and full-window availability checks, resource locks, tentative/confirmed/released reservations | Reviewed operational assignment currently requires commercial confirmation; pre-send commercial proposal/acceptance is a separate extension, not bypassing that guard |
| Same service: release/respond | Pending assignment can be released; response applies only to current proposed assignment/company | Release is not general accepted/paid replacement authority. Add commitment linkage and current validity checks; do not infer hold timeout support |
| `server/services/serviceOperations.ts`, `quoteFinance.ts` | Unique `operational_services.quoteId`, assignment link, receipts, handoff and service timeline | Current handoff can find a proposed/accepted assignment; new flow must resolve the canonical commitment, not choose an arbitrary candidate. Promotion requires fresh conflict/expiry checks |
| `server/services/finalOffers.ts` | Immutable reviewed snapshot, fingerprints, send evidence and existing ledger | Currently restricted to Review + dispatch mode. New bidding must use this same final-offer pipeline through an explicit supported adapter, not change historical mode or create parallel offers |
| `AdminCommercialLifecycle.tsx`, `MoverQuotes.tsx` | Existing review shell and partner inbox | Add sourcing within Review; current partner inbox explicitly describes legacy bidding and uses single `quotedAmount`/low-estimate display, not an immutable range |
| `adminWorkspaces.ts`, `adminCapabilities.ts`, `platformAdmin.ts`, company authorization | Capability checks, active membership/company scope and superadmin wildcard | Navigation is not authority. Broad companies/users modules and quote edit grants cannot stand in for narrow sourcing/setup powers |
| Vehicle Availability Calendar contract (`.local/tasks/fleet-availability-calendar.md`) | Same vehicle IDs, canonical capacities, one effective availability resolver | Company closures, negative intervals, recurrence and reservation conflicts must constrain sourcing/dispatch identically; current positive-window check alone is insufficient |
| Operational Personnel Allocation contract (`.local/tasks/operational-personnel-allocation.md`) | Preserve crew/person identities and reservation lifecycle | Vehicle-person allocation is not job occupation; explicit service roster → temporary cover → regular allocation, with complete-window coverage. Do not silently reinterpret legacy teams as people |
| Paid-service handoff contract (`.local/tasks/commercial-confirmed-service-handoff.md`) | Existing unique service, complete agreed snapshot, idempotent handoff/notification | Missing resources remain an operations exception; do not fabricate a second service, accepted assignment or confirmed reservation |

Null/legacy `workflowMode` stays legacy; new sourcing method is **not** a toggle
of that compatibility discriminator. Preserve authorized history reads without
activating legacy mutations for new quotes. All route aliases, generic edits,
jobs and bulk paths must delegate to the same guards or reject new-cohort writes.
No source-wide historical rewrite or automatic backfill is authorized.

## 3. Separate meanings and one selected-partner source of truth

Proposed logical contracts below are implementation requirements, **not existing
tables, API names or approved timeouts**.

| Dimension | Authoritative evidence / meaning | Does not prove |
| --- | --- | --- |
| Sourcing method | Quote-scoped decision: unset, direct or bidding; actor/reason/version | Sales stage or workflow-mode conversion |
| Round | One immutable job/range packet, open/deadline/closure and invited companies | Selection, sending or resources |
| Commercial selection | One current **selected-partner commitment** for quote + job revision, selected by Commercial; source is direct proposal or exact bid/round revision | Partner consent, payout entitlement, assignment acceptance |
| Partner acceptance | Authorized partner accepts the exact commitment terms/version, with actor/company/membership/time | Customer acknowledgment, held capacity or paid sale |
| Resource hold | Existing resource reservation identities, exact vehicle/crew/person IDs and occupied interval, validity/effective state | Partner consent, permanent allocation or payment |
| Accepted operational assignment | Existing dispatch assignment accepted by authorized company actor, references canonical commitment and exact resources | Commercial confirmation or automatically valid reservations |
| Confirmed reservations | Eligible live holds promoted under existing paid-confirmation + accepted-assignment rules, with fresh validation | Service execution or completion |
| Customer offer/decision/payment/service | Existing immutable offer, exact acknowledgment, verified receipts and unique service | Any missing evidence in the other dimensions |

One current commitment per quote/job revision, with retained superseded history.
Both direct and bid selection call the **same select/replace command**. It stores
partner ID, source references, selected terms/snapshot hashes, selector/reason/time,
version and acceptance evidence. The bid is historical price/response evidence,
not a second active winner. A proposal may exist before selection; only the
current commitment drives operational handoff.

Assignments reference that commitment; the unique existing service references
the existing assignment. All projections resolve that chain. Legacy quote winner
columns, if still needed by old readers, are guarded compatibility projections
updated transactionally from this authority, not independently writable winners.
If historical columns/assignments disagree, show needs action/reconciliation and
block new mutations rather than picking a plausible winner. Do not create another
service, reservation ledger, collection system or quote-level winner flag.

Pre-confirmation partner acceptance is **commercial** acceptance, not an early
call to `respondToAssignment` or permission to manufacture an operational
assignment. Any authorized prepayment hold must extend the existing reservation
lifecycle/identities without a second hold system and without relaxing current
paid-assignment guards. Until that extension and duration policy are approved,
show preliminary availability/no hold and do not claim secured resources.

## 4. Review presentation and sourcing states

Place **Abastecimiento / Partner sourcing** within the existing En revisión
workspace, not as a commercial stage or a second full-details/finance editor.
Show method, responsible Commercial owner, selected partner, round/deadline/zone,
response counts (invited/responded/declined/nonresponding), exact job/range
revision, next action and separate acceptance/hold/assignment/service indicators.
Sourcing history remains available after Review, with paid edits restricted.

| Logical sourcing state / ES · EN | Evidence | Next action |
| --- | --- | --- |
| `not_started` / Sin iniciar · Not started | No current method/proposal/round | Commercial chooses method and eligible partners |
| `direct_pending` / Propuesta directa pendiente · Direct proposal pending | Current direct proposal/commitment awaiting exact partner response | Obtain authorized response; Operations checks actual resources |
| `awaiting_bids` / Esperando ofertas de socios · Awaiting bids | Open current round and server time before deadline | Await responses; optional explicit fallback |
| `ready_for_selection` / Lista para selección · Ready for selection | Window ended, closure recorded, at least one currently suitable valid bid | Commercial compares and explicitly selects |
| `selected` / Socio seleccionado · Partner selected | Current Commercial-selected commitment | Obtain partner acceptance and resolve capacity/assignment separately |
| `secured` / Socio y recursos asegurados · Partner and resources secured | Exact current partner acceptance, accepted assignment and all required confirmed live reservations | Show actual reservation evidence and operational next action; never infer completion |
| `needs_action` / Requiere atención · Needs action | No suitable bids, stale scope, decline/withdrawal, expired offer/hold, conflict or unreconciled evidence | Show reason, responsible team and safe recovery |

`selected` may coexist with “Aceptación pendiente / Acceptance pending”,
“Disponibilidad preliminar / Preliminary availability” or “Reserva tentativa /
Tentative hold”; none is `secured`. A lost hold demotes the evidence projection,
not the paid commercial stage. `needs_action` retains method/round/selection
history and reason rather than erasing progress. Unreadable state shows
“No se pudo verificar / Could not verify”, not “not started” or zero responses.
No page load/tab switch claims ownership or changes sourcing.

Commercial sees scoped partner suitability and its own quote's responses;
partners see only their invitation/job packet, range and own bid/commitment.
Customers see reviewed customer terms and honest scheduling status, never bids,
compensation, private personnel/documents or competing partners. ES/EN labels,
keyboard access, visible disabled reasons and stale-context clearing follow the
existing commercial shell contract.

## 5. Journey and transition matrix

All rows require fresh server authorization, expected commercial/review/sourcing
versions, job fingerprint, idempotency identity and transaction audit (§8).
“C” means scoped Commercial authority; “O” Operations; “P” authorized actor of
the exact partner company; “system” is an evidence-backed guarded processor.
No transition below changes sales stage unless its row explicitly says so.

| Transition / actor | Preconditions | Visible result | Next action | Failure / recovery |
| --- | --- | --- | --- | --- |
| Choose internal direct / C | Review; normal eligible internal partner account; current job; no protected existing work | Direct proposal pending; internal designation only | O checks resources; explicitly authorized administrator may separately confirm exact internal terms in Commercial | Missing eligible account/resources → needs action; no fabricated membership or auto-acceptance |
| Choose external direct / C | Same, direct eligibility on existing external identity; documented proposed terms | Direct proposal pending | Send/record exact proposal through authorized channel; P responds | Delivery failure/unknown is distinct from decline; reconcile intent before resend |
| Accept direct proposal / P | Current proposal/version/company, explicit terms, within approved validity | Selected if already selected by C, acceptance evidenced; no fleet claim | O checks/holds resources using authorized lifecycle; C completes final pricing review | Decline, expiry or changed terms → needs action; counterproposal requires C review/new version, not silent acceptance |
| Open bidding / C | Review; bidding control enabled; immutable complete job + valid low–high range/currency; nonempty eligible invite set; finite future deadline | Awaiting bids; explicit invitation delivery states | P reviews packet and submits before deadline | Missing range/deadline/eligibility blocks; transport failure remains per-recipient retry/reconciliation, not a bid |
| Submit/revise bid / P | Own current invitation; open current round; server `opensAt <= now < closesAt`; current packet; valid amount/currency/offer validity | Own immutable submitted bid revision, response count; still awaiting bids | Wait until window ends | Equality/late/stale/retired invitation denied; retain prior evidence, no backdated bid |
| All respond before deadline / system read | All invited responded/declined, window still open | Awaiting bids, “all responses received” | Wait for deadline or explicit switch-to-direct | Never close early or auto-select |
| Close round / system or C | `now >= closesAt`, current open round; server-enforced write cutoff already effective | Ready for selection if suitable bids, otherwise needs action; nonresponders retained | C reviews bids or fallback | Worker delay never extends bidding; idempotent close on selection/read recovery persists closure before selection |
| Select winning bid / C | Closed window/round; exact current suitable nonwithdrawn unexpired bid; eligible partner and current job; no conflicting protected commitment | Selected, with reason/terms; never Sent/Confirmed | Obtain exact P acceptance; manually review final customer price | Stale/expired bid or selection race → no write; refresh, new round or direct proposal |
| Zero or unsuitable bids / C | Closed round; actual zero or reasoned suitability rejections | Needs action, not Perdida or Confirmada | Switch to direct, or deliberately open a fresh round | No automatic customer loss, price or partner; customer closure only through separate guarded commercial command |
| Switch open round to direct / C | Reason and versions; no accepted operational/paid obligation being implicitly unwound | Old round superseded, invitations retired; direct pending | Direct proposal to currently eligible partner | Atomic cutover; late old replies rejected. Unknown notification reconciles without reactivating round |
| Switch closed round to direct / C | Same, closed round retained; retire any replaceable pending commitment | Direct pending with fallback reason | Direct response and resource checks | Keep all bids/selection history; cannot release accepted work via fallback |
| Switch pending direct proposal/selection / C | Only unaccepted, unprotected pending work; expected current commitment | Previous commitment superseded; one current proposal/selection | New direct or gated fresh bidding round | Accepted commercial terms require explicit release/withdrawal resolution; accepted operational or paid work uses protected replacement, never ordinary fallback |
| Prepare final customer offer / C | Current selection, current completed review, manually authorized exact customer price, policy/timing/currency; no unresolved sourcing mismatch | Prepared, not sent; sourcing indicators unchanged | Existing managed-link binding → preview → explicit final customer email | No bid-to-price copy; blockers explain missing review/link readiness |
| Send final email + link / C | Exact prepared revision/recipient/artifact, authorized link/transport; bidding selection after closure | Enviada only on durable successful-send evidence | Exact-revision acknowledgment and full verified payment | Failed → guarded retry; unknown → reconcile; no duplicate or guessed send |
| Confirm sale / existing finance boundary | Full current-revision payment verified, exact acknowledgment, resolved financial exceptions | Confirmada + one existing/new linked service; sourcing may still need action | O resolves assignment, valid reservations and service readiness | Missing fleet never unconfirms paid sale or creates duplicate service; durable handoff retry |
| Complete/cancel service / authorized existing operations + financial authorities | Confirmed linked service and evidence/eligibility; serialized completion/cancellation | Cerrada on successful performance; Cancelada only under post-confirmation outcome rules | Existing reporting and financial obligations | Selection/assignment/date never closes sale; cancellation does not prove refund; no ordinary cancel-after-completion |

The mandated bidding selection precedes final customer sending. Neither partner
acceptance nor a hold silently becomes a new full-payment confirmation
prerequisite. If partner acceptance is absent, show it explicitly; no resource
promise may be made. Whether to require commercial partner acceptance before
customer sending is a pending release decision (§10), not presumed auto-acceptance.

### Exceptions, revisions and protected replacement

| Event / actor | Preconditions and safe transition | Visible state / next action | Failure/recovery boundary |
| --- | --- | --- | --- |
| Late response after closure/fallback / P | Reject new submission or monetary revision even if browser stayed open; enforce server time and current round | Closed/superseded explanation; contact Commercial for fresh proposal | Never revive invitation or move timestamp; existing bid remains history |
| Bid validity expires before selection / C | Bid cannot be selected at `now >= validUntil`; missing validity terms block selection pending explicit terms | Needs action if no suitable alternatives | New exact partner proposal/fresh round, not silent validity extension |
| Selected offer invalid/expired / C/O | Stop relying on expired/unaccepted terms; revalidate current acceptance and resources separately | Needs action; renewed terms/acceptance required where applicable | Accepted commitments are not erased just because underlying bid validity ended; assess their own agreed terms and protected-work rules |
| Job revision before payment / C | Scope/inventory/access/route/date/requirements change invalidates dependent bids, acceptance, pricing and holds | Needs action, old packet retained; new proposal/round/review | Supersede old invitations; no in-place packet edit; coordinate release only for replaceable pending holds; sent offer uses existing controlled reopen/no-funds guards |
| Nonmaterial correction / C | Record fingerprint comparison proving job/price/timing/terms unaffected | Retain only still-matching evidence | If unsure, treat material; no global “keep approvals” checkbox |
| Customer offer expires / system | Existing approved customer validity, independent of bidding deadline | Sent with expired indicator/payment disabled; sourcing reviewed for continued validity | No automatic partner release, loss or customer deadline extension; existing +24h/two-follow-up/no-funds loss rule only |
| Hold expires / system/O | Authoritative explicit hold expiry under approved policy, quote/resource locks | Released/expired hold, needs action; recheck entire interval | Never confirm expired/released hold from a late callback; no unapproved TTL or indefinite “secured” |
| Full verified payment but no resources / finance/system/O | Acknowledgment and financial confirmation gates pass | Confirmada; unique service; “Asignación pendiente de Operaciones” | O replans; cannot mark Lost, invent holds, refund automatically or resend payment request |
| Partner withdraws before selection / P | Append withdrawal evidence, make bid unselectable | Recompute suitable bids; still await original deadline if open | Retain bid; withdrawal is not early round closure |
| Partner withdraws after selection/acceptance / P, C/O | Record inability/withdrawal; stop asserting secured; inspect service/funds/accepted commitments | Needs action, assigned responsible team | A withdrawal signal is not unilateral deletion of accepted work/reservations; explicit O resolution, customer/finance review where impacted |
| Accepted assignment or paid-service partner replacement / O with C and required financial/customer authority | Existing simple release supports proposed only; preserve paid offer, receipts, service ID and accepted history | Protected replacement pending; no ordinary fallback button | No general accepted/paid replacement command is assumed. If unavailable, block and escalate; do not downgrade accepted to proposed to use release |
| Authorized replacement eventually supported / O | Exact reason, linked service/commitment versions; new partner acceptance and full resource validation; approved customer/finance change process for altered paid terms | One replacement commitment/assignment chain, old retained with explicit resolution | Atomic roster/reservation swap or no change; failed candidate leaves original commitment intact. Started/completed/cancelled service restrictions remain; no automatic additional charge/refund |
| Partner deactivation/eligibility change / O | Deny new invitation/selection/allocation using fresh eligibility; retain existing evidence | Existing work flagged for deliberate review | No retroactive bid deletion or automatic cancellation/release of accepted/paid work |

Initial fallback retires obsolete invitation **authority**, queued stale delivery
intents and replaceable pending commitments in one transaction; history and
submitted bid revisions remain accessible. Release only linked pending holds
explicitly safe to release, never unrelated resources. A concurrent partner
acceptance/payment wins or conflicts under the same lock: fallback must re-evaluate
and block rather than unwind that new obligation.

## 6. Deadlines, snapshots and the three separate prices

### Round time contract

- Finite UTC `opensAt < closesAt`, displayed with IANA zone and offset.
  No null/unlimited deadline for new bidding. Validate ambiguous/nonexistent local
  times explicitly. Partner browser clocks and invitation delivery times do not
  determine eligibility.
- Accept bids/revisions only while persisted round is open, current, invitation
  active, actor authorized and `opensAt <= serverNow < closesAt`. At equality,
  reject even if a close worker has not run. Recheck after acquiring the lock.
- Selection requires `serverNow >= closesAt` **and** recorded closure. All responses
  never close early. Nonresponders do not block deadline closure.
- Switching before deadline supersedes the round; it does not make its bids
  selectable early. Ordinary manual “close early and select” is not authorized.
- Do not silently extend an open/closed round or change its published deadline.
  Until an amendment policy is approved, changed timing means a deliberately
  versioned fresh round with new invitations and no automatic bid carryover.
- Round deadline, partner proposal/bid validity, hold expiry and customer
  payment-offer validity are different clocks. Customer expiry retains
  `min(first successful send +48h, agreed service start −24h)`, with existing
  authorized urgent exceptions; a sourcing action never resets it.

### Immutable packet and evidence

Freeze at invitation/proposal: quote/job/review version and content hash; reviewed
route and access at both ends; inventory/volume/weight requirements and provenance;
service/add-on IDs and quantities; handling/crew/equipment requirements; exact
agreed or proposed time/window and timezone clearly distinguished from a promise;
preference rankings/blocked dates; permitted attachment references; exclusions;
range low/high/currency, builder calculation/version/time/source and preliminary
disclaimer. `low <= high`, both present and valid; unavailable range blocks bidding
until reviewed calculation supplies it, never replace it with zero or midpoint.

Invitation records pin packet, round, intended partner company, channel/recipient,
deadline and exact rendered payload/hash. Record sent/failed/unknown separately.
Do not send customer payment links, private finance notes or competing bids to
partners. Restrict addresses/contact/attachments to the authorized operational
packet and permitted disclosure; shared storage content must not bypass access.
Each bid revision freezes proposed amount/currency, services/exclusions/fees,
availability, requirements, validity terms, submitting actor/company and server
time. A counteroffer is new evidence; edits never rewrite a selected snapshot.

| Value | Meaning / source | Forbidden assumption |
| --- | --- | --- |
| Preliminary customer estimate | Builder low–high range, currency and calculation snapshot; invitations explicitly include **both** ends as preliminary | Not a guaranteed customer total, target payout, bid cap or final offer |
| Partner bid / proposed compensation | Exact partner response with amount, currency, scope and unresolved financial basis visibly identified | Not automatically customer total or payable entitlement; a win does not authorize payout |
| Reviewed final customer price | Manually reviewed authorized exact customer line items/total/currency in existing immutable final offer | No automatic bid copy, commission, markup, taxes, margin formula, FX or inferred fee |

Whether bid amount means **partner payout or customer total remains an owner
decision**. Record proposed basis as unresolved when unknown and block automated
conversion, payout and misleading financial claims. Commercial may prepare
manually reviewed customer pricing with existing pricing authority without
inventing that conversion; customer tax/fee disclosure still requires explicit
configuration. Final sending also requires resolved contractual partner terms
where they would otherwise misrepresent obligations. Direct proposals use the
same separation; internal fleet has no invented zero-cost compensation.

## 7. Resources, internal fleet and availability

### Implemented capacity assessment

The administrative Mover Availability section and Commercial sourcing use the
same read-only assessment. `GET /api/admin/operations/partners/:id/capacity`
accepts explicit offset-bearing `from`/`to` instants; the existing quote-management
authority protects `POST /api/admin/quotes/:quoteId/sourcing/suitability`.
Quote checks require company ID, explicit start/end and sourcing method, and can
evaluate a selected group of at most six existing vehicles and an explicit roster
of at most thirty existing people. Both queries are limited to seven days.
Individual resource selection and detailed evidence are available only through
`POST /api/admin/operations/partners/:id/capacity/suitability`, which requires
both company/resource read and quote-management authority. The Commercial
quote endpoint rejects resource-selection fields and returns only aggregate
states, timestamps, scoped city/time context and deduplicated non-identifying
reason codes; it never returns personnel, rosters, vehicles or document details.
Single-vehicle candidates are bounded to the first hundred; a limited search
without a suitable candidate is unknown, not proof of no supply. A selected
vehicle group is additional evidence, not automatic fleet optimization.

Each result is a repeatable-read, read-only snapshot with its observation time.
Company approval, direct/bidding eligibility, generic staffed supply and
quote-specific feasibility have independent ready/blocked/unknown/unavailable
states. Generic capacity does not imply company approval. UI results are retired
when scope, company, quote, method, window or resources change; refresh failures
and in-flight refreshes mark retained evidence stale rather than available.
The response is not a durable check token and cannot authorize a later write.
Authorized reservation commands re-read their existing live guards.

Vehicle and personnel calendars use their original effective resolvers. Live
reservations subtract configured travel-before and turnaround-after buffers
without rewriting their stored service instants. Assessment additionally checks
complete buffered schedule coverage, applicable current and service-end
documents/waivers, reviewed individual staffing and driver-license expiry.
Regular and temporary vehicle allocations resolve against the requested service
interval, as in dispatch; they identify the service roster, not travel occupation.
The resolved people's availability still covers the entire buffered interval.
Expired documents, changed requirements, revoked waivers, inactive resources,
closures and released/new reservations affect the next query, not committed
job history. Missing subsystems are unavailable, never an empty successful
calendar. Company recurrence metadata never creates positive resource time.

Company coverage is compared only with exact configured reviewed origin and
destination cities; this does not publish polygons or approve a new route.
Capability matching uses exact configured service identifiers and explicit
packing/unpacking/insurance/boxes requirements; free-text special requirements
without an explicit “none” remain pending human review rather than inferred fit.
Missing volume, weight, personnel requirements, canonical vehicle capacities or
buffer configuration are unknown. Company-local calendar time and distinct
origin/destination zones are displayed; a queried end is not a delivery appointment.
There are no new holds, durations, assignments or lifecycle activation writes.

Internal fleet uses the normal partner account, membership, `isInternal`, stable
vehicle/person IDs and direct/bidding eligibility configuration. It receives the
same capacity, active-status, time, ownership, availability and overlap checks.
Commercial selecting internal fleet never accepts automatically. The owner has
now authorized an explicit, separate internal-direct confirmation by an active
quote-management administrator, using the existing quotes-module/manage permission
or superadmin wildcard. Confirmation checks the exact current pending commitment,
reviewed internal designation and eligibility, job/terms/current versions and
expiry; an append-only receipt records actual admin identity, company, authority
basis, term/job hashes, timestamp and note. No membership is fabricated.
External acceptance remains company-scoped. Neither route reserves resources or
confirms a sale. See `allocation-final-pricing-walkthrough.md`.

Use one effective availability resolver for sourcing preview, fleet calendar,
operational calendar and final dispatch checks. Preliminary check records
source/time/scope and is not a hold. Unknown requirements/availability remain
pending, not zero demand/free capacity. Applicable company closures and negative
intervals override positive intervals; subtract live tentative/confirmed
occupation. Use canonical truck-type capacity, active company-owned resources,
full actual occupied `[start,end)` interval and existing authoritative buffers
once. Adjacent intervals may meet at equality; gaps never supply full coverage.

Personnel allocation to a vehicle is a default roster, not reservation or proof
of attendance/acceptance. Validate explicit service choices, temporary cover and
regular allocation over the entire interval, avoiding double use across vehicles.
Legacy crew/team ambiguity needs explicit resolution; do not invent individual
headcount, split teams or presume unconfigured staff available.

Existing tentative → confirmed/released reservation lifecycle remains shared.
Before promotion, reauthorize and recheck exact commitment/assignment acceptance,
job/revision, ownership, active resources, capacity/personnel, effective interval
and conflicts/hold validity. Serialize with schedule/deactivation/roster changes.
No forced override, automatic substitute or hold resurrection. Schedule edits
show impacted work; they do not silently rewrite accepted reservations.
Paid-service confirmation remains true if promotion fails, with an O action.

Proposal and hold durations are **unapproved**; current records do not establish
an expiry policy. No default number of hours, perpetual guarantee, auto-renewal
or auto-acceptance is authorized. Launch may show selection/preliminary checks
without asserting held/secured capacity until the approved hold policy and
implementation are ready.

## 8. Command, concurrency and failure contract

Extend the existing server-owned quote command boundary, not generic editable
status fields. Lock quote first, then stable resource identities in a consistent
order compatible with dispatch/calendar/personnel writers. Service completion,
cancellation, finance confirmation, selection, fallback and partner response must
serialize on the same quote/service identity. Enforce one current commitment and
one operational service with database constraints/guards, not UI disabling alone.

Requests carry expected versions, exact round/proposal/bid/commitment references,
reason and idempotency key; actor/company/membership come from verified session.
Under lock: reauthorize → resolve exact replay → reject key/payload conflict →
recheck versions/time/current evidence/eligibility/protected obligations → commit
state, audit and durable side-effect intents together. A transport timeout is
unknown, not rejection. Identical retry resolves saved result, never sends twice.
Recheck invitation/current-round validity just before dispatch; suppress retired
queued invitations and reconcile ambiguous prior sends without blind replay.

Audit records actor, acting company/membership, quote/service, previous/current
method and commitment, job/round/bid versions, reason/evidence references, UTC
times, idempotency/correlation and policy/rollout cohort. Preserve append-only
bid/selection/acceptance/release history. Logs must not contain packet contents,
customer contacts, private documents or payment links.

Conflicts preserve local uncommitted input for comparison and refresh canonical
state; never overwrite another user's selection. Permission revocation and
company switches retire stale forms, cached private data and in-flight responses.
Loading/error/empty/unknown delivery are separate visible outcomes. Failed audit,
constraint or resource validation rolls back the entire state transition.

## 9. Scoped permission and rollout matrices

These are required capability boundaries, **not grants created by this task**.
Map narrow actions into the existing module/capability model; every server path,
UI/direct URL and compatibility adapter must agree. Named roles are not enough:
active session, authorized quote/company scope and explicit action grant apply.
Preserve superadmin wildcard and existing custom policies without expanding
ordinary roles or unioning inactive roles.

| Action | Commercial (scoped quote sourcing) | Operations (scoped partner/resource administration) | Partner member / customer / finance boundary |
| --- | --- | --- | --- |
| View eligible partner shortlist | Minimal ID/name/internal designation, permitted service-area/capability/readiness and method eligibility | Authorized partner administration detail | No private documents/personnel contacts/member directory in Commercial DTO |
| Choose method, propose direct, invite, select, reasoned initial fallback | Explicit sourcing-manage authority + quote access | Only if separately granted sourcing; O role alone does not select | Partner/customer cannot choose new-cohort winner |
| Manage partner participation/profile | Read minimal suitability only | Narrow audited setup authority using existing identity | Not permission to alter platform roles or unrestricted company membership |
| Manage documents/resources/schedules/rosters | No implicit grant; request scoped availability | Existing explicit document/fleet/availability/personnel scopes | Active company members only within their permission and own company; private safekeeping stays private |
| Submit own bid/accept own proposal or assignment | Cannot impersonate external or internal P | No implicit partner consent authority; internal delegation pending decision | Active exact company membership with dispatch permission; never another company's invitation/bid |
| Create/promote/release operational reservations | Only with separately granted O action | Scoped existing O command, guarded accepted/paid restrictions | Own-company resource scope and current exact commitment; no unguarded override |
| Prepare/send customer offer | Existing quote/pricing/send authority; transport release separately required | Only if separately authorized | Partner cannot see final customer finance or mutate stage |
| Verify funds/reconcile/refund | Not implied by sourcing/quote edit | Not implied by resources/setup | Existing finance verification; every refund initially superadmin; Toku paid authority remains signed provider evidence |
| Membership/role administration | No grant | Existing separately authorized membership actions only | No arbitrary membership creation to gain cross-company sourcing access |
| Completion/cancellation/replacement | May request/coordinate within grants | Existing authorized operational action plus paid restrictions | Completion evidence/outcome contract and existing financial approvals remain mandatory |

Do not grant `module:companies`, `module:users`, database or finance access to
Commercial merely to populate a shortlist. Current broad O modules are not a
template for new unrestricted setup endpoints. Unknown/missing capability fails
closed; presentation workspace layout never creates permission.

Conceptual rollout controls below require implementation; these are **not existing
environment variables** and this document does not set any switch.

| Cohort/control | New direct allocation | New bidding / round writes | Legacy read/history and recovery |
| --- | --- | --- | --- |
| Specification/default closed | Off | Off | Existing authorized compatibility reads unchanged; no new activation |
| Internal direct pilot | Explicit reviewed internal partner allowlist + direct eligibility + narrow grants | Off | History readable; existing obligations retained |
| First external direct pilot | Separately approved external allowlist + direct eligibility; same checks | Off | No onboarding or invitations automatically issued |
| Later bidding pilot | Direct remains on for approved cohort | Separate open/invite/submit/select release; explicit partner bidding eligibility, finite deadline, reviewed packet and pending decisions resolved | Never enable old client-selection/price-copy shortcuts |
| Pause new sourcing | Stop new proposals/selections/invitations as scoped | Stop new rounds; state clearly whether existing open-round submissions remain enabled under their published window | Keep reads and authorized obligation resolution/reconciliation available; no erased bids or cancelled paid work |
| Emergency bidding write stop | Direct remains independently controlled | Explicit stop audited; mark impacted rounds/action owner, preserve deadline/history, notify only through authorized transport | Late writes fail closed; no auto winner, loss, refund or rollback of accepted work |

Separate **new-business enablement**, **existing-round write handling**,
**obligation-resolution actions**, **partner method eligibility** and **outbound
release**. Turning off new bidding must not accidentally strand an existing
commitment or enable invitations while outbound is paused. Migration/read-only,
fresh-launch and provider safeguards remain in force; a merge is not activation.
Rollback stops new writes while retaining receipts, service/commitment identities,
audit, bids and ambiguous transport evidence; never replay historical intents.

## 10. Pending owner/release decisions (not approved here)

| Decision | Required before | Safe behavior until resolved |
| --- | --- | --- |
| Is partner bid amount payout or customer total; applicable conversion/fees/tax/currency basis? | Any automatic financial conversion, payout or entitlement representation | Separate amounts/basis; manual reviewed customer pricing only within existing authority, no invented formula |
| Who may accept for the internal company and through what explicit delegation? | Internal acceptance/secured claim | No auto-accept; named authorized normal company actor required |
| Direct proposal validity, partner response time, hold duration/renewal and expiry recovery | Time-limited acceptance/hold automation | Block unconfigured automation; selection/preliminary check only, no permanent hold guarantee |
| Does bid submission constitute binding acceptance of selected terms, or must partner separately accept? | Treating a selected bid as accepted commitment | Require distinct exact-commitment acceptance evidence; submission/selection alone is not acceptance |
| Is partner commercial acceptance a required pre-send gate? | Activating that send gate/representing partner commitment to customer | Do not assert consent or secured resources; disclose pending status and require explicit release resolution of this policy |
| Deadline amendments/early closure beyond switching to direct | In-place deadline changes or early selection | No early selection; fresh versioned round rather than silent extension |
| Accepted/paid-service replacement authority/process if existing actions cannot perform it | Replacing protected work | Block simple fallback/release, coordinate O/Commercial/finance/customer resolution; no inferred new cancellation/refund terms |

These decisions are not reopened questions about the already-fixed sequence,
range inclusion, Commercial winner authority or optional fallback. Resolve only
their genuinely unapproved acceptance, timeout and financial policies before
the affected behavior is enabled; record owner, exact policy/version, effective
cohort/date and exceptions. No silent defaults based on task acceptance.

## 11. Synthetic implementation acceptance packet

Use only fresh isolated fixtures and synthetic transports. Example baseline:
quote `Q-SYN`, Review/job revision 7, preliminary **MXN 8,000–12,000**;
internal partner I and external E direct-eligible, E and B bidding-eligible;
round `R-SYN` opens `2026-11-02T14:00:00Z`, closes
`2026-11-02T18:00:00Z` (12:00 America/Mexico_City).
Service occupies `2026-11-08T15:00:00Z` to `19:00:00Z`.
Amounts/time windows below are **test inputs, not approved rates or durations**.
Partner validity/hold cases use an explicit synthetic test policy, not a shipped
default. Each case asserts commercial/sourcing/acceptance/resource/service
dimensions independently, audit provenance, exact versions and no external call.

| Case | Synthetic steps | Required assertions |
| --- | --- | --- |
| A1 Internal direct | C selects I; no acceptance delegate configured, then explicit test-authorized I actor responds | No auto-acceptance; same normal account and capacity checks; selected ≠ secured; no send/payment/service from selection |
| A2 External direct | E receives exact proposal; rejects then revised proposal accepted | Old response cannot accept new version; one current commitment; authorized send failure/unknown reconciles without duplicate invitation |
| A3 Separate prices | Builder range 8,000–12,000, E bid 7,000 basis unresolved, manually reviewed customer total 10,500 MXN | Both range endpoints in exact invitation; bid retained as 7,000; final offer 10,500 from authorized review only, no payout/markup/tax formula inferred |
| A4 All responses early | E submits, B declines at 17:00Z | Still awaiting bids at 17:59:59Z; selecting fails; at deadline close with same evidence then C selects, never automatic lowest price |
| A5 Nonresponse/zero/unsuitable | At deadline B silent; repeat with both silent, then with only expired/unsuitable bids | Nonresponse does not delay closure; zero/unsuitable → needs action; sales stage unchanged, no customer loss/confirmation |
| A6 Boundary and worker delay | Submit at 17:59:59.999Z, then exactly 18:00Z and after, with close worker stopped | Only first admitted; edit endpoint same deadline guard; selection records closure idempotently before select |
| A7 Open-round fallback race | At 17:00 C switches to direct while E submits/old invite is queued | Quote lock gives deterministic result; no valid post-cutover bid; admitted old bid retained; invitations retired/queued stale sends suppressed; no early bid selection |
| A8 Closed-round fallback | Close, leave pending selection, choose direct with reason | History retained; pending replaceable commitment superseded, linked pending holds safely released only; one active commitment |
| A9 Acceptance/payment versus fallback | Concurrent P acceptance, financial confirmation or accepted assignment with fallback | No silent unwind; protected path blocks/escalates; funds/accepted history intact; stale action conflicts |
| A10 Revision and validity | Change job 7→8; attempt select/accept old packet; attempt expired bid selection | Old snapshot immutable; old invitation/bid cannot satisfy revision 8; renewed exact terms needed; missing validity not indefinite |
| A11 Availability | Internal/external resource has company closure, negative interval, insufficient capacity, crew gap or overlapping tentative/confirmed job | Same denial across sourcing preview/calendar/dispatch; adjacency allowed, gaps denied; no forced override |
| A12 Personnel | Temporary cover/regular roster overlap, explicit service override, legacy team, person on two vehicles | Full-window coverage/unique people; no team-to-person invention; manual roster not silently overwritten |
| A13 Hold expiry/payment | Expire synthetic hold, receive full verified 10,500 + exact acknowledgment | Confirmada and exactly one service; expired hold not promoted, O needs action; no false secured state or second service on replay |
| A14 Financial/send boundary | Select, prepare, fail/timeout final email, upload partial receipt, pay without acknowledgment, acknowledge exact revision | Selection/preparation never Sent; unknown send reconciled; partial/unacknowledged never Confirmada; only existing exact full-payment path confirms |
| A15 Partner withdrawal/replacement | Withdraw before select; repeat after commercial acceptance and after accepted paid assignment | Own withdrawn bid unselectable; accepted/paid work not simply cancelled/released; unsupported replacement explicitly blocked; authorized failed swap preserves original service/roster/funds |
| A16 Outcome races | Confirmed service completes concurrently with cancellation; replay both | One authoritative Cerrada or Cancelada with evidence, not both; no double sales contribution; initiator alone gives no refund entitlement |
| A17 Permissions/isolation | Commercial requests private documents/member list/finance; O without sourcing selects; E sends B invitation/bid/resource IDs; revoked role retries | All denied server-side and via aliases; narrow shortlist still works; custom policies/wildcard preserved; stale company data cleared |
| A18 Rollout/legacy | Direct on/bidding off; null legacy mode with historical bid; try legacy accept/client-select/generic workflow edit on new cohort | New bidding writes denied without disabling direct; legacy history readable; no legacy shortcut can copy price/change winner/stage on new cohort |
| A19 Idempotency/concurrency | Two C actors select different bids, retry same key, reuse key with changed terms; fail audit mid-command | One commitment; exact replay same result; changed payload rejected; transaction rollback leaves no half-selection/hold release |
| A20 Offer expiry and paid revision | Expire customer offer independently of round; request scope change with partial/paid funds | Checkout disabled without automatic Lost; paid changes use linked approved change process, no overwritten paid offer or reset payment/service |

## 12. Dependency handoff and release exit criteria

| Workstream | Inputs / deliverable from this contract | Boundary / required acceptance |
| --- | --- | --- |
| Manage Partners In Operations (already queued) | One identity, independent method eligibility, minimal Commercial shortlist, internal designation, safe setup-needed default | Own navigation/scoped administration; no duplicate accounts or broad Commercial membership rights; A1/A17/A18 |
| Shared direct allocation | Canonical commitment + proposed direct terms, normal partner response, review projection, protected fallback | Extend existing quote/dispatch/reservation boundaries, no prepayment-assignment bypass; A1–A3/A7–A15/A19 |
| Later bidding | Versioned round/job/range packet, deadline admission/closure, Commercial selection into same commitment | Separately gated; retire legacy new-cohort shortcuts; A3–A10/A17–A19 |
| Paid Service Handoff (already queued) | Canonical commitment reference, complete immutable operational packet, truthful resource promotion | Existing one service and receipts; paid without resources valid; A13–A15/A20 |
| Complete Commercial Outcome Logic (already queued) | Forward outcome hierarchy in §1, protected completion/cancellation | Add Cerrada/guards without interpreting partner selection as success; A16, preserved financial rules |
| Vehicle Availability Calendar / Personnel Allocation (already queued) | Shared effective intervals/locks, roster snapshot/reservation consistency | Same IDs and resolver; no calendar/personnel editor rebuilt in sourcing; A11–A13/A15 |
| Partner Document Library (already in progress) | Authorized contextual links only | No new document compliance gates or duplicated library; A17 |
| Verify Commercial Journey And Release (already queued) | Combine command/DB/browser fixtures with sourcing cohort checks | Existing commercial coverage extended, not claimed executed here; A1–A20, synthetic provider isolation |

Implementation readiness requires narrow action-to-route mapping (including
aliases), additive persistence/constraints and fresh-launch classification,
reviewed outcome compatibility, resolved applicable §10 decisions, immutable
packet/price disclosure, one commitment/service/reservation chain, and passing
focused isolated unit/database/rendered-browser cases above. Verify ES/EN,
mobile/keyboard/loading/error states and permission revocation on actual screens.
Record real command results/build/typecheck evidence in implementation work;
this packet defines acceptance, it does not claim those new tests have run.

Activation additionally requires an explicit approved cohort/partners, policy
versions, current resource configuration, outbound/provider approval and named
failure/reconciliation owners. No live onboarding/invitation, production backfill,
deployment or financial-policy approval is included. Existing queued work is the
handoff, not a reason to execute it in this documentation task.
