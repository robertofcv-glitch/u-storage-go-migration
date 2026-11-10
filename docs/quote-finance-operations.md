# Numbered operational move linkage

The shared confirmation transaction returns one linked USG move; verification
alone remains distinct from manual confirmation. Numbering failure aborts the
commercial milestone and handoff together. See
[numbered moves](numbered-quote-linked-moves.md) for schema/readiness requirements,
historical compatibility and owner verification.

# Paid service handoff

The current-offer ledger is the authority for paid commercial confirmation.
Verified full settlement plus the exact-revision customer acknowledgment commits
Confirmada, the existing unique `operational_services` identity, its agreed
commercial snapshot, reservation outcome and one `service_confirmations` intent
in one transaction. Redirects, declarations/uploads and partner acceptance do
not establish payment. Duplicate verification and the authorized handoff recovery
route reuse that identity; no historical service snapshot is overwritten.

New service snapshots identify the complete frozen offer under
`commercialTerms` (revision, version, amount, currency and original snapshot).
Operational contact, route identities, storage, inventory, access, maneuvers,
time/timezone, ancillary quantities and ready customer-file references accompany
it. Files remain behind the existing authorized quote content endpoint.
Later operational updates must retain the original `commercialTerms`.

Reservation promotion reuses existing company/crew/vehicle lock namespaces,
requires an accepted quote-owned assignment, live matching holds, an appropriate
operating window, canonical capacity, available crews and conflict-free schedules.
Any known inconsistency records `pending_operations`, without inventing a block,
promoting only half the resources or discarding legitimate payment evidence.
Post-payment partner acceptance uses the same validator. The confirmation-time
outcome is retained separately from the current reservation state shown to staff.

Customer communication is a committed outbox intent, dispatched by the existing
payment-maintenance worker after commit through transactional support Gmail.
Its identity is stable across retries. `provider_accepted` means provider
acceptance, not proven inbox delivery. Explicit rejection can be retried by
authorized quote staff (up to eight attempts); unknown acceptance, missing
acceptance identifiers, interrupted claims and accepted/local-write-failed
windows are `review`, never blindly retried. A failure does not reverse payment
or recreate a service. Cancellation or reversal before dispatch suppresses the
queued notice; the existing cancellation/refund ledger remains authoritative.

Migration/dry-run, unavailable outbound release, historical sources and missing
contact/time details produce durable `suppressed` intent, not a successful send.
Dispatch rechecks the approved mailbox generation, environment, cutoff and policy;
later credentials or a new binding cannot release historical intent. No new
transport or WhatsApp template was activated. The message explicitly separates
the paid sale from current vehicle/team assignment.

Rollout requires reviewing the additive `0059_paid_service_handoff.sql` migration
and its immutable-history guards. Only the verified disposable launch-preview
database receives it automatically. Restored source and production remain
unchanged; production schema/outbound activation requires separate approval.

# Quote payment, expiry and closure operations

Only newly reviewed offers with the approved snapshotted policy, an explicit
agreed service instant and an IANA timezone participate in automatic calculations.
Historical funds require reconciliation; no migration infers paid status.

## Confirmation and authority

Customer acknowledgment of the exact current revision and verified receipts
covering its full amount in its currency are required together. Receipt uploads,
opened links, partial payments, waived/deferred collections and partner acceptance
are not payment. Confirmation creates the operational handoff without requiring
a mover. Ordinary quote permissions do not confer finance/supervisor authority.
Only active super-admins currently have that separate authority; no new role grants
or refund approvers are silently provisioned.

## Time and follow-up

### Sent-stage work queue

Etapa actual now contains the sent-offer evidence, exact-revision customer
acknowledgment, effective deadline, ledger amounts/exceptions, deliberate
reminders, call outcomes and pending receipt capture. Finance retains the
deeper ledger, validation and cancellation controls. A failed check is presented
as unavailable, never as an unpaid balance or a successful provider check.

Reminder intents are separate from contact evidence. The additive
`0029_sent_quote_followup.sql` migration must accompany the schema (including
its receipt-source guard); the disposable launch preview installs it only
inside its existing marked synthetic database. No production installation,
provider activation or outbound release is implied.

An email reminder requires the existing approved mailbox and transactional
policy. Queueing is durable; dispatch rechecks the exact sent revision, expiry,
cancellation and **all** recorded funds under the shared quote lock immediately
before transport. Recorded or uncertain funds suppress payment reminders.
Provider acceptance does not mean delivered or read. Interrupted/ambiguous
claims remain blocked, not automatically resent; their stable reminder ID is
the support-mailbox operation identity. There is no automatic reminder campaign.
The history distinguishes queued, accepted, failed, suppressed, ambiguous and
manual-share-only outcomes; Gmail does not provide delivery/read evidence here.

Manual WhatsApp is a browser composer handoff, not a provider send. It never
counts as an evidenced closure attempt. After expiry its message is contact-only
and includes no payment CTA. Staff must separately record actual contact outcome
with distinct evidence for the correct offer revision. A copied/open composer
cannot be recalled: staff must verify the current workspace before sharing.

Receipt capture records source, amount, currency, effective date, reference and
evidence as pending validation (or financial reconciliation for exceptions).
Expiry does not hide received money. Commercial permissions never grant Finance
verification. A Toku declaration is explicitly held for authenticated provider
evidence; neither Finance reconciliation nor a manually entered Toku reference
can turn it into verified settlement. Receipt source is immutable.

Authorized Finance staff can request recovery of an existing stored signed Toku
event. When the local transaction is missing, authenticated provider detail
lookup must correlate it to the quote's immutable session/customer/account
before queuing recovery. Recovery itself never writes a receipt or marks paid:
the existing worker re-fetches authenticated facts and applies its settlement
guards. Missing events require provider webhook replay; list responses cannot
substitute. Migration/activation holds remain in force and a human Toku override
is not implemented.

The successful-send window uses the earlier of send +48 hours or service -24 hours,
and never exceeds the earlier deadline already disclosed in the immutable PDF.
This conservative cap avoids extending terms while waiting for delivery evidence.
Resends do not change it. An urgent deadline or extension needs supervisor
reason/evidence and a renewed reviewed offer, not an edited frozen payment window.
The absolute instant is rendered in the explicit service timezone. Expiry denies
acceptance/checkout immediately, independent of worker timing.

The durable worker is still subject to migration/outbound safety activation gates.
Expiry alone is not customer intent or Lost. Automatic unpaid expiry closure needs
another 24 hours and two distinct evidenced attempts after expiry. Any recorded
funds/uncertainty prevent Lost. Hosted requests that cannot be proved deactivated
stay flagged for external reconciliation; this application does not claim to have
disabled a provider link.

## Cancellation and refunds

Financial cancellations require super-admin approval of the frozen request-time
calculation. Within 48 hours before service the refund is zero; otherwise the
first 24 hours after full verification return paid less actual evidenced fees,
and later eligibility is 50% of quote total less those fees. Already-returned funds
and outstanding approved refunds reduce remaining availability. Taxes are
itemized from the frozen offer; no separate unsupported tax adjustment is invented.

Partial, duplicate, wrong-currency, late or otherwise unresolved receipts do not
receive an invented refund rate. Their cancellation can be approved with funds
and evidence preserved and eligibility explicitly pending individual finance
review. Started/finished services require a separately approved claims process.
Operational holds are released, assignments cancelled and services retained as
cancelled; the opportunity never resets into an unpaid booking.

Refund records distinguish approved/pending, processing, succeeded and failed.
No action here charges or refunds a provider. External outcomes require authorized
staff, a reference and evidence. Failed attempts release reserved refund budget,
but never erase the failure history. Non-failed attempts cannot exceed the
snapshotted refundable receipts.

## Migration and verification

The additive finance migration must accompany the ORM tables because the ORM
export does not install financial triggers. Automatic installation is limited
to the marked, loopback-only disposable launch preview. Source/production
migrations and live financial activation remain separately approval-gated.

Use `node scripts/run-isolated-tests.mjs shared/quoteFinance.test.ts
server/services/quoteFinance.db.test.ts server/services/finalOffers.db.test.ts
server/services/serviceOperations.db.test.ts server/services/quoteLifecycle.db.test.ts
server/services/dispatchService.integration.test.ts` for disposable financial
fixtures. Browser-only fixtures are in `scripts/test-quote-finance-ui.mjs` and
`scripts/test-final-offer-ui.mjs`; neither signs in or sends business API traffic.
