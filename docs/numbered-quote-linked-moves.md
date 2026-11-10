# Quote-linked moves: identity, accepted data and release verification

## Contract and source audit

An operational service is the actual move. Its UUID is still the database and
route identity; `USG-000001` is its independent persisted reference. A quote is
the sales opportunity, not the move folio. One quote links to at most one move.
“Cerrada – Programada” means verified booking, **not** an agreed appointment or
reserved Mover, vehicle or personnel. Performance and cancellation remain under
their existing guarded commands.

Creation callers were traced with references, not by names:

| Path | Disposition |
| --- | --- |
| `quoteFinance.confirmQuoteFromLedger` → `ensureAcceptedServiceTx` | Sole new move handoff, inside the existing quote-locked confirmation transaction. Explicit manual confirmation and eligible authenticated-provider evidence retain the shared guards. |
| `recordCustomerDecision` | Exact-revision acknowledgment stays. Provider-ledger recovery delegates to the shared confirmation contract. The old snapshot-free acceptance → service creation branch is retired. Acceptance alone creates no move. |
| `handoffAcceptedQuote` / existing POST handoff URL | Retained recovery URL. Snapshot-backed recovery delegates to shared confirmation. For snapshot-free history it can return an already-linked service, but cannot manufacture a historical move. |
| `getPaidHandoff`, list/detail GETs, Programada rendering | Read only, never create/number services or issue messages. |
| `linkAssignmentToService`, dispatch reassignment | Retained mutable assignment linkage, not service creation. |
| Existing collection/recovery routes | Retained for historical collection evidence. No replacement payment ledger or competing confirmation button was added. |
| Catalog `services`, ancillary services, fleet reservations | Separate entities, untouched. |

### Accepted source mapping

New offers capture the following values before customer acceptance. Handoff uses
that exact frozen offer, not a spread of a later live quote. Historical missing
fields remain missing/null; historical artifacts are not regenerated.

| Move data | Accepted source / separate authority |
| --- | --- |
| Contact name, email, phone | `offer.snapshot.quote.contactName/contactEmail/contactPhone` → move `contact`. No profile fallback for missing accepted contact. |
| Customer/company relationships | New offers freeze `quote.userId/companyId`; older offers without these retain explicitly labeled confirmation-time relationships. Service relational IDs continue to support authorized navigation. |
| Route and endpoint identities | Accepted quote addresses, Google place IDs and from/to branch IDs → `addresses` and `endpointIdentities`; storage branch identities remain in `storage`. |
| Access, maneuvers, agreed hours, special requirements | Accepted `details`, retained unchanged, with original offer also present. |
| Inventory and quantities | Accepted `inventory`. Missing legacy inventory is not substituted with current inventory. |
| Storage/bodega scope | Accepted quote `storage*` fields, `storageOption`, `serviceMode`; unit/branch snapshots remain in the original accepted offer. |
| Additional services and quantities | Accepted `services`, `addOns`, `ancillaryBreakdown` including item lines; no current catalog name/price lookup. |
| Notes | Accepted `quote.clientNotes`. Staff operational notes remain their existing separate records. |
| Authorized attachment references | New offers freeze ready attachment IDs, filenames, MIME types and sizes. Handoff copies those references only. Later uploads are not retroactively agreed attachments. Older offers report `unknown_in_accepted_offer`; underlying file access still uses existing quote authorization. |
| Price/currency/revision | Exact offer row `amount/currency/id/version` in immutable `commercialTerms`; collection starts from that same amount/currency, not a later live price. |
| Agreed date/timezone/city context | Accepted `agreedServiceStart/serviceTimezone/appointmentContext`. Missing appointment stays pending. Requested days/availability are retained but are not appointments. |
| Original scope and price | Entire accepted offer in `commercialTerms.snapshot`, protected against updates. Ordinary profile, quote and catalog edits do not rewrite it. |
| Current contact | Explicitly labeled account/current quote panel, not accepted scope. |
| Current Mover, vehicles, personnel/readiness | Existing current dispatch links and guarded preparation, separately labeled; resource links alone do not prove reservations. |
| Approved amendments | Existing `getQuoteAdjustments` identities, customer approval/delivery and settlement evidence. Settled amendments are shown separately. Settlement does not automatically apply operational scope changes; no new amendment workflow or authority is introduced. |

`snapshot.source` records whether attachment scope was available and identifies
accepted-offer scope versus confirmation-time relationships. Accepted commercial
terms remain identifiable even where an older operational snapshot contains
later operational values. Unknown legacy contact/scope is not fabricated.

### Identity and recovery guarantees

- Database sequence allocation is shared by concurrent requests/processes, not
  row counts or max-plus-one. At least six digits are retained, with growth beyond
  999999. Transaction rollback can consume a number; gaps are expected.
- The number is immutable. UUID and originating quote cannot be relinked by an
  update. Deleting a row cannot rewind the sequence. Only a trusted database
  owner could deliberately reset it; the application insert role need not have
  sequence `UPDATE`/`setval` privileges.
- A target with no allocated numbers and a fresh sequence starts at USG-000001.
  Repeat installation never rewinds an advanced sequence. Existing valid numbers
  are used solely to advance a lagging imported sequence, never to allocate from
  counts or derive the next number at request time.
- The shared quote lock and unique quote constraint preserve one service,
  collection, booking-created timeline entry and confirmation intent. The manual
  response includes the same service UUID/number on retries. Creation failure
  aborts the same transaction as the commercial confirmation.
- Existing outbound payloads and intent keys are unchanged. This change does not
  replay, regenerate or renumber notifications, and does not change provider
  activation, payment eligibility, exact-revision acknowledgment or sales credit.
- Servicios no longer filters out a move because the quote's later commercial
  label changed. Canonical preparing, ready, performed and closed filters coexist
  with explicit legacy filters; none of them commands a stage.
- Partner jobs project only the service reference and their existing allowed
  operational subset. No quote prices, full offer, staff notes or new quote
  reference are added to partner responses. Sourcing proposals remain proposals.

## Schema rollout prerequisites — not performed in production

1. Review the additive schema diff: nullable unique `service_number` only. Do not
   rename/delete existing tables, reset sequences or assign historical numbers.
2. A separately approved trusted schema operator must install
   `migrations/0081_operational_service_numbers.sql` **in one transaction**, on the
   intended target, before enabling new confirmations in this code. It creates
   the sequence and a narrowly scoped SECURITY DEFINER trigger with fixed search
   path and no public callable function grant. The function owner must own/have
   access to the sequence. Application roles retain ordinary table permissions
   and do not need direct sequence update privileges.
3. The supported approved development migration runner automatically discovers
   this file in sorted migration order. The isolated test runner and private
   launch-preview preparation install it explicitly. No production startup
   installer, production connection runner or automatic historical backfill is
   added. Publish's ORM table diff alone is **not** proof the custom sequence and
   trigger were installed.
4. Keep all prior commercial/paid-handoff/execution and amendment guard migrations
   at their reviewed versions. Table/column presence is not proof of their SQL
   guards. A missing numbering trigger blocks new move creation and rolls back
   confirmation rather than confirming an unlinked quote.
5. Restart the app after the approved release. Use the read-only Servicios
   compatibility status and the acceptance clicks below. No SQL is required of
   the owner. If installation is unavailable, stop and obtain operator approval;
   republishing unchanged code does not install missing custom SQL objects.

## Read-only historical compatibility summary

Servicios shows the count of retained services without numbers and whether new
numbering is installed. The authorized, no-store
`GET /api/admin/services/numbering-compatibility` returns aggregate `total`,
`numbered`, `historical_unnumbered`, `installed`, `sequence_installed` and
`automaticHistoricalAssignment: false`. It exposes no contact information and
never advances a sequence or writes history. An unavailable summary is reported
as unavailable, not as zero historical services.

Historical list/detail and partner jobs show an explicit historical/no-service-
number fallback, never a quote number or shortened UUID pretending to be a move
folio. An optional historical assignment requires a separate target-specific
approval, reviewed cohort, preservation of already-issued numbers and immutable
history. No assignment/backfill command is included here.

## Owner's republish-and-click acceptance checklist

After a separately approved schema rollout and republish:

1. Sign in with existing authorized staff access. Open **Servicios**. Check the
   historical count/numbering status; it should not claim historical assignment.
2. Open an eligible **Enviada** quote with an acknowledged exact revision. Record
   and verify its real payment through the existing approved process. Verification
   alone must not perform the manual confirmation command.
3. Choose the existing **Confirmar y pasar a Cerrada** action. Expect
   **Cerrada – Programada**, one linked USG move, and explicit pending appointment
   or assignment where those have not been agreed.
4. Open the handoff's numbered service link. Confirm the same USG reference, the
   separately linked quote, original accepted price/scope/revision, and separately
   labeled current contact, Mover, resources and readiness.
5. Return to the quote, refresh and repeat the confirmation only as an authorized
   retry. The same service UUID/USG reference must return; no second service or
   collection/notification intent should appear.
6. In Servicios search the USG reference, then the originating quote reference.
   Both should find the same move. Click through from Operations and Customer
   Care and back; the workspace context should remain.
7. Through existing authorized operational commands, verify an approved completed
   or cancelled test move remains discoverable using its true lifecycle filter.
   Do not perform a live cancellation, refund or stage command just for this
   checklist without separate approval.
8. With an authorized assigned Mover session, check its actual job displays the
   same USG reference, no customer pricing/full commercial terms/staff notes, and
   no newly manufactured move for an unconfirmed sourcing proposal.
9. Check a retained unnumbered historical service: the explicit fallback should
   remain after refresh; opening it must not assign a number.
10. Confirm current approved amendments remain separate from the original
    agreement and do not change the move number.

## Verification boundaries

Repeat the focused checks with `npm run check` and
`npm run test:numbered-moves`. The latter holds the existing browser-validation
lock and runs each file against a fresh synthetic database.

Automated checks use disposable synthetic databases and preview/test outbound
pause. Numbering checks cover independent processes, simultaneous inserts,
rollback gaps, repeated installation/reconnection, immutable numbers, growth and
insert-only role permissions. Existing confirmation, finance, execution, partner
authorization/privacy and browser handoff suites exercise their real contracts.
The task's code/schema verification does not establish a production installation,
real provider delivery, real payment or authenticated published-session result.
No such production actions are authorized or performed by this work.
