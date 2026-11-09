# Guided Commercial review contract

## Field ownership and frozen boundaries

Customer identity is the existing `userId`, explicit `leadCustomerId`, or associated
`quoteProspects.userId`, in that order only when the links agree. Conflicting links
require deliberate resolution. New contact values never select or merge identities.

The commercial customer contact is separate from authentication. Its name, email
and phone are stored against that durable customer ID. Account email, passwords,
verified identities, ownership, company scope and original sales attribution are
not edited. Unclaimed prospects remain unclaimed. The explicitly previewed name
and phone also update the linked customer's local profile. Commercial email is
kept separate from the immutable login/claim email.

Open quotes are the existing lifecycle's draft, submitted-new, under-review, sent,
awaiting-decision and accepted-pending-booking-payment records. Confirmed, completed,
lost, cancelled and expired records are protected. Discarded drafts, financial
uncertainty/funds and operational work are protected even when a legacy label looks
open. All linked records appear in preview with the reason for exclusion.

Live contact projections on open sent quotes may change, but offer revisions,
recipient evidence, PDF bytes, payment identities, guest access receipts and
historical commitments never do. An unsent preparation is not rewritten: changed
contact fingerprints require a fresh preparation through existing guards.

## Concurrency and authorization

Preview is actor-bound and contains a digest of the complete durable association
set, contacts, review/commercial versions and protected status. Save re-resolves
and locks the identity and every quote in stable order, repeats management
authorization, collision checks and protected classification, and rejects a stale
preview atomically. Audits record before/after on each affected quote and the
customer identity. No outbound transport runs during contact editing.

## Existing review contracts

Route, branch, measurements, saved inventory and catalog quantities retain the
versioned review-workspace writer and its storage reservation protections.
Recalculation uses current city tariffs, saved scope and durable calculation
history. Missing tariffs remain an explicit failure. Explicit checks persist
fingerprints, actor and time; opening a section is never validation.

Direct and bidding routes retain existing sourcing commands, bid rounds and
partner acceptance. Both converge on the same final offer. Chosen times are
city-local proposals, not verified resource reservations. Sending requires the
existing exact-revision readiness and connected-email contract; payment is not
required to transition from review to sent. Manual WhatsApp is only a handoff.

The additive commercial-contact schema is delivered for reviewed rollout and
isolated fixtures only; this work does not install it in production or publish.
