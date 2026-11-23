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
3. Inventory, Clara and measurements, using the Commercial conversation and category editor on one operational draft.
4. **Fecha y hora**: agreed quote appointment and editable working appointment, with city/timezone already filled and readonly.
5. **Asignación**: recorded allocation schedule/status, vehicle/crew tools and existing authorized resource controls.
6. **Ajustes y pagos**: proposed price/currency, range calculation, linked quote finances, additional-charge/payment-link tools and existing authorized readiness/continuation controls.

Optional legacy handoff notes remain separately accessible, not an extra required
guided step. A pending partner commitment is labelled as recorded/pending, never
as a confirmed Operations assignment.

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

### Inventory and price-range previews

The inventory section shows article quantities, estimated weight/volume, category
editing and the existing large-item/truck-size explanations. Category estimates
remain estimates; unknown categories do not become zero load. Complete staff
measurements can increase operational volume or fill missing volume, but never
shrink a category estimate. Truck-catalog comparisons do not promise local
availability, resource fit or reservations.

Clara proposes changes to this same draft. Nothing is saved until **Guardar
sección**; the original quote and accepted inventory stay intact. Conversation
requests use the existing preparation permissions and version, with authorization
and state checked again after the provider responds. Existing AI configuration
and metered budgets still apply. Clara or catalog failures do not prevent manual
inventory editing and saving.

**Ajustes y pagos** includes an explicit **Recalcular rango** action using saved
operational inputs, verified local-city rates and the same calculation function
as Commercial. This is a read-only preview, not an amended quotation, new charge
or payment request. Route, inventory, appointment or price edits clear the preview. Unknown or
nonlocal city pricing is explained without preventing section saves/reviews;
no country/default rate is silently substituted. Actual amendments and payment
links continue through **Ajustes y pagos** with their existing permissions.

The first service appointment comes from the confirmed quote's agreed appointment
and city timezone, not from the quote confirmation timestamp, creation time,
requested date or current time. Missing confirmed appointment evidence remains
unknown. Later working-date edits are stored separately from the original.
Accepted pickup city/timezone context is retained. When older records lack that
context, the current owner-approved default is Ciudad de México /
America/Mexico_City; no appointment instant is invented. Existing known city
context is not overwritten. Neither the city nor timezone needs manual re-entry.

Existing combined date/price records are normalized on read without a database
backfill. Saved operational dates and the original combined review evidence are
retained. `appointment` is the current working schedule; date aliases in `price`
support older clients. New financial saves send only price/currency and cannot
replay an unsaved appointment. Changing an appointment invalidates the affected
allocation/price reviews and the preparation completion; changing only the
proposed money does not silently change or uncheck the appointment.

The final finance refresh reloads platform financial state through the existing
quote-finance API. It does not activate Toku, invoke a provider reconciliation
operation, fabricate paid status or authorize a charge.

The six saved subsection reviews are the sole preparation checklist. The existing
Operations or CX preparation capability authorizes `complete_preparation`, which
records a real actor, active role, timestamp and fingerprint in the working
record, plus the ordinary receipt and timeline. No extra evidence reference,
payment, assignment or optional note is required to finish this administrative
review. No Operations/CX approval is fabricated. Archived legacy evidence remains
intact; old approval commands cannot finalize a working-copy preparation.

Material working edits retire the completion and clear the affected reviews.
Repeatedly checking an already-reviewed unchanged subsection or adding an optional
handoff note does not retire it. SQL JSONB key order cannot invalidate its fingerprint.
Actual departure, start and completion retain their existing permission,
readiness, order and immutable-evidence protections.

## Storage and rollout

`0092_service_subsection_completion.sql` replaces the existing physical-completion
guard definition to recognize explicit subsection completion while preserving
real legacy departure evidence. It adds no table/column and performs no backfill,
grant or approval fabrication. Tests and the marker-verified private preview
install it. The owner subsequently approved a one-purpose production-startup
installer so the next Publish can apply this rule without manual SQL. The release
packages both reviewed definitions; startup accepts only the exact predecessor
or the already-current definition and verifies the existing enabled trigger and
required schema. It replaces only this function, in one bounded transaction,
without replaying either migration. Concurrent/repeated starts are safe. Unknown
definitions or missing prerequisites abort the installation and production
startup, rather than serving incompatible completion commands. No rows, grants,
other functions or triggers are changed. Later starts verify without repeating
the replacement. This approval is not permission to publish automatically.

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
