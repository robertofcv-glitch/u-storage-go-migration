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
