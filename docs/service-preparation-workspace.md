# Service preparation workspace

## Entry and scope

The first service stage has one explicit **Pasar a preparación** action. It uses
the current active role's existing Operations-preparation **or** CX-preparation
capability. Quote management, Finance access, role names, and assigned-but-inactive
roles do not substitute for this authority.

Entering preparation does not require payment, completed preparation evidence,
or team approvals. It does not create a payment, customer acceptance, resource
reservation, readiness approval, or physical execution event. A pre-departure
service paused during preparation can resume preparation without first becoming
ready to depart. Cancelled, terminal, and already-executing records are not
reopened by this feature.

## Editable working record

Six saved sections use the Commercial guided-review components:

1. Customer contact.
2. Origin, destination and optional access notes.
3. Inventory and measurements, using the existing editor in draft mode.
4. City-local date/time, then proposed price and currency.
5. Allocation plan and authorized existing resource controls.
6. Optional handoff notes and the existing authorized adjustments/payment tools.

Section checkboxes are explicit review records. Saving does not check a box.
Editing removes that section's review; route/inventory edits also remove the
related price/allocation reviews. Notes are optional. Past dates are accepted;
invalid or timezone-ambiguous timestamps need correction rather than silent
browser-timezone conversion.

The working copy does not rewrite the original quotation, accepted commercial
snapshot, original inventory, payment receipts, or price. A proposed price is
not a ledger amendment. Use the existing price-adjustment, additional-charge and
payment-link controls for actual financial changes. Their own permissions and
provider safety checks still apply. No provider is enabled by this feature.

The first service appointment comes from the confirmed quote's agreed appointment
and city timezone, not from the quote confirmation timestamp, creation time,
requested date or current time. Missing confirmed appointment evidence remains
unknown. Later working-date edits are stored separately from the original.

Material working changes invalidate the relevant later readiness approvals.
Checking a section or adding an optional handoff note is not a material change.
Actual departure, start and completion retain their existing permission,
readiness, order and immutable-evidence protections.

## Storage and rollout

The owner approved one nullable JSONB addition, `service_preparations.working_details`.
It stores the operational sections and explicit reviewer evidence, using existing
preparation versioning, transactional command receipts and service timeline.
`0091_service_working_details.sql` is additive and contains no backfill, grants,
triggers, provider activation or outbound work.

The addition is prepared in development and on the verified private loopback
preview. Production schema changes and publishing remain separately controlled.
Do not add production startup DDL. Reads tolerate the column not being installed:
the original service/reference data stays accessible and new editable commands
explain that setup is missing instead of causing unrelated service reads to fail.

Focused checks: `npm run test:service-preparation` and `npm run check`.
These checks are separate from the Run button.

## Quote, service, customer and conversation links

Quotes and operational services are separate records. `operational_services.quote_id`
is an enforced, unique reference to the originating quote: creating a service
does not create a second sale or payment ledger.

The Services finance view uses that quote ID with the same finance APIs as the
quote screen. Receipts reference the quote and offer revision; additional
charges retain their originating quote/offer, and Toku payment-link records
retain the quote/offer association. Never copy receipts into a parallel service
balance or infer a paid amount from the operational proposed price.

Service customer IDs retain the booked account relationship. The communications
infrastructure resolves the current canonical customer through the linked quote
(account, or explicit lead-customer association), not by matching a typed email,
phone, service working contact or staff owner.

The existing **Actividad e historial** service space already reuses quote activity
and the customer-scoped communications inbox, subject to existing quote and inbox
permissions. The inbox also supports an explicit operational-service scope, which
resolves to that service's quote. Customer-wide history and service-only history
remain distinct scopes. Missing customer links must show an unresolved state,
not fall back to the entire mailbox. A working contact edit never silently
transfers customer identity, receipt ownership or historical conversations.

Quote timelines also read the linked operational service's original timeline
events. They are projected into the same activity history, not copied into quote
log rows. Both screens therefore show the same combined history. A missing service
history source is labelled unavailable without hiding the remaining quote
history; raw working-contact payloads are never returned as timeline details.

Regression coverage verifies that service/quote finance reads return the same
receipts, service/quote inbox scopes resolve the same quote, another customer's
conversations are excluded, and editing the operational contact does not change
the canonical customer.
