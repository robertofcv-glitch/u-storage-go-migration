# Direct pre-sale allocation

Current integrated release packet:
[Shared partner sourcing verification](shared-partner-sourcing-verification.md).
It separates direct-only technical readiness from optional bidding and lists
missing policy, real-account and provider evidence without enabling either path.

See [direct-allocation-evidence.md](direct-allocation-evidence.md) for the
independently disabled launch control, reviewed eligibility, immutable proposal
responses, explicit validity, no-holds boundary, exact-offer gates and linkage
to this existing paid handoff. The sourcing cohort never replaces paid assignment.

# Paid handoff verification

Isolated coverage in `server/services/quoteFinance.db.test.ts` installs the
reviewed handoff guards as well as the finance/final-offer guards. It verifies
one service/intent under duplicate verification and manual recovery, frozen
offer/version/scope/quantity and permitted-file retention, transaction rollback,
no assignment, valid vehicle/crew promotion, released/missing/expired holds,
competing reservations and insufficient capacity. Synthetic notification
transports verify serialized claims, explicit rejection recovery, ambiguous
acceptance and no replay after an outbound pause or mailbox-generation change.

`server/paidHandoff.browser.test.ts` renders the actual quote and service
components with synthetic browser-only responses, including payment evidence,
pending Operations, suppressed/review/failed communication, safe retry and
reciprocal quote/service navigation. It does not claim verification of real
signed-in production sessions or real provider delivery.

# Vehicle availability integration

Fleet and Operations calendar consume the same effective interval resolver as
admin availability search and `proposeAssignment`. Vehicle scheduling is not a
commercial confirmation or cancellation path. The existing paid-service handoff,
canonical capacity checks, crew requirements and reservation identities are
preserved. See `docs/vehicle-availability-contract.md` for precedence, migration,
company isolation and concurrency boundaries. New checks live in
`shared/vehicleAvailability.test.ts`, `server/services/vehicleAvailability.db.test.ts`,
`server/services/vehicleAvailability.migration.test.ts`,
`server/vehicleAvailability.integration.test.ts` and
`server/vehicleAvailability.browser.test.ts`. Provider-controlled fixtures do not
claim a real signed-in production session or authorize schema/outbound activation.

# Quote and dispatch workflow repair evidence

Verified 2026-10-08 in synthetic fixtures. This is not authorization to publish,
change domains, reconnect providers, or perform a production cutover.

## Expected behavior and evidence

The quote stages in `shared/workflowStages.ts` define
`accepted_pending_booking_payment` as the customer-accepted commercial stage.
Legacy `dispatch_planning` and `assignment_pending_partner` normalize to that
stage; they are not new canonical stages. `closed_won` means booking and required
payment are complete. Partner acceptance alone cannot close the opportunity.

The restricted launch runbook requires a persisted eligibility snapshot,
canonical branch identity, and rejection of client-supplied derived eligibility.
It does not forbid reading those server fields to reload a saved draft.

Consequently:

- The old dispatch assertion expecting `assignment_pending_partner` was stale.
  It now requires the exact canonical pending stage and tentative reservation.
- The source-wide wizard assertion falsely treated draft hydration as a write.
  The replacement parses object writes, checks endpoint selector submission,
  and proves that forbidden field writes fail the check. Database tests still
  require server rejection of forged classification.
- Saved branch snapshots hydrate origin/destination selectors and selected
  branch display together, including clearing both for general moves. Create,
  edit, reload and resave are exercised in both storage directions.
- Payment-first and partner-first paths had a real inconsistency. Collection
  confirmation now confirms holds only for an accepted assignment; subsequent
  acceptance with verified/waived/deferred collection sets both `closed_won` and
  the legacy `confirmed` display status. Concurrent updates and admin releases
  use the same quote-scoped transaction lock to avoid contradictory results.

No new product stage, scope expansion, or pricing reset was introduced. No
unresolved product-policy question was needed to repair these failures.

## Verification

All database-writing tests used `scripts/run-isolated-tests.mjs`: fresh local
cluster, separate synthetic database per file, run-marker checks, stripped
workspace credentials, migration safety enabled, and blocked external fetch.
No restored database, backup, live partner or real customer was used.

Commands and results:

- Original two integration files: reproduced both failures before repair.
- Focused run of dispatch, eligibility, service operations, workflow stages,
  storage move context, storage Step 4 journey, assisted draft, availability,
  reservation-provider and dispatch-router tests: **12 files passed**.
- `npm test`: **31 files, 240 tests passed**, zero failures/skips/todos.
- After adding five further terminal collection retry cases, the changed
  `serviceOperations.db.test.ts` was re-run: **37 tests passed**. The other
  files were unchanged since the full-suite run.
- `npm run check`: passed after the final test additions.
- `npm run build`: passed; existing bundle-size/CommonJS `import.meta` warnings
  remain.
- Restarted the existing application workflow once; startup served port 5000
  without errors. A read-only screenshot of
  `/embed/u-storage?partner=u-storage` rendered the restricted public landing
  page with no application errors. It does not verify signed-in or interactive
  wizard rendering.

Coverage includes:

- Vehicle/crew overlap rejection, half-open adjacent windows, wrong-owner and
  stale responses, capacity snapshots, and concurrent crew proposals.
- Two vans plus crew: verified, waived and deferred collection, each with
  partner-first, payment-first and concurrent ordering. Both prerequisites are
  required, and repeated collection updates yield one closed-won history entry.
- Cancelled, rejected, expired, failed and refunded collections release holds,
  detach the old assignment, keep the quote accepted/pending, reset collection
  for a replacement assignment, and confirm the replacement without duplicating
  the booking. Existing expiry, admin release and rejected retry tests pass.
- Canonical branch identity, direction, snapshot/Place ID and endpoint selectors
  survive synthetic create/edit/reload/resave; historical snapshots survive a
  synthetic catalog refresh; finalized context and restricted policy stay locked.
- Controlled availability/provider tests cover unavailable/wrong-branch,
  malformed and expired claims and safe handoff failures; these are not live
  provider verification.

## Safety and limits

Development `MIGRATION_MODE=true` was confirmed through environment configuration.
Original domain/site, authentication, restored customer data, Sonnet 5.5 and its
request parameters were not changed. No messages, payments, real storage
reservations, CRM backlog deliveries or real customer assignments were created.
Payment checks exercised manual collection state, not a live payment gateway.

Authenticated interactive journeys and safe staging publication remain separate
planned work. This evidence does not claim production database parity, live
provider readiness, or signed-in browser verification.
