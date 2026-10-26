# Permanent Nueva classification for existing quotes

## Owner-approved scope

The owner selected **permanently save Nueva on eligible existing quotes**.
This extends the display-only classification work to a data-only backfill.
It does not authorize installing unapproved commercial/financial schema,
publishing, activating outbound/payment services, resetting data or bypassing
evidence checks.

**Actual execution status: not applied to live records.** On 2026-10-26 the
managed production read-only catalog confirmed all 88 missing evidence columns,
7 missing required functions and 20 missing/disabled required triggers. Aggregate
inspection found 6 total quotes and 3 submitted quotes with missing/invalid saved
stage. Those **3 are unresolved, not verified backfill candidates**: eligibility
cannot be established while the evidence schema is missing.

Resolve the separately approved compatibility rollout in
`commercial-evidence-compatibility.md` before preparing any live backfill.
No production credentials or alternate database connection were obtained.

## Eligibility and preservation

Only an active superadmin may prepare/approve the batch. Preparation:

- Runs in a repeatable-read, read-only transaction on explicitly selected IDs.
- Requires the reviewed database guard functions and enabled triggers.
- Reads authoritative evidence with the same application evidence reader and
  classifier; any failed read aborts preparation.
- Requires unresolved submitted classification **and** the database's existing
  `quote_unresolved_initialization_allowed` predicate to allow initialization.
- Excludes drafts and verified stages, confirmed history, linked services,
  frozen/sent offers, receipts, outcome/cancellation and financial uncertainty.
- Returns excluded identifiers/reason codes separately; no customer contacts,
  notes, addresses, offer snapshots or payment details appear in the review file.

Execution changes **only** `commercial_stage` to `submitted_new` (Nueva) and
allows the existing guard to advance `commercial_version`. It keeps all other
quote fields unchanged, including original workflow labels, both creation and
update timestamps at full PostgreSQL precision, creator/employee attribution,
follow-up ownership, sent/confirmed milestones and financial/service links.
It does not claim review, send an offer, mark paid, create a service or assign
a new sales/submission date.

The database appends its normal audit and a
`commercial.classification_initialized` activity carrying the exact initialized
revision and backfill digest. Existing attribution and funnel consumers exclude
that revision as a new submission; the actor cannot earn submission credit,
including when they are the original creator.

## Read-only preparation and explicit handoff

The operator must first confirm the intended **primary target/environment** and
the selected historical quote IDs through the approved database access process.
The existing production read-only replica is useful for diagnostics but is not
automatically the primary writer target. A matching database name alone is not
proof of the environment. Compare deployment/database inventory, server catalog
fingerprint and the reviewed row snapshot; never copy source data to achieve a
match.

On the approved target's existing configured connection:

```sh
node --import tsx scripts/prepare-quote-classification-backfill.ts ACTOR_ID QUOTE_ID [QUOTE_ID ...]
```

There is no URL argument, production credential discovery, schema installation,
or execution mode. The script always prepares in a **read-only transaction**.
The operator, not the script, is responsible for selecting the approved
configured connection. It handles at most 100 explicitly selected records per
batch; repeat the review process for additional batches.

Outputs are private/ignored and owner-readable only:

- `.migration-private/quote-classification-backfill/review.json`
- `.migration-private/quote-classification-backfill/review.sql`

Every attempt first invalidates previous review files. A failed or zero-eligible
preview must not leave an old executable batch looking like a current result.
Console output gives counts only. Never commit or publicly attach real review
files.

Review the target, exact candidate IDs, excluded IDs, expected row versions,
row/guard fingerprints and digest. General approval of a backfill is not
approval of an unseen candidate list or an unknown database.

The SQL is a **single data-only atomic DO statement**, locked by
`owner_approval := 'NOT_APPROVED'`. Only after approving the exact target and
candidate snapshot should the authorized operator replace that marker with the
printed digest and execute the complete statement through their approved
database administration process. No schema DDL is included. This preparation
does not execute it and must never be wired to startup, HTTP reads, builds or
post-merge setup.

The SQL:

- Expires after one hour and refuses the wrong server/database fingerprint.
- Briefly locks quote/evidence/authorization tables to prevent late writes,
  including legacy paths that do not use advisory quote locks. These locks can
  briefly block other writers. It times out lock acquisition after three seconds;
  schedule an approved quiet window and use a client-side execution timeout.
- Rechecks active superadmin authority, enabled guards and exact function
  definitions before any update.
- Locks each quote, compares its full-row hash and version, then rechecks the
  database eligibility predicate. Any changed candidate/obligation fails the
  **whole batch**, including all audit/activity already appended.
- Preserves every non-stage/non-version quote field and never disables a
  trigger. Exact replay of an already-applied batch creates no duplicate
  activity or attribution; a partial batch marker causes an explicit failure.

Do not run individual UPDATEs if the console fails, edit eligibility checks to
force a match, refresh dates to make stale plans work, or treat an empty SQL
console result as proof of execution. Inspect the persisted stages, exact batch
markers, retained fields and original reporting cohorts read-only afterward.
If evidence/schema/guard readiness or supported writer access remains blocked,
report **not applied** rather than classifying the real quotes as fixed.

## Verification

```sh
node scripts/run-isolated-tests.mjs server/services/quoteClassificationBackfill.db.test.ts
```

Marker-verified disposable tests exercise a real rendered SQL batch with the
reviewed migrations/guards: dry-run purity, denied approval/authority, wrong
target, expiry, changed guard fingerprint, stale candidates, late pending funds,
all-or-nothing rollback, no-op replay, excluded drafts/stages/commitments/
services, exact timestamp/provenance preservation, failed evidence reads and
no new creator/reviewer submission credit.
