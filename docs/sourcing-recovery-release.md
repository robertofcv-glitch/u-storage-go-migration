# Connected Operations handoff

The [Operations acceptance checklist](operations-fulfillment-acceptance.md)
documents the connected service-screen controls and separate current resource
reservations. Application tests do not complete Task #537 or activate production.

# Mover proposals: development repair and production review

## Participation and connected-route repair — 2026-11-10 23:34 UTC

This section supersedes the earlier structural-diff and acceptance statements
below. **Managed development is prepared; production recovery is unverified.
Neither sourcing mode was enabled.** Production catalog access in this task
was rejected because it requires an authenticated user. Do not treat the
previous production inspection or a working loopback preview as fresh parity.

### Actual managed development, independently verified

- The supported development SQL channel and private backup connection both
  identified `heliumdb`, with the same pre-change catalog fingerprint
  `7ea4439fe39f67ad52837c530ad14f48`.
- Fresh inspection found all four sourcing tables and all five protections
  already installed. **Only `partner_participation` was missing.** The earlier
  preparation was not replayed.
- Created a fresh private encrypted custom PostgreSQL archive. Decrypted bytes
  matched the original and its catalogue included all **150 public retained
  tables**. No archive payload was printed or exposed. A full restore was not
  rehearsed.
- Applied only `migrations/0028_partner_participation.sql` through the supported
  **development** SQL channel. The generated bounded transaction had statement
  SHA-256 `f791463125286370bb35fd983d21f13762c0e3f5dd29ded657f728c381f8d4e5`,
  a fresh target/catalog/absence check, a five-second lock timeout and a
  30-second statement timeout. Retained relations were locked; sorted complete-row
  digests and counts of all 150 relations matched inside the same transaction.
  No activation, profile, role, launch, invitation or commercial row changed.
- A separate application process with PostgreSQL read-only mode enabled ran
  `scripts/verify-sourcing-contract.ts` against the actual managed development
  target. It verified **116 columns** across participation, launch, commitments,
  commands, rounds, invitations and bids, including types and nullability;
  participation defaults, PK and both validated FKs; sourcing primary keys;
  all eight usable sourcing indexes; and the **exact source bodies** and
  enabled, unconditional, argument-free trigger attachments/events of all five
  reviewed functions. It also checked function language/security settings.
- Read checks passed for all nine existing Mover contexts, all 14 existing
  quote direct/bidding summaries and all nine Operations directory entries.
  Participation, launch, commitment, round and command tables remain empty.
  Direct and bidding launch remain disabled. This proves prerequisites, **not**
  that historical Movers were opted in or that real commands were exercised.

Private recovery material remains ignored under
`.migration-private/sourcing-recovery/`. Metadata-only evidence and the
read-only verification result remain under ignored
`generated-artifacts/sourcing-eligibility/`. Neither is a startup/build/request
installer or a production installation script.

### Connected authority and route contract

Operations edits one Mover identity using versioned settings and reviewer
evidence. Direct only, bidding only, both and explicitly disabled remain separate
from company activation, document evidence, global launch and resource readiness.
The existing audited activation command initializes **only a missing row**;
it cannot replace stored restrictions. Reads do not initialize participation.

Commercial records direct or bidding on the quote. Its pickers use the matching
method eligibility, discard selections that become ineligible after refresh,
and retain the existing server rechecks under the company/participation lock.
Missing participation is setup-unavailable, not a verified empty eligible list.
Both direct and bidding commands reject incomplete protections. The runtime
contract now checks participation, quote/assignment linkage, all eight indexes
and enabled guard bodies/attachments, not just the directory read contract.

A company whose method was removed cannot submit **any new response**, including
a decline, or use a retained receipt as a renewed grant. Expected ineligibility
is distinguished from missing prerequisites and unexpected database failures.
Mover bidding reads retain history but expose an eligibility issue instead of
offering a response form to a restricted company.

Direct proposals and winning-bid acceptance keep their existing destinations.
Winning commitments retain `method=bidding`, `round_id` and `bid_id`; ordinary
bid submission is neither selection nor acceptance. Mover work retains one
company-scoped item when an invitation becomes a selected commitment and then
an authoritative service. Reasoned fallback retires invitations and current
selection without erasing their evidence. Accepted/sent/paid protections,
exact-revision customer sending, authoritative funds and the shared single
service/assignment handoff remain independent. No sourcing choice reserves
resources.

Bidding GET summaries now **project**, rather than persist, deadline closure.
Only a command closes a round. Retained reads therefore work on a read-only
connection without a launch grant or any business-state mutation.

Participation saves immediately display the newly returned reviewer/time rather
than retaining stale reviewer evidence in the local workspace cache.

### Bounded production packet — approval and fresh comparison required

The last supplied production inspection found all four sourcing tables and the
four invitation/bid fields already installed, but **no participation table and
none of the five sourcing functions**. Fresh production inspection was blocked
in this task. Therefore the following is the **exact expected sourcing delta
against that last observation, not a freshly verified complete Publish diff**:

| Supported structural publication | Expected remaining delta |
| --- | --- |
| `partner_participation` | Seven columns: `mover_profile_id` varchar PK/FK to `mover_profiles(id)` with cascade; `enabled`, `direct_allocation`, `bidding` non-null boolean default false; `version` non-null integer default 1; `reviewed_by` non-null varchar FK to `users(id)`; `reviewed_at` non-null timestamp default now(). No historical inserts. |

The table has **seven columns**, one primary-key index and two foreign keys.
No sourcing table, invitation field or eight-index replay is expected from
the supplied latest production observation. Existing `quotes.sourcing_required`,
`quotes.sourcing_version`, `dispatch_assignments.sourcing_commitment_id`,
commitment `round_id`/`bid_id` and launch `bidding_enabled` must be independently
rechecked; a missing or divergent object changes the reviewed delta and stops
installation. No data-copy/overwrite, drop, rename or launch-row change belongs
in this packet.

The five **separately pending custom protections** remain exactly:

| Reviewed source | Function | Enabled BEFORE ROW trigger |
| --- | --- | --- |
| `0064_direct_sourcing.sql` | `guard_sourcing_packet()` | `sourcing_packet_guard` on commitments, UPDATE/DELETE |
| `0064_direct_sourcing.sql` | `guard_sourcing_command()` | `sourcing_command_guard` on commands, UPDATE/DELETE |
| `0064_direct_sourcing.sql` | `guard_sourcing_quote()` | `sourcing_quote_guard` on quotes, UPDATE |
| `0065_sourcing_bidding.sql` | `guard_sourcing_round()` | `sourcing_round_guard` on rounds, UPDATE/DELETE |
| `0065_sourcing_bidding.sql` | `guard_round_bid()` | `sourcing_bid_guard` on bids, INSERT/UPDATE/DELETE |

#### Operator checkpoints

1. Restore authenticated **read-only production** catalog access and bind the
   inspected database to the published revision. Independently enumerate tables,
   column definitions/defaults, PK/FKs, eight index definitions and guard bodies/
   attachments. Recheck the supported development-to-production Publish diff.
   Stop for unrelated changes or any mismatch; do not assume this expected
   delta is an authorization to install it.
2. Capture a private recoverable production archive and retained counts/canonical
   row digests before changes, covering profiles, participation if present,
   generalized companies, memberships/roles, activation history, launch settings,
   quotes, invitations/bids/rounds/commitments/receipts, frozen offers/payment
   evidence, assignments, services and resource reservations. Explicit
   restrictions, statuses, exact terms, original IDs and launch evidence must
   compare unchanged. No backfill or real business command is part of recovery.
3. Obtain the owner's **separate exact-target structural approval**. The owner
   uses the supported Publish review for the bounded structural difference after
   merge. Do not publish this fork, use overwrite-data, replay whole migrations,
   or add automatic schema installation to startup/build/request/post-merge.
4. Obtain separate approval for an authorized database-owner/manual-operator
   installation of **only the five reviewed function/trigger definitions**.
   Publish does not transfer them. The operator must verify target/absence
   immediately beforehand, pause affected sourcing writes, and use bounded
   transaction/locking/timeouts with retained-record comparisons. Unexpected
   existing definitions stop the operation. No Agent production DDL channel or
   custom production installer is supplied. If the console reports an error,
   inspect actual committed metadata before retrying; an editor error is not
   evidence of rollback.
5. Independently compare exact installed function bodies, language/security
   attributes, trigger event masks, attachments, enabled state, lack of arguments/
   predicates, constraints/indexes and all preservation baselines. Recheck
   both launch modes and historical participation unchanged. Failed verification
   keeps affected commands unavailable; restoration needs its own approval.
6. With separately authorized real Operations, Commercial and Mover sessions,
   perform **read-only** company-scoped screen checks, including the actual
   selected company, route/history links, counts and disabled/setup states.
   No live proposal, bid, send, booking, payment or reservation is approved.
   Production recovery remains unverified until these checks pass.

### Focused acceptance evidence

The scoped validation below covers synthetic isolated databases/transports and
rendered Spanish/English desktop/mobile interfaces. It does not establish real
Clerk sessions, production installation, provider delivery or live readiness.
The public preview screenshot is likewise not signed-in screen acceptance.

Passed scoped files (each with a fresh synthetic database, outbound paused and
the existing browser-validation lock retained):

- `server/sourcing.integration.test.ts`
- `server/sourcingBidding.integration.test.ts`
- `server/operationsPartners.integration.test.ts`
- `server/sourcingReadAvailability.integration.test.ts`
- `server/quoteBiddingCompatibility.integration.test.ts`
- `server/sourcingCompatibility.integration.test.ts`
- `server/companyAuthorization.test.ts`
- `server/services/serviceOperations.db.test.ts`
- `server/services/dispatchService.integration.test.ts`
- `shared/partnerParticipation.test.ts`
- `server/sourcing.browser.test.ts`
- `server/sourcingBidding.browser.test.ts`
- `server/partnerParticipationHealth.browser.test.ts`
- `server/moverWorkspace.browser.test.ts`
- `server/moverOperatingAccess.integration.test.ts`
- `server/services/moverLifecycle.db.test.ts`

The final direct rendered run additionally verified that an eligibility refresh
removes an unsent selection, but retains the exact payload/key of an uncertain
command. The API matrix verified stored restrictions survive activation
initialization and reject stale versions; existing tests cover deactivation
waits, company/actor revocation, duplicate commands, protected fallback and
one authoritative paid service/assignment. A nonempty proposal inspection was
also exercised inside a PostgreSQL read-only transaction. Snapshot inspections
do not take command row locks; all command rechecks retain their locks.

`npm run check` and `git diff --check` passed. The historical-bidding fixture
initially lacked current staff authority, so its schema-failure assertion could
not reach schema verification. Only its synthetic actor was granted explicit
current roles; no application authorization was relaxed. The actual managed
development verifier was rerun after separating snapshot inspection from
command locks and passed in read-only mode.

The application workflow restarted and served the public homepage without an
application exception. Existing loopback preview role-guard startup warnings
remain; the preview was not switched to managed development and no real
signed-in production UI is claimed verified. Firefox/WebKit and production
installation/read-only acceptance remain separate follow-ups.

## Current boundary

The owner approved **development-only preparation** after the Mover portal
displayed “Sourcing could not be verified.” This does not approve production
installation, enabling either sourcing mode, outbound messages, reservations,
payments, or synthetic records in the real databases.

The production investigation identified missing sourcing relations and invitation/
bid fields. These are separate from the already installed personnel and service
number protections. Do not rerun that earlier installation.

## Completed development preparation

- Independently matched the managed development query channel and backup
  connection to `heliumdb` and the same pre-change schema fingerprint.
- Created a private encrypted development archive. Decrypted bytes matched the
  archive and its catalogue contained all 17 retained relations. A full restore
  was not rehearsed; no backup or customer data was exposed.
- Applied the existing definitions from
  `migrations/0064_direct_sourcing.sql` and
  `migrations/0065_sourcing_bidding.sql` in one bounded development transaction.
  The preflight stopped on unexpected target/catalog or existing sourcing
  relations/functions; retained tables were locked with five-second lock and
  30-second statement timeouts.
- Compared retained row counts and sorted canonical row digests inside the
  transaction. All 17 matched before COMMIT, excluding only the four newly added
  invitation/bid fields in their respective relations.
- Created no sourcing launch rows, rounds, proposals, or command receipts.
  Both direct allocation and bidding remain disabled.
- A fresh application-process inspection with a read-only connection verified
  the actual sourcing read contract, all five exact reviewed function bodies,
  and the correctly attached enabled row triggers.
- Real read queries passed for all nine existing Mover contexts, all 14
  existing quote direct/bidding summaries, and the Operations partner directory.
  No business command or authenticated browser action was used.

Private backup and one-off development-only preparation/verification material
are under ignored `.migration-private/sourcing-recovery/`. They are not startup,
request, build, or production installers.

### Focused validation

All five selected isolated regression files passed:

- `server/sourcingCompatibility.integration.test.ts`
- `server/sourcing.integration.test.ts`
- `server/sourcingBidding.integration.test.ts`
- `server/sourcingReadAvailability.integration.test.ts`
- `server/operationsPartners.integration.test.ts`

The read-availability test initially stopped at HTTP 403 because its synthetic
administrator relied on legacy flags without the explicit current super-admin
role. Only that disposable fixture was corrected; production accounts and
application authorization were unchanged. The failed file passed on rerun.
The other four passing files were not unnecessarily rerun.

`npm run check` and `git diff --check` passed. The public development homepage
rendered without an application exception; this is not verification of signed-in
Mover screens or proof that the separate running preview uses managed development.

## Exact pending production structure

A fresh supported development-to-production comparison contains only:

### Four new tables

- `sourcing_launch`
- `sourcing_commitments`
- `sourcing_commands`
- `sourcing_rounds`

### Four new nullable fields

- `quote_invitations.round_id`
- `quote_invitations.delivery_evidence`
- `quote_bids.round_id`
- `quote_bids.bid_terms`

### Eight indexes

- `sourcing_one_current`
- `sourcing_quote_version`
- `sourcing_partner`
- `sourcing_one_active_assignment`
- `sourcing_command_key`
- `sourcing_round_current`
- `sourcing_round_invitee`
- `sourcing_round_bid`

The comparison contains no dropped/truncated relations, removed fields,
rename decisions, data copy, or structural data-loss warnings. Recheck the diff
at the actual production review; stop if it has expanded or changed.

## Custom protections are a separate production step

Publish does not transfer custom PostgreSQL functions/triggers. The five
development-installed protections therefore need a separately approved,
coordinated manual production installation and independent verification:

| Function | Trigger | Table |
| --- | --- | --- |
| `guard_sourcing_packet` | `sourcing_packet_guard` | `sourcing_commitments` |
| `guard_sourcing_command` | `sourcing_command_guard` | `sourcing_commands` |
| `guard_sourcing_quote` | `sourcing_quote_guard` | `quotes` |
| `guard_sourcing_round` | `sourcing_round_guard` | `sourcing_rounds` |
| `guard_round_bid` | `sourcing_bid_guard` | `quote_bids` |

Their definitions come exclusively from the two reviewed migrations above.
Do not execute either entire migration against production as an alternate
schema installer. Do not add a startup/build migration hook. Production agent
queries remain read-only.

Before the coordinated step, capture fresh retained-data checksums and inspect
recovery availability. During it, avoid affected business writes. A Database
panel error is an unknown execution outcome: inspect actual function/trigger
metadata before deciding whether anything needs retrying.

Afterwards verify exact definitions, trigger attachments/events/enabled state,
all retained records, launch modes still disabled, and existing Mover/admin
screens with real authorized sessions. Merely rendering an empty list is not
evidence of complete selection, sending, payment, or service fulfillment.

## Acceptance limits

Development service reads are verified. Real signed-in production screens and
end-to-end business transitions are not verified by this preparation.
Production repair and launch activation remain separate approvals.
