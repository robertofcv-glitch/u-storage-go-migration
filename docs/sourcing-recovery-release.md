# Mover proposals: development repair and production review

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
