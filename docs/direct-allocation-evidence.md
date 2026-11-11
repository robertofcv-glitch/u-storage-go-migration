# Direct allocation integration

For the shared manual/direct/bidding contract and current limitations, see
[End-to-end availability](end-to-end-availability-assessment.md). The accepted-source
offer gate described here remains current direct behavior. Audited manual
send-before-Mover has its own authority. Confirmed manual services can acquire
real direct sourcing through the protected fulfillment boundary described below.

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

### Exact-window capacity

Commercial's capacity assessment is locked to the proposal's exact start, end and
IANA timezone and the direct-allocation method. There is no invented default
duration, independent assessment editor or generic-availability fallback. The
original requested dates and preferences remain visible. Missing interval,
buffers, canonical load, schedules, staffing, documents, coverage or special
requirements remain actionable unknown/unavailable evidence, not available fleet.

The shared assessor rechecks company/method eligibility, buffered occupation,
calendar exceptions, canonical vehicle capacity and individually resolved licensed
personnel. Commercial receives aggregate load/vehicle/personnel counts and reason
codes, not private resource IDs or the personnel directory. Every assessment is
timestamped, preliminary, uncached and explicitly does not reserve resources.

New direct proposals require a ready assessment under the quote, participation
and company locks. The immutable packet retains the sanitized preliminary result.
External acceptance, internal confirmation and new offer authorization refresh
that evidence; the old packet is never a reusable capacity authorization. Dispatch
checks the exact selected vehicle/personnel group both at proposal and operational
acceptance. The latter excludes only that assignment's own occupation, not other
reservations, and still checks buffers, schedules and safety requirements.

Missing setup asks the release owner to verify reviewed migrations/guards.
Disabled launch asks for separate release review, not an automatic enable action.
No eligible companies asks Operations to review participation. Unknown/conflicting
capacity asks Commercial to review quote load/requirements and Operations to
resolve fleet, staffing, calendars, documents and buffers or assess another window.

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

Pending (including expired unaccepted) proposals must first be explicitly cancelled
with a reason. Declined/cancelled proposals can then be deliberately replaced in Review.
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

## Protected fulfillment of a confirmed manual service

Ordinary `selectDirect` remains Review-only. Its optional, strict `fulfillment`
reference invokes a separate protected contract requiring the current confirmed,
unstarted manual-route service, its exact immutable deferred-Mover offer, the
retained manual approval, unchanged approved job hash, verified full payment and
current delivery evidence. Service and offer IDs must match exactly. Historical
or legacy services without this evidence are not silently upgraded.

The frozen appointment and timezone cannot change through this command. The end
of the proposed service interval, partner compensation, terms and validity must
be explicitly reviewed. The same capacity, eligibility, exact-command retry,
company response/internal confirmation and accepted-obligation protections apply.
Unaccepted failed fulfillment proposals can be cancelled with a reason and
replaced while that protected contract remains current.

The command preserves the customer's manual route, offer and service snapshot.
It creates neither a second service nor a reservation. Operations links the exact
accepted sourcing commitment through the existing assignment flow to the existing
service. Started/cancelled/completed services, active assignments, retained current
rounds and accepted terms cannot be replaced through these controls.

## Focused verification and release prerequisites

Isolated database/browser checks cover direct selection and acceptance, missing
buffers and expired licenses, stale offer authorization, exact retries, deliberate
proposal cancellation, immutable history, protected manual fulfillment and the
same-service dispatch handoff. Rendered ES/EN desktop/mobile checks cover exact
proposal assessment, unknown-capacity blocking and scoped partner responses;
the protected manual fixture covers audited internal confirmation. Real private
customer sessions and live provider delivery are not simulated as production proof.

No production database, launch record, company participation, outbound setting or
resource calendar is activated by this work. Release still requires independently
approved migrations/guards, direct launch evidence, reviewed company participation,
real canonical resources/personnel, schedules, buffers, documents and quote load.
Pre-sale holds and bidding changes remain outside this direct-route implementation.
