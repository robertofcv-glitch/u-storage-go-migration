# Operations fulfillment acceptance

See [the screen-based fulfillment checklist](operations-fulfillment-acceptance.md)
for manual deferred, direct, winning-bid and zero-bid fallback handoffs, synthetic
evidence boundaries and the existing production-prerequisite ownership.

# Shared partner sourcing: verification and release handoff

For the cross-feature supply validation and reconciled target-specific approval
checklist, see [Unified Mover supply verification](mover-supply-verification.md).
Its current execution results are separate from the historical packet below.

Verified against the task workspace on 2026-10-25. This is synthetic technical
evidence, **not production activation, financial-policy approval or proof of live
provider delivery**. Direct allocation and bidding have separate release gates.

## Unified Mover work verification

The unified projection and partner/admin Jobs board add synthetic coverage in
`server/moverWork.integration.test.ts` and `server/moverWork.browser.test.ts`.
The direct and bidding integration suites also assert the new projection:

- Company-scoped stage counts and independent invitation, selection, acceptance,
  paid-booking and assignment facts; one paid service is not three extra jobs.
- Bid submission versus selection versus acceptance; overdue current rounds stay
  actionable rather than becoming completed history. Fallback retains the bid
  and retired invitation with a read-only link.
- Deactivated method participation retains pending and accepted evidence, with
  Commercial versus Operations resolution; selection and acceptance revalidate
  after a concurrent deactivation lock is released.
- A scoped company document exception stops authorizing acceptance at the exact
  expiry boundary. The proposal remains pending and appears in the impact view.
- Actual service identity drives upcoming, in-progress and terminal history;
  historical standalone bids never acquire fabricated modern sourcing evidence.
- ES/EN desktop/mobile browser checks cover all five groups, independent facts,
  retained obligations, links, company switching, failed-refetch suppression of
  stale counts, and retry. Existing Mover workspace tests use the canonical work
  endpoint rather than a second assignment-only Jobs list.

All database checks use disposable databases and blocked upstream transports.
The browser checks use synthetic API responses, not real signed-in accounts.
No production migration, launch setting, outbound activation, payment authority,
pre-payment hold or accepted-work replacement policy is changed.

Reproduce the focused unified-work packet:

```sh
npm run check
npm run build
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  server/moverWork.integration.test.ts server/sourcing.integration.test.ts \
  server/sourcingBidding.integration.test.ts server/partnerJobs.integration.test.ts \
  server/operationsPartners.integration.test.ts server/companyAuthorization.test.ts \
  server/services/moverLifecycle.db.test.ts server/services/dispatchService.integration.test.ts \
  server/services/finalOffers.db.test.ts server/services/quoteFinance.db.test.ts \
  server/moverWork.browser.test.ts server/moverWorkspace.browser.test.ts \
  server/sourcing.browser.test.ts server/sourcingBidding.browser.test.ts \
  server/partnerJobs.browser.test.ts
```

Workspace results: **15 files / 137 tests passed** across the focused packet and
the final targeted rerun of affected files. The first broad run exposed two
dispatch/finance fixtures that omitted completed onboarding, plus an admin board
that incorrectly required a partner-only provider. The fixtures now establish
the real prerequisite without relaxing eligibility. Admin and partner rendering
are separated, and the admin browser fixture throws if it touches partner-only
hooks. The seven-file affected packet passed after these corrections.
Typecheck, dropdown audit and build passed. The application restarted cleanly on
port 5000. An unauthenticated preview capture rendered the public page; real
signed-in UI was not verified. Existing build-size/CommonJS warnings remain
unrelated to launch authorization.

The broader `mover-workspace` check also passes, including the existing
participation-unavailable history fixture and dashboard navigation. That fixture
now serves the canonical work DTO and checks the quote destination independently
of the translated action label. The new projection integration and board browser
tests are registered in `mover-workspace` for subsequent completion checks.

## Evidence boundaries

- Database/API tests run through `scripts/run-isolated-tests.mjs`: disposable
  loopback PostgreSQL, a fresh database per file, run-marker validation, stripped
  workspace credentials, migration isolation and blocked upstream transports.
- Rendered tests exercise actual React components in system Chromium with
  synthetic API/provider responses. They are not real Clerk sessions. The
  integrated database journey, not the mocked browser response, proves persisted
  review → selection → acceptance → final offer → send → acknowledgment → full
  payment → one service → vehicle and individual-personnel reservation.
- Direct browser coverage crosses ES/EN, 1280/390 px and internal/external
  designation independently (eight combinations). Bidding crosses both languages
  and sizes (four combinations). Offer/payment/paid-service screens have separate
  desktop/mobile bilingual checks. These are connected contract checks, not a
  claim that one browser session drove every real backend endpoint.
- The running local application started cleanly on port 5000 and its public
  landing rendered. Signed-in UI was verified only through synthetic browser
  fixtures, not through authenticated real accounts.
- Commercial completion remains evidence-backed physical performance; partner
  selection, acceptance or notification cannot establish Sent, Confirmed or
  Completed. Cancellation revenue policy remains pending owner approval.

## Scenario matrix

| Case | Executable evidence | Required outcome |
| --- | --- | --- |
| Direct-only internal and external full journey | `sourcingBidding.integration.test.ts`, “direct-only internal and external review-to-paid journeys…” | Bidding disabled; explicit audited administrator confirmation for internal direct, company-scoped response for external; independently saved exact customer price; one commitment under duplicate clicks; exact immutable final offer and one injected send; customer acknowledgment alone creates no service; one receipt under duplicate callbacks/verifications; one paid service; exactly one active staffed assignment and confirmed vehicle/person reservations |
| Reviewed city-local appointment | Same integrated fixture plus final-offer/finance suites | Active configured origin/destination cities are saved through review validation; local origin time matches the explicit instant; immutable offer retains origin-local time, independent destination timezone and no invented delivery appointment |
| Same partner account handles both methods | Same file, “one dual-eligible company and membership…”; `sourcing.integration.test.ts` API scoping | Separate direct quote and bid round use one company, owner and membership; no account/profile copying; other company cannot respond or inspect private proposal data |
| Operations setup and Commercial minimal access | `operationsPartners.integration.test.ts`; `companyAuthorization.test.ts` | Reviewed method participation; internal flag is not consent; Operations settings/resources denied to Commercial; minimal sourcing lists omit private profile details; revoked or incomplete memberships fail closed |
| Direct response, expiry, stale context | `sourcing.integration.test.ts`; `sourcing.browser.test.ts` | Exact-payload retries; version conflict retains input; wrong company/read-only actor denied; loading/error has no editable empty-state default; expired terms disable response and planning |
| Reviewed preliminary range and bid deadline | `sourcingBidding.integration.test.ts`; `sourcingBidding.browser.test.ts` | Frozen low/high range and job hash; stale/missing review rejected; all responses never close early; nonresponders do not prevent deadline closure; overdue submissions, withdrawals and awards rejected |
| Commercial-only explicit award | Both sourcing API files; bidding browser | Partners cannot open/close/award/fallback through Commercial endpoints; eligible submitted bid selected only after closure; award is pending distinct partner acceptance; no customer offer/payment/send created implicitly |
| Final email and payment link remain separate | Bidding integration “winner selection, offer preparation…”; `finalOffers.db.test.ts`; `finalOfferDelivery.browser.test.ts` | Missing source/acceptance blocks prepare; bidding linkless send blocked; exact outgoing revision and link explicitly sent; provider acceptance is not delivery/read/acknowledgment/payment |
| Zero bids → internal direct | Bidding integration “nonresponders, no bids…” | Reasoned no-bids fallback after deadline, retired round/invitations, late bid denied, one new internal direct commitment; no silent Lost or assignment |
| Voluntary fallback → external direct | Same test | Retained submitted bid history, withdrawn invitations, blocked late submission/old winner, explicit external direct terms and company acceptance |
| Select-versus-switch and deadline-versus-submit | Bidding integration race tests | One current outcome; deadline rechecked after waiting for eligibility lock; expired or edited bid cannot win |
| Send-versus-switch and financial obligations | Bidding integration final-send race and historical-send tests | Accepted/sending/uncertain/sent customer obligations block generic switch; original commitment and send identity retained; historical send evidence protects obligations without fabricating current send |
| Ambiguous provider outcomes | Both final-offer and bidding integration suites | Durable ambiguous/review state; blind retry/reissue blocked; definitive rejection only retries exact original intent; suppressed invitations never replay on later activation |
| Job drift, deactivation and expiry | Both sourcing integration files; final-offer/finance suites | Current preparation/send/assignment revalidate source; already-sent exact customer offer and verified funds survive later sourcing failure; unpaid/accepted/paid replacement stays protected |
| Scheduling and personnel changes | `vehicleAvailability.integration.test.ts`; `services/vehicleAvailability.db.test.ts`; `services/personnel.db.test.ts`; their browser tests | Same effective availability across fleet/calendar/search; company context required; conflicts/deactivation/roster drift reject; concurrent proposals serialize; failed replacement preserves original valid reservations |
| Paid handoff, expired holds and duplicate payments | `services/quoteFinance.db.test.ts`; `services/serviceOperations.db.test.ts`; `paidHandoff.browser.test.ts` | One service/confirmation intent; no assignment means pending Operations; vehicle-only is not invented staffing; expired/released/missing holds cannot imply secured resources; original funds/revision history retained |
| Signed duplicate provider callbacks | `services/toku/toku.test.ts` | Synthetic signed event ingestion is idempotent; repeated processing retains receipt/financial identity and refund/cancellation safeguards; no real gateway credentials, settlement or outbound payment operation |
| Commercial outcomes and unrelated quotes | Finance suite; `quoteSalesWorkspace.browser.test.ts` | Payment-backed Confirmed remains distinct from performed Completed, cancellation obligations and sales attribution; quote landing/drafts/list/Kanban remain usable |
| Additive migration and historical compatibility | `sourcingCompatibility.integration.test.ts`; Operations suite; bidding legacy-adapter tests | Guard reinstallation is retryable; historical invitations/bids/dispatch labels retained unchanged; no range, send, payment, service, launch row or modern round inferred; legacy mutations remain read-only |
| Accessible controls and failure states | Direct/bidding browser tests; calendar/personnel/payment browser suites | Keyboard-operable method/form actions; native/selectable status controls; localized status text; explicit loading, retry, stale-version and company reset behavior; no hidden success from failed commands |

All paths above are workspace-relative under `server/` unless prefixed otherwise.

## Separate prices and unresolved policy

The direct paid fixture retains preliminary **1000–1600 MXN**, explicit partner
compensation **700 MXN**, and final customer **1160 MXN** (1000 subtotal + 160
explicit test taxes). The bidding fixture additionally retains the independent
**2100 MXN bid** with its explicit amount-basis statement. These deliberately
different synthetic numbers test separation; they approve no rate, tax treatment,
markup, payout, commission or conversion formula. Partner compensation is absent
from the customer offer snapshot.

No payout or automatic conversion is introduced. Current safe behavior requires
manually reviewed exact terms, explicit per-proposal validity and a distinct
authorized acceptance (company-scoped external response, or owner-approved
explicit administrator confirmation for reviewed eligible internal direct terms).
It does not invent a hold duration or allow
internal auto-acceptance. The following remain owner decisions before the
affected behavior can be released:

- What bid amounts mean financially, and any payout/fee/tax/currency treatment.
- Exact-environment verification of the approved internal administrator authority,
  reviewed company identity and independently enabled direct-allocation setup.
- Any default proposal validity/response automation; no implicit duration is used.
- Accepted/sent/paid replacement where existing protected Operations/finance
  actions cannot resolve it: blocked/manual resolution, not generic fallback.
- Pre-sale resource holds and renewals remain separately unapproved and absent.
  Existing paid-dispatch reservations are not a pre-sale hold implementation.

Expiry, `job_changed`, `partner_ineligible`, `bid_changed`, pending Operations and
ambiguous-delivery review states provide visible blocking rather than silent
financial or resource assumptions. No new financial authority is granted.

## Verification commands and results

Reproduce the complete focused packet:

```sh
npm run check
npm run build
npm run test:sourcing
```

`test:sourcing` enumerates the 23 focused database/API/browser files rather than
depending on a restored database or live provider. Completion checks synchronized
the newly merged city-local scheduling contract after the first workspace packet
(158 tests). That earlier count is not evidence for the updated tree. The full
22-file packet was rerun against the merged implementation: 21 files passed and
the revised shared bidding fixture initially failed because new quote insertion
is normalized to Draft. The fixture now explicitly enters In review before
calling review validation; its targeted rerun passes all 15 tests. The additional
synthetic Toku callback suite passes all 18 tests. Final current-tree results are
therefore **23 files, 180 tests passed**, across that packet and the corrected/
additional targeted runs. The packet command includes all 23 files for future
reproduction. No skipped tests or expected failures are used to claim readiness.

Verification exposed stale fixture contracts, corrected without
changing application guards:

1. Operations historical bidding setup called deliberately retired mutation
   adapters and expected eligibility errors before quote lookup. It now inserts
   synthetic historical rows directly, asserts adapter rejection, and tests
   eligibility using an existing synthetic quote.
2. Vehicle API mutations omitted the now-required expected company identity.
   They now submit the company context, retaining cross-company denial checks.
3. The vehicle calendar test expected historical rows outside its selected week
   and could target a hidden native option. It now selects the fixture's date
   explicitly and requires visible agenda content.
4. Completion identified the newer mandatory reviewed origin/destination city
   contract. The shared integrated fixture now seeds active configured cities,
   saves/validates their IDs through the review command and submits matching
   origin-local appointment inputs. The paid journey asserts the frozen city
   identities/local time, separate destination timezone and absent delivery
   appointment. The modern pricing review also uses an explicit synthetic
   customer pricing agreement; no production gate is weakened.

Typecheck/build pass. Existing bundle-size/CommonJS `import.meta`, browser mapping
freshness and PostgreSQL concurrent-query deprecation warnings are not new
release approvals and do not indicate live-provider verification.

## Direct-only rollout checklist — technical packet, not activation

- [ ] Owner separately approves the target/cohort, direct-only gate, explicit
      acceptance authority and manually reviewed terms/validity.
- [ ] Approved target receives reviewed additive schema **and database guards**
      (`0064_direct_sourcing.sql` plus required existing commercial/resource
      migrations). ORM export alone does not install guard triggers.
- [ ] Existing partner identities/company memberships are reviewed by Operations;
      only intended active internal/first external partners opt into direct.
      No bulk backfill or automatic onboarding/activation.
- [ ] Independently reviewed `sourcing_launch` **direct** row has
      `direct_enabled=true`, reviewer and evidence; **bidding remains disabled**.
      Absence or incomplete review remains disabled. This task creates no row
      outside disposable tests.
- [ ] Existing migration/read-only, outbound/mailbox and payment-provider controls
      stay in force until each has separate explicit approval. Sourcing enablement
      is not outbound or provider approval.
- [ ] Approved real-account pilot demonstrates actual membership/Commercial/
      Operations permissions and selected-company response across both companies.
- [ ] Separately authorized provider evidence proves exact final email acceptance,
      intended recipient/artifact/link, actual customer acknowledgment/settlement
      and operational readiness without replaying historical intents.
- [ ] Paid exception/replacement ownership is agreed; missing personnel or
      conflicting availability remains pending Operations, not a reversed sale.

**Direct-only disposition:** synthetic integration verified; not authorized or
proven ready for live operation until unchecked approval/account/provider items
are satisfied. Optional bidding is not a dependency for the verified direct path.

## Additional bidding rollout checklist

- [ ] All applicable direct/shared permissions, identity, financial, outbound and
      resource prerequisites above remain satisfied.
- [ ] Owner records the unresolved bid financial basis and conservative separate
      acceptance policy; approves deadline/validity behavior and fallback ownership.
- [ ] Separately reviewed `0065_sourcing_bidding.sql` installs with its immutable
      packet/deadline guards; no historical records are remapped into new rounds.
- [ ] Independently reviewed **bidding** launch row has `bidding_enabled=true`,
      reviewer and evidence; direct enablement alone cannot open a round.
- [ ] Real invited-company sessions, invitation provider outcomes, deadline closure,
      explicit Commercial award, both fallback reasons and later final customer
      send/link are independently evidenced in an approved pilot.
- [ ] Old suppressed/ambiguous invitations stay suppressed/review-only. No
      historical replay, automatic provider operation or bulk legacy conversion.

**Bidding disposition:** synthetic integration verified; optional and disabled
until its additional approvals, configuration and live evidence are supplied.
No deployment, production migration/data mutation, live message/payment, historical
replay or safeguard relaxation was performed for this verification.
