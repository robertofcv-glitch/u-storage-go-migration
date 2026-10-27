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

Both API aliases use authenticated staff and the active Sales/quotes workspace
access, followed by the same original-creator-or-superadmin policy. Neither
`canManageQuotes` nor follow-up assignment grants discard authority:

- `POST /api/admin/assisted-quotes/drafts/:id/discard`
- `POST /api/admin/quotes/assisted/drafts/:id/discard`
- Required body: `{ "confirm": true }`, no extra fields.

“Own” means `created_by_admin_id`, the immutable original assisted creator.
There is no fallback to acting employee, customer, follow-up owner or an inferred
creator when evidence is missing. A real superadmin (authoritative wildcard,
not a role string or client flag) may discard any individually eligible draft.
All ordinary staff still need Sales workspace access; no extra quote-management
grant is required. The service repeats authorization under the parent-row lock,
**before returning an existing closure**, so an unauthorized retry cannot read
another person's closure. Actor identity comes only from the authenticated caller.

The draft-list response supplies authoritative **per-card**
`drafts[].discard.allowed` and global infrastructure `discard.available` /
`discard.reason` values. Global `discard.allowed` is only a compatibility summary,
never used to authorize cards. Reasons distinguish `schema_unavailable`,
`approval_required` and `writer_unavailable`. The card shows separate native buttons for resume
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

## Approved local preview activation

The owner explicitly approved installing the protections and enabling discard
in the identified development preview. Its URL matched the current workspace's
preview domain. The running `dev:launch` workflow selects a marker-verified,
loopback launch database on port 55439; it does **not** use the inherited
workspace/source connection. Its backend started after the relevant source
files were saved. An unauthenticated draft-list request returned 401, so no
signed-in list response or customer record was inspected.

SELECT-only catalog inspection of that actual local target found 33 blockers:
the closure table/columns, keys/references/nullability, and all 27 guards were
missing. All required quote and audit columns were already present. The target
had 21 relevant child tables and both history tables installed. The reviewed
migrations install five functions and 27 triggers. These are additive safeguards,
not a historical data repair.

After the explicit approval, the bounded local release command was:

```sh
node scripts/activate-preview-assisted-discard.mjs \
  --approve-preview-schema --approve-preview-discard
```

It verifies dataset/rehearsal/manifest agreement and the database setup marker,
connects only to the explicit loopback preview, and applies only migrations
0022 and 0026 together with a 2-second lock timeout and 15-second statement
timeout. No general runner or ORM push is used. Operation approval is recorded
separately in an ignored, credential-free private receipt bound to the prepared
dataset and manifest. The launcher loads that receipt on restart; it neither
installs discard schema on startup nor inherits approval from another target.
A replacement dataset requires its own approval.

Fresh-launch requests now require independent discard approval too; previously
that mode bypassed the approval check. Both API aliases and the direct service
readiness check fail closed when approval is absent. Existing-platform requests
still use the request-only dedicated writer, with the general pool read-only.

After activation and one workflow restart, SELECT-only inspection reported
`schemaReady=true`, no blockers, operation approval present, writer writable,
and `discardAvailable=true`. The local fresh-launch general pool was already
writable before this work and was not changed. That must not be confused with
the intentionally read-only source/general pool in existing-platform mode.
No source/production database, outbound, payment or worker settings were changed.

Focused isolated server tests cover both aliases, original creator versus
follow-up owner/other staff, superadmin, independent approval in both deployment
modes, submitted/committed denial, exactly one retained closure event on retry,
stale sessions and concurrent writers. Rendered desktop/mobile tests cover
Spanish/English confirmation, errors, disabled infrastructure, success and list
refresh. Their current sales-results fixture was updated to match the current
dashboard contract. No synthetic or customer records were created/discarded on
the approved preview; all mutation tests used disposable isolated databases.
The signed-in preview UI was not verified because no authorized browser session
was available. Production activation remains separate and unapproved.

## Production rollout prerequisites — not executed on production

1. Inspect the intended target **read-only before activation**. From an authorized
   environment configured to that target, run
   `npx tsx scripts/inspect-assisted-discard.ts`. This executes SELECT only,
   reports missing columns, closure keys/references/nullability and missing or
   disabled triggers, and shows the general connection's writable state.
   It does not initialize routes, install migrations or enable a writer.
   Do not copy a production connection secret into this workspace.
2. Review `migrations/0022_assisted_draft_closure.sql` and then
   `migrations/0026_assisted_discard_creator.sql` against the target
   schema. It assumes existing assisted quote columns, the current quote-row
   shape (including already-reviewed commercial compatibility columns), and
   `quote_activity_log`. It does **not** require installing the full commercial,
   finance or TOKU migrations, and performs no business-data backfill.
   The second migration freezes original assisted creator/acting employee/origin,
   including missing creator evidence. It also adds the closure references if
   an ORM-created table omitted them; invalid history causes validation to fail
   rather than being deleted or backfilled.
3. Obtain separate owner approval for any target-schema changes. Apply these
   two migrations in order **within one transaction**, using an approved target
   release process with short lock/statement timeouts; do not run
   the general migration runner against production or disable its safeguards.
   ORM export/push alone omits these functions and triggers.
4. Re-run read-only inspection. Verify the closure table, unique key, actor/quote references, audit trigger,
   quote guard, history guards and guards for every installed relevant
   quote-linked child table. Reapply/review the migration when optional
   commitment tables are installed later; readiness refuses known installed
   tables with missing guards.
   The original-creator guard is mandatory independently of the full commercial
   migration. Review function bodies against these exact source migrations as
   part of approval; presence checks are not a source-integrity attestation.
5. Separately approve the **operation**, setting
   `ASSISTED_DISCARD_APPROVAL=owned-assisted-draft-discard-v1` in the target's
   configuration through the approved environment/release process.
   This flag is **not** schema approval and executes no migration.
   `QUOTE_SAVING_REPAIR_APPROVAL` alone cannot authorize discard; discard approval
   cannot authorize quote saving. Neither flag enables global writes.
   Fresh-launch mode also requires explicit operation approval; it does not
   authorize discard merely by having a writable connection.
   In `CLERK_ACCOUNT_MODE=existing-platform`, outside fresh-launch mode,
   only the two exact discard POST aliases enter a dedicated writer context,
   after staff access, original-creator/superadmin authorization and confirmation.
   The service then verifies guards and connection writability within its
   transaction. List GET requests inspect the schema on the general connection
   and probe the approved writer with SELECT only, without granting a scope.
   The scope is revoked on response finish/close, including detached work.
   Removing the flag disables the operation immediately without removing history.
6. Keep the general connection read-only, `MIGRATION_MODE` and all payment,
   outbound, worker and unrelated admin mutation guards unchanged.
7. Check actual eligible staff and denied-role journeys after approved rollout.
   Confirm a synthetic staff draft disappears from pending work, retains one
   history event and cannot be resumed from another signed-in session.

Missing table/guards, missing independent operation approval, or a read-only
writer makes discard unavailable without
preventing ordinary quote visibility. Closed records remain filtered when the
closure table exists, even if some guard later becomes unavailable. Unexpected
database errors are not silently treated as empty pending work.

The closure table is classified as historical, excluded from clean-launch
exports. Permanent cleanup remains the separate superadmin preview/confirmation
workflow; no authorization or preview logic there was changed. Its existing
unknown-reference policy safely blocks purging retained closure references.

## Isolated evidence, not production verification

### Read-only observations on 2026-10-24

- The configured **workspace** database was inspected, not mutated. Its general
  connection reported read-only. The closure table/columns, primary key,
  references, and closure/quote/child/history guards were absent, as was the new
  original-creator guard. Required quote compatibility columns were present.
  Therefore write scope alone cannot repair this target.
- Production configuration inspection reported `CLERK_ACCOUNT_MODE=existing-platform`,
  an existing quote-saving approval, `MIGRATION_MODE=true`, and no separate
  discard approval. A production read-only schema query was attempted but the
  platform refused access because it required an authenticated user.
  **Actual production schema blockers remain unverified.** Do not substitute
  workspace or isolated fixtures for that evidence.
- No production schema activation, closure, real Clerk-session discard,
  outbound action or publication was performed. Production schema inspection
  and owner-approved narrow activation must precede the already-planned
  signed-in rollout verification.
- The normal preview workflow could not start because its private setup-only
  prepared dataset was unavailable; its safety gate refused to use the restored
  source. The live preview screenshot therefore could not be captured.
  Signed-in UI verification here was limited to the rendered synthetic browser
  fixtures, not a real provider session. No launch safety gate was bypassed.

New server and browser tests use disposable PostgreSQL, synthetic accounts and
controlled Clerk assertions. External fetches are blocked by the test runner.
Browser tests render actual `AdminQuotes`, the draft-card component and
`AdminAssistedQuote`; API responses in those browser tests are synthetic. The
server tests independently exercise the real route registration and guards.

Covered: creator without management grant versus reassigned follow-up owner,
other salesperson, ordinary quote manager, denied caller and real superadmin;
missing creator evidence; unauthorized retries after closure; immutable creator;
independently approved request writer with read-only general connection and
quote-saving disabled; scope expiry and unchanged outbound protections;
both aliases; authenticated allowed/denied roles; required confirmation;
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
node scripts/run-isolated-tests.mjs server/assistedDiscardScoped.integration.test.ts server/assistedQuoteStart.integration.test.ts server/quotePersistenceRepair.integration.test.ts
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
