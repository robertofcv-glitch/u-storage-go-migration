# End-to-end availability: assessment and shared route contract

Assessment date: 2026-11-11. **Documentation only; no application change or release approval.**
The current source was inspected in this fork. Recorded prior test results are
identified separately from checks rerun for this assessment (§8).

## 1. Decision and evidence summary

**There is a substantial working foundation, not a missing allocation system.**
Commercial already persists direct/bidding choices, Mover responses are scoped
to the company, and Operations uses the same commitment, assignment, vehicle,
individual-personnel and paid-service identities. Do not replace these systems.

**The approved manual route is not implemented.** It must allow an authorized
Commercial user to agree an exact customer appointment and prepare/send the
customer offer before selecting a Mover. This is **audited deferred sourcing**,
not internal-company confirmation, partner acceptance, available capacity or a
reservation. The approval supersedes older documentation requiring a selected
Mover for every new sourcing route; it does not remove direct/bidding acceptance
gates or authorize live sending.

### Evidence key

Paths below are repository-relative. Symbols identify the inspected boundaries;
test files are executable evidence, not proof that production has their setup.

| Key | Source and evidence |
| --- | --- |
| E1 | `client/src/components/quote/FinalQuoteReview.tsx`: `requestedSchedule`, price-step requested-date summary, `guided-service-start`, `sourcingBlocksOffer`; `shared/reviewPreparation.ts`: `serviceDayProblem`; `server/services/finalOffers.ts`: review/price evidence, `prepareFinalOffer`, preflight. Existing review evidence: `client/src/components/quote/FinalQuoteReview.browser.test.ts`, `server/services/finalOffers.db.test.ts`. |
| E2 | `client/src/components/quote/QuoteSourcingPanel.tsx`: route choice, exact terms, internal confirmation; `server/services/quoteSourcing.ts`: `chooseSourcingRoute`, `selectDirect`, `respondDirect`, `confirmInternalAllocation`, `protect`, `requireSourcingForOffer`, `sourcingSummary`; `server/sourcingRouter.ts`: staff and company-scoped adapters. `server/sourcing.integration.test.ts`, `server/sourcing.browser.test.ts`; [direct evidence](direct-allocation-evidence.md), [pricing walkthrough](allocation-final-pricing-walkthrough.md). |
| E3 | `client/src/components/quote/QuoteBiddingPanel.tsx`, `server/services/sourcingBidding.ts`: immutable preview/round, bid response, selection, fallback and delivery boundaries. `server/sourcingBidding.integration.test.ts`, `server/sourcingBidding.browser.test.ts`; [bidding evidence](bidding-allocation-evidence.md). |
| E4 | `server/services/partnerCapacity.ts`: `assessPartnerCapacity`, `assessSnapshot`; `shared/partnerCapacity.ts`; `client/src/components/mover/PartnerCapacityAssessment.tsx`: `defaultWindow`, explicit window, method and stale evidence. `server/partnerCapacity.integration.test.ts`, `server/partnerCapacity.browser.test.ts`. |
| E5 | `server/services/vehicleAvailability.ts`: `effectiveAvailability`; `server/services/personnel.ts`: `effectivePersonnel`, `validateRoster`; `shared/resourceScheduling.ts`: buffers; `server/services/dispatchService.ts`: propose/respond/release; `server/services/paidServiceReservations.ts`: current projection and promotion. `server/services/dispatchService.integration.test.ts`, `server/services/vehicleAvailability.db.test.ts`, `server/services/personnel.db.test.ts`; [vehicle contract](vehicle-availability-contract.md), [personnel contract](operational-personnel.md). |
| E6 | `server/services/quoteFinance.ts`, `server/services/serviceOperations.ts`, `server/services/paidServiceReservations.ts`: exact-offer payment, unique service and current reservations. `server/services/quoteFinance.db.test.ts`, sourcing integration paid journeys, `server/paidHandoff.browser.test.ts`; [shared verification](shared-partner-sourcing-verification.md). |
| E7 | `server/services/moverWork.ts`, Mover Jobs and Operations Mover Jobs; `server/moverWork.integration.test.ts`, `server/moverWork.browser.test.ts`; [unified supply verification](mover-supply-verification.md). |
| E8 | [Latest sourcing recovery packet](sourcing-recovery-release.md), opening “Participation and connected-route repair” section; `server/sourcingReadAvailability.integration.test.ts`, `server/sourcingCompatibility.integration.test.ts`. The opening packet supersedes older structural-diff claims farther down that document. |

### Functionality matrix

“Implemented / tested” means source plus named synthetic evidence; it does not
mean a real published-account journey has passed.

| Finding / affected journey | Current functionality and evidence | Classification / required next work |
| --- | --- | --- |
| F1 — All routes: customer constraints | E1 displays requested date/time, range, preferred and blocked dates in the price step; E2 freezes date constraints in the job. `serviceDayProblem` rejects blocked/out-of-range **start dates** in the origin city's zone. Preferred dates are not mandatory dates. | Implemented foundation. Selector work must bring constraints beside route selection and preserve the original request separately from the appointment. An overnight/end-date restriction is not established by this start-date check. |
| F2 — All routes: interval versus appointment | E2 direct and E3 bidding require explicit start/end and zone. E1 final offer freezes an exact pickup instant/zone and requires it inside the selected interval. | Implemented separately, not a shared duration planner. No source here establishes a calculated job duration or delivery appointment. Proposed interval, exact pickup and occupied interval need separate labels (§2). |
| F3 — Manual: send before Mover | E2 route schema and UI support only `direct`/`bidding`; `requireSourcingForOffer` demands a current accepted commitment for enrolled quotes; E1 also blocks on sourcing setup and missing acceptance. | Genuine functional gap. Manual work must add audited deferred sourcing and route-aware prepare/preflight/send, without using legacy unenrolled compatibility as a bypass. |
| F4 — Direct: internal and external | E2 stores exact immutable packet/terms, separate compensation, explicit validity and one current commitment. Internal confirmation identifies the real authorized administrator; external response requires active scoped membership. | Implemented / tested. Internal designation is neither eligibility nor auto-acceptance. Reuse and connect, do not recreate. Launch and company setup remain separate prerequisites. |
| F5 — Bidding and fallback | E3 supplies immutable low–high range, explicit deadline, own-company bids, deadline cutoff, explicit selection and separate acceptance. Zero/unsuitable bids remain actionable; reasoned direct fallback retires invitations. | Implemented with historical passing evidence, **not a fresh integration pass**: the completion run hit the current review/range gate (§8). Resolve evidence before release; later pilot and financial-basis approval remain outstanding. No customer winner selection, auto-lowest winner or bid-to-price formula. |
| F6 — Company and method | E2/E4 distinguish active company, profile completion/administrative exception, documents, reviewed participation, direct/bidding method and global launch. E8 verifies repaired managed-development reads. | Implemented eligibility; missing optional setup is not an empty eligible list. Actual managed-development preparation is recorded; production parity remains unverified, not a new development feature. |
| F7 — Vehicle and personnel | E4/E5 resolve explicit schedules, negative windows, company closures, reservations, canonical kg/m³, roster precedence and individual staff. Capacity also checks drivers/licences, resource documents, coverage and capabilities. | Implemented read foundation. Activation alone supplies no schedule. Generic fleet capacity is not quote suitability; a selected explicit group is bounded, not an exhaustive fleet optimizer. |
| F8 — Travel, turnaround and command parity | E4 expands the candidate interval by configured travel/turnaround; missing buffers yields unknown. E5 calendars subtract buffer-expanded existing reservations, but dispatch/paid promotion validate the **candidate service interval**, not the E4 expanded candidate interval. Dispatch also permits absent requirements as zero and does not call the complete capacity assessment (licence/document/coverage checks). | Genuine Operations integration gap / source-level mismatch, not proof of a production incident. Complete command parity before claiming that a green preview guarantees assignability. Preserve service instants and resolve roster allocation over service time while checking personnel occupation over buffers. |
| F9 — Unknown duration and stale capacity | E4 checks the interval supplied; it cannot prove that it is long enough. Its UI can initialize a two-hour query and defaults method to direct, including when embedded by E2 without a method prop. Refresh/error indicators retire green evidence. | Shared selector/direct/bidding/Mover integration gap: require reviewed duration/end provenance and synchronize route/context; never treat the UI's sample window or default method as job evidence. No automatic duration or freshness TTL is approved. |
| F10 — Acceptance, sending and payment | E2/E3 acceptance holds nothing. E1 exact offer is separately prepared, bound and explicitly sent. E6 requires exact-revision acknowledgment and full verified funds for commercial confirmation and one service. | Implemented / tested for direct/bidding. Manual adapter must retain these same financial/delivery gates. Unknown transport results require reconciliation, not a new send identity. |
| F11 — Resource reservation / paid handoff | E5 creates tentative resource rows on operational proposal and promotes under paid + accepted-assignment validation. E6 preserves payment/service when fleet is missing. Current reservation projection is distinct from confirmation-time snapshot. | Implemented / tested foundation; no sourcing pre-sale hold. Manual post-send/post-payment source attachment is a genuine missing handoff: current selection requires Review and `protect` rejects sent/paid/service work. |
| F12 — Changes and protected work | E2/E3 block ordinary changes with accepted terms, unresolved/sent delivery, funds or operational work. E5 simple release handles proposed assignments only. E7 retains impacts/history, not automatic replacement. | Implemented protection; general accepted/paid replacement is not established. Operations needs deliberate resolution, and manual must not become a way around it (§4). |
| F13 — Cross-portal evidence | E7 deduplicates invitations → selected commitment → service, with separate fact counts and tenant privacy; E8 unavailable reads do not initialize participation or silently enable commands. | Implemented / tested read projection. Manual deferred work and its responsible team/next action still need integration into Commercial, Mover and Operations projections; no fake Mover job before a real company exists. |
| F14 — Current regression evidence | Completion validation passed the direct-allocation packet but failed bidding integration at the complete-current-review/calculated-range gate, with further ancillary route-identity, lifecycle service-expectation and Sales layout failures (§8). | Evidence/reconciliation prerequisite, not proof that production bidding is broken or a reason to bypass guards. Consume #295 fixture repair where applicable; bidding/downstream owners must distinguish fixture drift from functional defects and obtain a fresh scoped pass. No fixture repair is implemented here. |

## 2. Shared schedule and evidence contract

This is the **required downstream contract**, not a claim of new fields/API names.

1. **Requested:** retain original customer date/time, inclusive date range,
   ordered preferred dates and blocked dates, with source and origin-local zone.
   “No preferred dates supplied” differs from an unreadable request. Constraints
   do not prove availability. An agreed date outside the range or on a blocked
   date requires a separately recorded customer-approved request change, not a
   staff bypass. Do not overwrite the original request with the new appointment.
2. **Proposed service interval:** explicit `[start,end)` UTC instants and IANA
   display zone, reviewed duration/end and provenance. Unknown duration stays
   unknown; disable an availability-green conclusion even with free vehicles.
   A search interval may be entered for exploration but must be labeled as such.
   Current capacity assessments are bounded to seven days, not whole flexible-date
   planning. Do not invent an automatic preferred-date search.
3. **Final appointment:** exact agreed pickup instant, origin city/zone and
   customer agreement evidence in the existing reviewed final-offer snapshot.
   Display destination-local context separately; the proposed interval end,
   map ETA or traffic estimate is not an agreed delivery appointment.
4. **Occupied interval:** service interval plus explicitly configured travel and
   turnaround, applied to both vehicles and individual people. Configured zero
   is different from null. Do not infer buffers from map duration or a company
   designation. Missing configuration is unknown; no new default is approved.
5. **Versioned evidence:** bind route, job hash, customer constraints, reviewed
   interval/duration, appointment, company/method and resource IDs/revisions to
   checked-at evidence. Material edits retire dependent suitability, partner
   response, unsent offer and price evidence as applicable, not accepted history.
   A stale query may remain explanatory but must not be green/actionable.
   Recheck at the command under existing quote → participation/document-policy →
   company → sorted-resource locks; a preview never authorizes a reservation.
6. **Independent dimensions:** request validity; duration known; company approval;
   method eligibility; generic supply; quote suitability; partner acceptance;
   customer delivery/acknowledgment/payment; assignment acceptance; actual
   reservations; service readiness. Preserve `ready`, `blocked`, `unknown` and
   `unavailable` per dimension. Never combine these into one “available” badge.
   A fresh ready assessment means preliminary fit for the exact reviewed window,
   **no hold**. “Secured” requires actual accepted assignment and confirmed live
   reservations; departure readiness needs the fresh operational validations too.

## 3. Screen and authority contract for three routes

Keep the existing En revisión guided workspace; add no new commercial stage.
The selector presents **Manual / Asignación directa / Licitación**, original
constraints, proposed interval, appointment and independent status indicators.
Use existing scoped quote-management authority for Commercial; never derive
command permission from visible controls. Reads, including tab switches, do not
claim work or mutate sourcing.

| Route / screen | Required action and authority | Result and boundaries |
| --- | --- | --- |
| Manual — Commercial | Explicit deferred-sourcing action by authorized active Commercial administrator, reason, exact reviewed appointment, acknowledgment that no Mover/resources are secured, existing quote/review/commercial versions and retry identity. Record actor/time, job/appointment fingerprint and history. | `manual_deferred` logical state; show **Mover pendiente / Sin recursos reservados**. Reuse independently reviewed price, terms, approved validity, customer artifact/payment-link and explicit-send pipeline. No dummy partner, bid, compensation, accepted commitment, assignment or reservation. |
| Manual — Mover | No company-specific opportunity until a real scoped proposal/invitation is deliberately created by authorized downstream resolution. | Never expose unassigned customer details to all Movers or invent an acceptance on behalf of an internal company. |
| Manual — Operations | Deferred-sourcing queue/detail tied to the existing quote and, after payment, its unique service; show appointment, unknown duration/setup, responsible team and next action. | Paid manual booking remains Confirmada with sourcing/assignment pending. Resolve actual company, exact terms, individual roster and occupied interval through a guarded post-send/paid command, not ordinary `selectDirect`. |
| Direct — Commercial | Existing eligible internal/external company, exact proposed interval, terms, separate compensation and explicit validity. Internal exact confirmation is a separate audited action by an authorized administrator. | Existing pending/accepted/declined evidence; neither proposal nor internal confirmation reserves resources. Prepare/send only from current accepted terms and matching review, unless deliberately entering a separately permitted manual route before protection applies. |
| Direct — Mover | Exact-company active `dispatch:manage` member reviews and explicitly responds to exact current external terms; restrictions and versions rechecked server-side. | Own packet only; decline/expiry means needs action, not loss. No company impersonation; internal designation is not automatic acceptance. |
| Bidding — Commercial/Mover | Current immutable reviewed job/range, method-eligible invitees, explicit deadline/zone; explicit invitation dispatch. Own-company authorized bid/revision before server cutoff. After closure Commercial selects valid bid, independently reviews compensation and obtains exact company acceptance. | Await deadline even if all respond; zero suitable bids → needs action. Selection alone cannot prepare/send. Direct fallback requires reason and atomic retirement; no early winner or inferred payout/customer price. |
| Any route — customer / Finance / Operations | Existing exact prepared revision → explicit durable successful send → customer acknowledgment + full verified payment → one service. Operations later proposes exact eligible resources; company separately accepts operational assignment; fresh checks promote existing reservations. | Sent is not paid; Confirmada is not secured fleet or completed work. Preserve original agreement/receipts/service identity and show current operational resolution independently. |

Manual approval removes **only the Mover-before-send prerequisite for that explicit
route**. It does not waive review, customer date constraints, city/timezone setup,
price/terms, financial exceptions, provider authority, permissions or immutability.

### Optional setup versus unreadable obligations

Manual must not depend on optional company onboarding, participation settings,
direct/bidding launch enablement, selected-Mover documents or fleet schedules to
record an appointment or prepare/send an otherwise valid offer. Resource
readiness remains unknown/not reserved. This independence is required behavior,
**not supported by the current blanket sourcing gate** (F3).

Before creating/changing that route or preparing/sending, however, the server
must establish whether this quote has existing commitments, current/retained
rounds and invitations, accepted terms, unresolved sends, immutable offers,
acknowledgments/funds/uncertainty, services, assignments and reservations.
An explicit negative result from an intact authoritative read differs from a
missing table/column, timeout, permission failure or `setup_required` response.

- Missing optional participation/launch or candidate-calendar setup alone must
  not require installing those systems merely to use a clean manual quote.
- If obligations cannot be read, block the affected transition and show
  **No se pudo verificar — revisión requerida**, with retry/responsible team.
  Neither absent schema nor `sourcingRequired=false` proves historical work absent.
- A future schema-independent manual boundary needs a verified authoritative
  absence/provenance mechanism or readable retained obligations, with tests for
  partial schemas. This assessment does not assert that such a mechanism exists
  or authorize a repair/backfill. Do not catch an error and return an empty list.
- Retained read access does not require enabling new direct/bidding commands.
  Existing unavailable data must not become “Sin Mover” or zero commitments.

## 4. Route states, recovery and protected changes

Logical states supplement, rather than replace, persisted legacy/direct/bid status.
All mutations use live authorization, expected versions, quote locking, audit and
exact-payload idempotency. A failed/unknown command retains its identity until
reconciled; refreshing/choosing another route is not a retry strategy.

| Event / current state | Safe transition / visible next step |
| --- | --- |
| Unset → manual/direct/bidding | Explicit selector command. Manual records deferred responsibility; other routes require their own setup and launch. Missing setup explains the route-specific blocker; no auto-fallback. |
| Manual, unsent and no protected obligations → direct/bidding | Reasoned explicit change retaining manual audit; new exact packet, method eligibility and acceptance. Re-evaluate appointment/interval and invalidate affected unsent preparation. No manufactured historical Mover acceptance. |
| Pending direct → another route/company | Resolve/cancel replaceable pending proposal using guarded command before changing route; preserve receipts. No UI-only route change leaving an active proposal. Accepted terms, including expired accepted terms, require controlled resolution. |
| Open/closed bidding → direct | Existing reasoned fallback, atomically retire invitation authority/delivery and replaceable selection. `no_bids` means closed with no submissions, not zero currently suitable responses. No automatic fallback/send/loss. |
| Bidding/direct → manual | Future guarded transition must retire only unaccepted/unprotected work, preserve all packets and record deferral reason. Existing fallback only supports bidding → direct; it is not manual support. Accepted/sent/uncertain/paid work blocks ordinary transition. |
| Declined / unaccepted expired response | Needs action; inspect alternatives or explicit renewed terms/new round. Reject stale/late response at server cutoff; do not silently extend validity. Accepted obligations remain retained even when no longer usable for a new command. |
| Stale job, eligibility, duration or capacity | Needs review, no green availability or new resource promise. Refresh/review exact inputs and revalidate command. Price-only edits must not unnecessarily erase an unchanged accepted job; material timing/scope changes cannot preserve it blindly. |
| Zero bids / delivery failed or unknown | Zero bids remains Commercial action. Definitively failed transport may retry exact approved identity; unknown transport requires reconciliation, not “declined” or automatic resend. |
| Sent/accepted/funds/operational obligations | Show protected-resolution path and responsible Commercial/Operations/Finance team. No ordinary route reset, loss, reservation release or mutable offer rewrite. Even unreadable protection evidence blocks the change. |
| Full verified payment without fleet (including manual) | Keep Confirmada and the same unique service, expose pending sourcing/staffing/resources in Operations. No automatic refund, duplicate service, reassignment or invented resource reservation. |
| Accepted assignment / secured work / later inability | Retain original acceptance, frozen agreement and current reservations. Deliberate Operations replacement with required customer/finance authority, or block/escalate if unsupported. Never downgrade accepted → proposed to use simple release. |

## 5. Implementation handoff and remaining decisions

These are allocations to **already planned downstream work**, not new tasks or
approval to implement here.

| Existing workstream | Findings / required completion |
| --- | --- |
| Show schedule preferences and route selector | F1–F3, F9: shared requested/proposed/agreed presentation, three-route labels, synchronized method and reviewed-duration provenance, unavailable/stale states and accessible reasons. |
| Audited send-before-Mover override (#569) / manual work | F3, F11–F13: explicit deferral audit, optional-setup independence with obligation checks, route-aware exact-offer gates and protected post-send/paid resolution; no fake partner. |
| Direct work | F4, F9, F12: reuse exact internal/external response boundaries, synchronize assessment, controlled changes and honest no-hold status. |
| Bidding work | F5, F9, F12: preserve deadline/selection/acceptance/fallback, method-correct capacity; expose financial-basis/validity decisions without inventing policy. |
| Mover work | F7, F9, F13: exact-company packet/interval response and readiness, contextual stale-capacity handling, no fabricated jobs for deferred sourcing. |
| Operations work | F7–F8, F11–F13: candidate-buffer and safety-check parity at reservation/promotion, deferred paid-service sourcing, current reservation indicators and explicit protected resolution. Reuse existing IDs, locks and ledgers. |

F14 is a validation dependency on the existing fixture-repair and affected
workstream owners, not a new implementation or activation task.

**Not pending:** owner approval for manual exact appointment and send-before-Mover;
explicit internal administrative confirmation; no auto-lowest bid/customer winner;
existing full-payment/exact-acknowledgment commercial confirmation policy.

**Still explicit decisions, not engineering defaults:**

- Bid financial basis (what the bid buys/covers, taxes/inclusions, currency and
  relation to separately accepted compensation). Four independent values remain:
  preliminary customer low–high, submitted bid, agreed partner compensation,
  final customer total. No markup/payout/commission formula is approved here.
- Partner proposal and bid validity durations and renewal terms; current commands
  require explicit reviewed dates/evidence, not default hours. Bidding window,
  partner validity, customer-offer deadline and any future hold expiry are
  separate clocks. Retain existing approved customer-offer timing/urgent exception
  rules; do not ask the owner to approve them again.
- Duration/end-review responsibility and travel/turnaround configuration:
  no new standard service duration, assumed zero buffer or map-ETA appointment.
  Until an approved reliable duration is supplied, suitability remains unknown.
- Scope of any future accepted/paid replacement or changed-appointment process
  beyond established authorized commands; no inferred customer consent or
  automatic financial adjustment.
- Optional pre-sale hold policy stays solely with **#200**. Do not make its
  approval a prerequisite for honest preliminary/no-hold availability or manual
  deferred sourcing. No hold duration, expiry worker or second ledger here.

## 6. Target-labelled release prerequisites and existing ownership

| Target / evidence level | What is established | What is not established / existing owner |
| --- | --- | --- |
| Source + disposable fixtures | E1–E7 implementations and historical synthetic results. Disposable tests explicitly install required SQL guards and synthetic authority. | Not real accounts, delivery, production installation or financial-policy approval. Older customer/assisted journey fixture repair belongs to **#295**, not a reason to weaken prerequisites. |
| Managed development | E8 latest packet records participation-only repair after independent inspection found sourcing tables/guards already present; read-only verifier passed 116 columns, eight indexes, five exact guards; nine Mover contexts, 14 quote summaries and nine directory entries readable. | Participation/launch/commitment/round/command tables recorded empty; modes disabled. Preparation/read success does not demonstrate real business commands. No new development setup work is inferred. |
| Running loopback preview | A separate preview can have its own partial schema and synthetic setup. | Never substitute its results for managed development or production. No protected-account walkthrough was performed in this assessment. |
| Production | Last supplied observation in E8 reported missing participation and five guards; its latest fresh production inspection was blocked. This is historical expectation, not current fact. | **#537** owns fresh target/revision verification, exact bounded structural delta, separate custom protections, preservation/backup and authorized read-only screens. Do not republish this fork or create duplicate installation/activation work. |
| Target-specific internal rehearsal | Synthetic internal confirmation and paid journeys are recorded in E2/E6. | **#470** owns approved target/settings/account rehearsal. **#471** owns internal/manual-control Firefox/WebKit checks. Their unverified results remain pending, not assumed passed. |
| External direct / bidding | Company isolation and synthetic Chromium/API coverage in E2/E3/E7. | **#538** owns external-Mover cross-browser isolation. **#201 / #210** own separately approved real-account direct/bidding verification; **#209** owns bidding-pilot approval. No live bids, sends, funds or reservations authorized here. |

Keep launch, database availability, company participation and outbound/payment
readiness separate. Production outbound being live platform-wide does not enable
sourcing, authorize a pilot or allow synthetic fixtures in real data. Preview
and isolated tests remain outbound-paused/blocked.

## 7. Bounded owner walkthrough — screens, not SQL

Use a separately approved synthetic/demo target with outbound blocked and injected
payment/transport evidence. A release operator supplies target/revision, known
fixtures, permissions, constraint dates and reviewed intervals; the owner does
not create accounts, query databases or choose sample commercial policies.
**Rows marked future are acceptance criteria for downstream implementation,
not controls the owner can use today.** Stop on an unexpected setup/error state;
record the screen, target and expected result, never try a live send/payment.

| Step / screen | Action | Expected result / current availability |
| --- | --- | --- |
| 1 — Commercial → quote → En revisión | Open the supplied flexible-date fixture. Inspect requested date/time, range, preferences and blocks, then saved appointment and city zones. | Current price-step summary exists. Future selector brings it beside route choice. Original request is unchanged; preferences do not masquerade as agreement. |
| 2 — Same quote → availability/price | Try supplied blocked/out-of-range day, then permitted exact appointment. Inspect a missing end/duration and a supplied reviewed interval. | Current date guard rejects excluded start day. Future shared flow keeps unknown duration non-green; no default two-hour fit, range midpoint or delivery appointment is claimed. |
| 3 — Selector → Manual (future) | Record deferred-sourcing reason/acknowledgment; save exact appointment and independently reviewed total. Use a fixture with optional partner participation/launch unavailable but authoritative obligations verifiably absent. | Appointment/prepare/send may proceed through normal review/link/transport gates; badge says Mover pending/no reservation. No partner, bid, acceptance or resource is created. |
| 4 — Manual setup protection (future) | Open supplied otherwise identical fixture with unreadable obligation history, then one with accepted/sent obligations. | Affected route/send changes block with could-not-verify/protected-resolution reason. A failed read or absent schema never produces “no commitments.” |
| 5 — Direct → internal then external fixture | Inspect eligible company, explicit interval/validity/compensation. For internal, explicitly confirm exact terms with audit note; for external use authorized Mover workspace. | Current commands persist one commitment; no auto-acceptance, no customer send, no reservation. External cannot use internal confirmation; wrong company/viewer cannot respond. |
| 6 — Operations → Movers → capacity / fleet / personnel | Compare the supplied fully configured group with missing buffers, no schedule, missing staff/licence/documents, blackout and reserved-resource fixtures. Refresh after a schedule change. | Current capacity explains each dimension, requested versus occupied window and checked-at evidence. Missing/failed/stale data is not ready. Assignment-parity completion (F8) must reject a candidate whose buffer alone conflicts. |
| 7 — Commercial → bidding / Mover → Jobs | Inspect immutable range and own invitation; submit injected bid before supplied deadline. Attempt selection while open, then select valid bid after closure and explicitly accept terms. | Current workflow waits for deadline, rejects late/stale responses, keeps prices separate and holds nothing. No rival bids/customer finance leak in Mover screen. |
| 8 — Bidding → fallback; route changes | Use supplied closed-zero-bid fixture and unsuitable-bid fixture; record reason and switch direct. Separately try accepted-work fixture. Future manual switching uses the same protection model. | Current direct fallback retains history and rejects retired replies. Accepted/sent/uncertain/paid work blocks ordinary replacement. No automatic loss or invitation resend. |
| 9 — Commercial → final offer / customer fixture | Review exact appointment/price, prepare, preview and inject explicit send. Retry exact command; inspect ambiguous-delivery fixture. | Current direct/bidding require exact accepted source; manual is future exception. One immutable revision/transport identity; ambiguous send needs review. No actual provider call. |
| 10 — Finance → linked service → Operations | Inspect synthetic acknowledgment-only, partial funds, then exact full verified funds. Use no-fleet/deferred fixture, then supplied eligible staffed assignment and scoped assignment acceptance. | Current paid foundation creates/reuses one service, never from acknowledgment alone. Confirmada can remain pending Operations. Future manual attaches real sourcing without ordinary Review-only selection. Confirmed resources require fresh validation; no duplicate service, automatic refund or erased receipts. |
| 11 — Mover Jobs / Operations service detail | Reload, switch company and inspect withdrawal/expiry/current reservations versus original handoff. | Current projection keeps distinct invitation, selection, acceptance, paid booking and assignment facts; no extra jobs or stale foreign-company forms. Future deferred queue shows who resolves missing supply. |

The walkthrough is complete when every row is either evidenced on its labelled
approved target or explicitly recorded as future/blocked with its owning
workstream. It is not a claim that future manual/Operations controls already work.

## 8. Focused validation and limits

For this documentation-only assessment, rerun typecheck and the three narrow
capacity/read-availability files below. Consume recorded direct/bidding/paid
journey evidence rather than recreating separately owned release verification.
No all-platform suite, schema installation, real session, live provider or
production query is needed to substantiate this assessment.

```sh
npm run check
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  server/partnerCapacity.integration.test.ts \
  server/partnerCapacity.browser.test.ts \
  server/sourcingReadAvailability.integration.test.ts
git diff --check
```

Focused execution outcome: **all three files passed (11 tests including subtests),
`npm run check` passed, and `git diff --check` passed**. The read-availability
fixture deliberately injected connection failures and verified explicit error
responses; its error logs are expected test evidence, not a real outage.
The optional public-preview capture could not connect to port 5000; no application
server was started for this documentation-only change. No rendered preview or
signed-in screen verification is claimed.
These tests measure
existing capacity and unavailable-read semantics, **not manual-route functionality
or full dispatch parity**. Downstream route changes should run the corresponding
existing sourcing/offer/finance/dispatch files and add focused manual, partial-schema,
protected-transition, unknown-duration and buffer-parity cases; keep the browser
lock and outbound isolation. Existing cross-browser and real-account owners in
§6 remain authoritative; no duplicate follow-ups are created.

### Completion-run observations — newer than the historical packets

The completion check additionally started all registered suites. It was stopped
after approximately ten minutes to preserve the owner's scoped-validation rule;
unfinished suites are **stopped/unverified**, not passing. Application source and
fixtures were not changed by this assessment. Observed results must not be
silently replaced by the earlier passing packets:

- `direct-allocation` passed its five-file sourcing/rendered/dispatch/final-offer/
  finance packet; typecheck passed again.
- `sourcing-bidding` failed: `server/sourcingBidding.integration.test.ts` reported
  2 passing and 18 failing tests. The repeated failure was HTTP/service 409:
  “Validate the complete current job and calculated preliminary low–high range
  first,” at `openRound`'s `finalReviewContext` guard. Some assertions expecting a
  later eligibility error instead encountered this earlier guard. This establishes
  that those current fixtures did not reach their intended bidding assertions;
  it does not establish the underlying cause or justify relaxing review.
- `ancillary-services` failed
  `server/ancillaryServices.integration.test.ts` at its expected
  `estimateHistory.staleChanges.includes("route.identity")` assertion.
- `closed-outcomes-contracts` failed
  `server/services/quoteLifecycle.db.test.ts` at its expected linked-service
  assertion. `lead-generator-metrics` failed
  `server/quoteSalesWorkspace.browser.test.ts` on Sales viewport/sidebar alignment.
  `communications-branding` also encountered the bidding integration failures.
- These additional failures are recorded evidence limitations, not fixes in this
  documentation task. #295 remains the existing older-journey fixture owner;
  affected downstream work must triage the exact failures before relying on
  those scenarios. No real-account, cross-browser or production result is implied.
