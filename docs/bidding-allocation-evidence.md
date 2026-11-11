# Bidding and direct fallback

See [End-to-end availability](end-to-end-availability-assessment.md) for the shared
three-route contract, schedule distinctions and missing manual deferred-sourcing
handoff. That approval does not bypass bidding selection or acceptance.

## Staged schema viewing

Historical invitation/bid reads do not require the independently staged round,
terms or delivery-evidence columns. They preserve installed values and expose
per-field `biddingMetadataAvailability`; an unavailable field is unknown, not
proof of no invitation, bid, delivery or terms. The quote-viewing compatibility
path never grants write authority. All current-schema fields and versioned
sourcing workflows remain the intended destination.

Modern bidding commands check complete columns, primary keys, usable unique
indexes and enabled reviewed guard function bodies separately from the reviewed
launch record. Missing guards/schema deny commands, including transport, even
if a launch row exists; schema installation alone never activates bidding.
See [quote loading handoff](quote-loading-release-handoff.md) for target-labelled
observations, exact additive reconciliation inventory, disposable tests, and
pending authorized published verification.

## Rollout boundary

New bidding uses the existing quote, invitations, bids, sourcing commitment,
partner acceptance, final-offer delivery and operational assignment systems.
It does not create a second reservation or service system.

`sourcing_launch` must have a separately reviewed `bidding` row with
`bidding_enabled=true`, a reviewer and evidence reference. Missing/default rows
disable new rounds independently of direct allocation. This implementation does
not enable either method, migrate historical rounds, send live messages, or
change payment/refund policies.

Apply the reviewed additive `0065_sourcing_bidding.sql` schema and guard migration
together with the shared schema before activation. Drizzle schema export alone
does not install the immutable-packet/deadline triggers. Historical bidding
records remain readable, but legacy mutation adapters fail explicitly and direct
users to versioned sourcing commands; there is no single-price conversion.

## Commercial sequence

1. Finish current job review, range calculation and all review approvals.
2. Choose **Choose / review bidding**, inspect the whitelisted job packet and
   both preliminary endpoints, choose eligible invitees, then enter an explicit
   deadline and IANA timezone. The server compares the preview hash and review
   versions. Opening creates neither customer offer nor payment request.
3. Explicitly dispatch newly queued invitations. Mailbox policy can permanently
   suppress an identity at creation. Merely enabling credentials or bidding
   does not dispatch anything. Definitively failed sends can retry their exact
   identity; ambiguous/crashed sends remain review-only, never automatically
   retried. Provider acceptance is not proof of customer reading or delivery.
4. Await the deadline regardless of response count. Every write checks database
   wall time after acquiring the quote lock. Summary/close requests recover
   closure without a precisely scheduled worker. Nonresponders do not prevent
   closure; no bids or unsuitable bids leave **Needs action**, never Lost.
5. After closure explicitly choose a valid submitted bid. The server rechecks
   round, bid version, immutable job/range revision, eligibility, validity and
   exact service window. Selection evidence is immutable and exactly-once.
6. Review compensation independently of the preliminary range, bid amount and
   final customer price. The selected commitment starts **pending**. The invited
   company's authorized member explicitly accepts those terms through the
   existing sourcing response command; bidding-only participation is supported.
   Neither submission, selection nor acceptance reserves fleet.
7. Separately prepare the reviewed final customer offer and bind its approved
   payment link. Bidding-based offers cannot be sent using linkless instructions.
   Send remains an explicit exact-revision command. The shared quote lock and
   pinned bid evidence protect payment binding/send from source changes.
   Only durable exact-revision provider acceptance establishes Sent; full
   verified payment and customer acknowledgment remain confirmation requirements.

## Switching to direct allocation

An authorized Commercial user records either **No bids received** (closed,
never-submitted round only) or **Other reason / unsuitable bids**, with explanation.
One quote-locked transaction retires the round and outstanding invitations and
invalidates future submissions, awards and invitation sends while preserving
history. Direct selection and partner acceptance then use the normal journey.

Sent/ambiguous customer delivery, money, accepted partner terms, services and
operational proposals block ordinary fallback. They require the existing explicit
revision/finance/Operations replacement paths. Pre-sale sourcing holds are not
approved or created, so there are no sourcing-owned holds to release. Unrelated
operational reservations are never silently released by fallback.

## Isolation and checks

Company-scoped, permission-checked partner DTOs return only the invited company's
own bid and immutable job packet. No competitor lists, customer contacts, staff
notes, margins or unrelated personnel are disclosed. Company switches clear
queries and response forms; command retries retain their exact payload.

Run `node scripts/run-isolated-tests.mjs server/sourcingBidding.integration.test.ts
server/sourcingBidding.browser.test.ts server/sourcing.integration.test.ts
server/sourcing.browser.test.ts server/services/dispatchService.integration.test.ts
server/services/finalOffers.db.test.ts server/services/quoteFinance.db.test.ts`.
These use disposable synthetic databases, system Chromium and injected transports,
not restored data or live providers. See
[shared verification and rollout checklist](shared-partner-sourcing-verification.md)
for the integrated synthetic evidence and the real-account/provider evidence
still missing. That verification does not authorize live testing or activation.
