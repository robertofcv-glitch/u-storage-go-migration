# Retained assisted-draft discard

## Contract

Discard closes pending assisted work, not the commercial opportunity. The quote
stays partial, with its existing commercial and operational statuses unchanged.
Customer association, inventory, creator, acting employee, follow-up owner and
historical events remain intact. There is no undo or permanent-delete action.

The separate `assisted_draft_closures` record stores the quote ID, database
timestamp and real caller ID. Its primary key makes closure unique. The insert
trigger records one `assisted_draft_discarded` activity event in the same
transaction. Repeated authenticated confirmations return the original closure,
including after an uncertain/lost response. No quote-created, submitted,
commercial cancellation or loss event is emitted.

Both API aliases use the same authenticated staff, quote module, assisted-sales
capability and `canManageQuotes` guards:

- `POST /api/admin/assisted-quotes/drafts/:id/discard`
- `POST /api/admin/quotes/assisted/drafts/:id/discard`
- Required body: `{ "confirm": true }`, no extra fields.

The draft-list response supplies authoritative `discard.allowed` and
`discard.available` values. The card shows separate native buttons for resume
and discard, a localized identified confirmation, busy state, success and an
explicit retry/check-status error. Success invalidates affected lists; all
remaining drafts are fetched, so the six-card preview replenishes.

## Concurrency and retained history

Discard, assisted saves, resume and finalization lock the same quote row.
Assisted multi-write saves and submission events now share a transaction through
request-local transaction context; storage helpers reuse it, with nested
transactions using savepoints. This does not select a privileged pool or create
a quote-saving write scope.

Database guards reject updates to closed quotes and changes/relinking to their
inventory, scope and quote-linked financial/operational commitments. Child
writes lock the parent too, so commitment creation and discard cannot both win.
Existing activity/status history and the closure record cannot be rewritten or
deleted. Eligibility rejects public/submitted quotes, prior submission events,
offers, finance/operational records, bidding/assignment milestones and storage
reservation commitments. Valid partial estimates and unsent inventory remain
retained draft data, not evidence of submission.

Closed drafts are excluded from assisted pending lists, admin Quotes, client
lists/dashboard pending counts and the legacy analytics projections. Assisted
started/submitted/follow-up history remains historical; the commercial funnel
continues to exclude partial drafts. No email, payment, CRM or dispatch action is
called by discard.

Draft retrieval/resume/save/finalize aliases return
`410 ASSISTED_DRAFT_DISCARDED`; the wizard renders an explicit retained-history
message and Quotes button instead of a new-customer form. Old links to the
regular admin quote-detail route show the same explicit closed-draft state
without exposing its edit controls. Database guards also
protect reachable generic/legacy mutation routes and stale wizard autosaves.

## Production rollout prerequisites — NOT executed here

1. Review only `migrations/0022_assisted_draft_closure.sql` against the target
   schema. It assumes existing assisted quote columns, the current quote-row
   shape (including already-reviewed commercial compatibility columns), and
   `quote_activity_log`. It does **not** require installing the full commercial,
   finance or TOKU migrations, and performs no business-data backfill.
2. Obtain separate owner approval for any target-schema changes. Apply this
   migration transactionally through an approved release process; do not run
   the general migration runner against production or disable its safeguards.
   ORM export/push alone omits these functions and triggers.
3. Verify the closure table, unique key, actor/quote references, audit trigger,
   quote guard, history guards and guards for every installed relevant
   quote-linked child table. Reapply/review the migration when optional
   commitment tables are installed later; readiness refuses known installed
   tables with missing guards.
4. Verify write authorization independently. A read-only application connection
   keeps `discard.available=false`, even if the schema is installed. This work
   does not enable assisted writes in an existing-platform read-only deployment,
   change the quote-saving allowlist, enable outbound workers or approve cutover.
5. Check actual eligible staff and denied-role journeys after approved rollout.
   Confirm a synthetic staff draft disappears from pending work, retains one
   history event and cannot be resumed from another signed-in session.

Missing table/guards or read-only mode makes discard unavailable without
preventing ordinary quote visibility. Closed records remain filtered when the
closure table exists, even if some guard later becomes unavailable. Unexpected
database errors are not silently treated as empty pending work.

The closure table is classified as historical, excluded from clean-launch
exports. Permanent cleanup remains the separate superadmin preview/confirmation
workflow; no authorization or preview logic there was changed. Its existing
unknown-reference policy safely blocks purging retained closure references.

## Isolated evidence, not production verification

New server and browser tests use disposable PostgreSQL, synthetic accounts and
controlled Clerk assertions. External fetches are blocked by the test runner.
Browser tests render actual `AdminQuotes`, the draft-card component and
`AdminAssistedQuote`; API responses in those browser tests are synthetic. The
server tests independently exercise the real route registration and guards.

Covered: both aliases; authenticated allowed/denied roles; required confirmation;
missing table/guards and read-only readiness; duplicate confirmations and one
audit event; exact retained quote/customer/inventory/provenance; no outbound
records; stale reads/resume/edit/finalize and generic updates; child relinking;
financial/operational ineligibility; discard/finalize and commitment races;
multi-write rollback; coexistence with commercial triggers; normal save/submit
and submission retry; bilingual desktop/mobile keyboard dialogs; cancel,
busy/double-click prevention, failure/retry, six-card replenishment, reload and
second-session persistence, explicit discarded direct entry.

Verification commands:

```text
node scripts/run-isolated-tests.mjs server/assistedDraftClosure.integration.test.ts server/assistedDraftClosure.browser.test.ts server/services/assistedQuote.test.ts server/quoteWorkspaces.browser.test.ts server/adminQuoteVisibility.integration.test.ts server/services/quoteLifecycle.db.test.ts server/quoteLifecycleCompatibility.db.test.ts server/services/quoteFunnel.test.ts
npm run check
npm run build
```

Additional safeguard regression:
`node scripts/run-isolated-tests.mjs server/quotePersistenceRepair.integration.test.ts`
passed, including the check that admin/finance/worker requests do not inherit the
narrow public quote-saving write scope.

The new isolated route/browser checks, assisted payload tests, existing
quote-workspace/lifecycle/visibility/funnel regressions, TypeScript check and
production build passed. The build retains the existing bundle-size and
`productionSeed.ts` CommonJS `import.meta` warnings. Preview startup was clean;
the unauthenticated preview screenshot correctly showed sign-in, not staff
contents. Signed-in interface evidence comes from controlled browser fixtures,
not a real Clerk production session.

The required reverse-logo and QR-truck runtime assets were restored byte-for-byte
from their historical versions after the completion check detected their absence.
Both preview asset URLs return HTTP 200, and there are no deletions in the final
diff. `npm run check:brand` no longer reports missing assets; it still fails on
the pre-existing `#502864` usage in the unchanged
`client/src/components/ui/address-autocomplete.tsx`. That unrelated color issue
was not altered as part of draft discard.

No production migration, record mutation, publication or real-provider email,
payment or operational test is included in this evidence.
