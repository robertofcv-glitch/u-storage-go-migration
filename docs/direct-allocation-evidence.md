# Direct allocation integration

For the shared manual/direct/bidding contract and current limitations, see
[End-to-end availability](end-to-end-availability-assessment.md). The accepted-source
offer gate described here remains current direct behavior; approved manual
send-before-Mover is a separate downstream exception, not implemented by this path.

This implementation does not activate production. Apply the reviewed additive
`migrations/0064_direct_sourcing.sql` only through the approved release process.
The three new tables are excluded from clean-launch imports.

## Release and policy

`sourcing_launch` has one `direct` record. Direct selection is disabled unless
`direct_enabled=true`, `reviewed_by` and `evidence_reference` are all present.
No activation record is seeded. Release owners must explicitly record their
review and activate this independently of bidding, read-only mode and outbound
controls. No new bidding commands are provided.

Quotes created through the canonical storage boundary while enabled are stamped
as requiring sourcing. Explicit direct selection also enrolls an existing
dispatch quote. Null/legacy bidding quotes cannot be enrolled. Disabling launch
prevents new selections; it never removes the sourcing requirement or existing
obligations. Existing unenrolled records retain their final-offer compatibility.

No pre-sale holds are implemented or enabled: the duration, renewal and release
policy remains unapproved. Consequently no expiry worker, new reservation
identity or invented timeout exists. Preliminary availability is not secured
fleet. Each proposal must have explicitly documented, manually entered validity
and terms; there is no default duration. Expiry is enforced from server time on
response, prepare, send and operational commitment, including at equality. Expiry
is an evidence projection, not deletion of accepted terms.

Preparing/sending requires **explicit acceptance** of the selected exact job and
terms: company-scoped response for an external Mover, or deliberately audited
administrator confirmation for an eligible reviewed internal direct allocation.
This gate establishes
terms before sending; it is not a payment or sales-confirmation prerequisite.
The final customer price remains independently reviewed by the existing offer
pipeline. No compensation-to-price formula, commission or payout is inferred.

## State, authority and lifecycle

The quote lock serializes selection, response, cancellation, offer and payment
commands. Selection/response carry sourcing, review and commercial versions plus
an idempotency key. Exact retries resolve saved results; changed payloads conflict.
One current commitment is enforced by a partial unique index. Its packet/terms
are immutable and command receipts append-only under the migration guards.
The existing quote-read/edit authority governs Commercial actions; partner
responses require an active scoped company membership with `dispatch:manage`.
Internal designation does not confer response authority or auto-acceptance.
The owner has explicitly approved in-place internal confirmation by an active
administrator with existing quote management authority (quotes module plus
`canManageQuotes`, or the existing superadmin wildcard). That separate action
requires the exact current pending direct commitment and a confirmation note;
it rechecks authorization, internal company identity, eligibility, versions,
job hash, expiry and protected obligations under locks. It records the real
administrator, not a fabricated company membership. See
`allocation-final-pricing-walkthrough.md` for the runnable synthetic evidence and
release prerequisites.

Commercial chooses and persists the direct/bidding route separately from price.
The saved preparation draft remains the only customer pricing editor. Price-only
review saves do not invalidate an unchanged partner job; the whitelisted job hash,
not an unrelated checklist/draft version increment, establishes job currentness.
Changing the customer price blocks use of an affected unsent offer until a new
matching revision is prepared. No sent offer or accepted partner terms is rewritten.

Pending/declined/cancelled/expired unaccepted proposals can be replaced in Review.
Accepted terms cannot be cancelled or replaced through these generic controls.
Sent, paid, uncertain-funds or existing operational work requires existing
Commercial/Operations resolution; no automatic fallback cancellation exists.

The partner packet contains a whitelisted job, inventory, requested service IDs,
reviewed access/scope, preliminary low–high range, proposed interval/zone and
separate partner compensation. It excludes customer contact/payment links and
internal finance notes. No provider call or invitation is made on selection.

Prepared offers retain only the internal sourcing commitment ID, not partner
compensation. Both preflight and dispatch revalidate sourcing until successful
delivery. Already-sent financial snapshots/acknowledgment/payment remain valid
even if sourcing later expires. Full verified exact-offer payment still creates
or reuses the established single service, never a sourcing booking.

For sourcing-required quotes, Operations consumes the accepted commitment's
exact start/end instants and named timezone for vehicle searches, roster previews
and the assignment command. Its legacy half-day presets remain only for legacy
quotes. Only vehicles from the selected Mover are offered; a missing, declined,
expired or unreadable sourcing result disables new planning. The rendered ES/EN
paid-handoff fixture covers a 09:00–12:00 Mexico City proposal even when the fleet
profile has a different operating timezone. Database coverage exercises that
nonstandard interval through real paid-service linkage and partner acceptance.

Paid assignment uses the existing vehicle/personnel availability, capacity,
occupation and lock checks and references the exact current commitment. Duplicate
active assignments are rejected. Missing or expired supply stays an Operations
issue without erasing money or falsely claiming fleet readiness. Resource changes
and accepted/paid replacements remain in established protected operations flows.
