# Unresolved historical workflow → Nueva

## Contract and precedence

- A failed core quote/version/owner request is an error, never Nueva. Optional
  evidence failure is different: a successfully loaded submitted unresolved
  quote may be classified Nueva without optional evidence. That classification
  is not evidence of no obligations and grants no downstream authority.
- Incomplete drafts remain Borrador. Valid explicit stages are retained. The
  existing explicit-Cerrada completion-evidence check remains fail-closed.
  Unresolved/invalid stages use authoritative cancellation, successful linked
  performance, previous confirmation/full verified payment, then current sent
  evidence, in that order. Raw labels never establish these outcomes.
- If none establishes a stage, display Nueva with a historical-classification
  warning. This is not proof that there are no commitments. Detailed history,
  finance and evidence-conflict tools remain available.
- Linked services, sent revisions, frozen snapshots and funds do **not** block
  ownership entry into review for a submitted Nueva. They continue to constrain
  editing, sending, reopening, payment and operational actions. Partial, pending,
  refunded, reversed, wrong-currency and additional receipts retain the existing
  finance policies. No payment deletion, resend, new service handoff, cancellation,
  readiness or customer-authority bypass is introduced.

## Mutation and compatibility

GETs never initialize saved state. `claim_review` is the sole initialization
boundary. It checks active quote-management authority even on idempotent replay,
acquires the existing `quote:<id>` transaction lock and a quote-row update lock,
checks the caller's version, and attempts historical evidence classification
under a savepoint when necessary. Unavailable optional evidence cannot abort
the core stage/ownership write.

An otherwise eligible unresolved record is initialized to submitted_new, with
its original workflow unchanged, and then claimed into under_review in the
same transaction. The database guard allows that initialization only with the
command's transaction-local quote identity and active reviewer authority.
Audit, explicit initialization activity,
ownership, progression and idempotency result commit together or roll back.
Each quote write advances the existing commercial version, so an unresolved
claim normally advances it twice. Clients use the returned version, not +1.
Duplicate keys replay once; competing keys, stale versions and late evidence
cannot overwrite another outcome.

This narrowly extends the foundation guard **after** the commercial-outcome
migration, retaining its completed/terminal, immutable confirmation and
policy-aware cancellation checks. It does not reconcile historical terminal
labels, recreate services or change financial outcomes.

Creation/submission dates, original actors and immutable evidence are retained.
Initialization has its own activity identity and revision, not a submission
event. Reporting excludes that revision from submission/cohort and first-stage
conversion evidence. Current Nueva counts include fallback classification;
opportunities expose `classificationFallback` separately. Actual review is
still a real review action, not a fabricated historical send or sale.
Personal sales attribution also excludes the exact initialization quote/revision,
including when a manual-admin record's reviewer is its original creator; genuine
submission revisions retain their existing attribution.

## Rollout prerequisites

For the observed 88-dependency evidence blocker, use the target-separated
diagnosis, reviewed compatibility manifest, disposable upgrade proof and
approval handoff in [Commercial evidence compatibility](commercial-evidence-compatibility.md).
Successful evidence reads and the unresolved-initialization database guard are
separate capabilities; a working preview is not proof of production readiness.

1. Review and install `0064_unresolved_quote_intake.sql` and
   `0072_review_entry_ownership.sql` only through an approved
   schema rollout after the existing commercial foundation, finance, service
   execution and `0063_commercial_outcomes.sql`. No production schema changes
   were performed for this task. Startup must not be treated as approval.
2. Deploy the compatible server and client together in a separately approved
   rollout. Keep existing read-only, outbound, payment and launch safeguards.
3. The migration is additive/idempotent, performs no quote backfill, and aborts
   if the reviewed foundation-function anchor has changed. Review differences
   rather than weakening the guard to force installation.
4. For a **development or approved isolated copy**, the explicit dry-run script
   uses the same authoritative evidence reader and a repeatable-read,
   read-only transaction. It refuses production execution. Do not use it as
   authorization to run commands against real records.

## Representative production verification (read-only, separately approved)

Use the production read-only database process and authorized real sessions;
never run a fixture/migration or disable a trigger on production.

- Compare raw versus projected classifications for a missing/invalid stage,
  raw cancelled/completed label without outcome evidence, partial draft,
  verified explicit stage, current/historical sent offer, partial/pending/full
  receipts, linked service, verified cancellation and Cerrada.
- Check Nueva list/board/filter counts against the server projection; identify
  historical fallbacks separately from true new submissions. Confirm original
  cohorts, timestamps, employee attribution and finance totals are unchanged.
- In both ES/EN, confirm the summary, stage workspace and normal review entry
  agree, the historical warning links conceptually to retained Activity, and
  obligation-specific blocks remain visible. Do not click a real mutation just
  to verify rendering; use synthetic staging records for command checks.
- Diagnose a verification error separately: inspect response status/code and
  private structured schema/read-failure diagnostics. A 403 is access failure;
  503 schema drift requires an approved schema repair; network/5xx errors
  require their own diagnosis. Never relabel them Nueva or infer the screenshot's
   cause without the actual failed response/logs. Review-entry schema failures
   require checking the installed guards as well as table/column existence.

Isolated tests cover real commands, concurrency/replay, late service/payment/
stage changes, missing evidence schema, permission denial, filters, reporting
cohorts and rendered ES/EN review/error states. These tests do not prove every
historical production record is safe. Real signed-in UI and production catalog
access were unavailable; the correlated runtime evidence below is narrower.

## Correlated review-entry failure and persistence repair

On 2026-11-03 at 20:03:42 UTC, published runtime logs correlate a commercial
POST 500 with an application diagnostic carrying PostgreSQL `42P01` through
request reference `5f14a2f2-ac35-4b03-ab69-1db227965824`. This establishes a
missing-relation technical failure, **not** a permission denial. Nearby evidence
read diagnostics report missing optional completion storage. The private logs
do not identify the relation in the failed POST; they do not prove which
specific table or guard was installed on that target.

Production read-only catalog inspection was attempted but refused because
authenticated database access was unavailable. Do not infer installed
prerequisites from the workspace or automatically apply a migration.

`server/reviewEntryCompatibility.integration.test.ts` reproduces the same
`42P01`/500 class through the actual router and command, with foundation/outcome
guards installed and optional evidence tables actually dropped. PostgreSQL
resolves optional-table references inside compound guard expressions even
when the stage condition would otherwise exclude them. The reviewed
`0072_review_entry_ownership.sql` separates those branches procedurally and
keeps review-entry writes independent from optional outcome evidence.

The test installs that repair twice on its disposable target, proves no
history is rewritten, and retries the **same request and idempotency key**.
Unassigned, same-owner, other-owner and unresolved-history cases persist
ownership and stage, reload successfully and replay once. The failed attempt
rolls back stage, owner, version and business-action result. Unsupported send,
payment and completion shortcuts still cannot advance the quote.

This is a prepared, tested persistence repair—not a live fix. An authorized
read-only target comparison must confirm the deployed guard definitions and
core audit/idempotency prerequisites. If installation is needed, separately
approve the exact target and reviewed migration sequence before rollout.
Do not install the entire optional evidence schema merely to claim Nueva.

Unexpected operations now return `SERVICE_OPERATION_FAILED` with a generated
support reference. ES/EN clients localize recovery instructions. Authored
`service.operation_failed` diagnostics retain request/support correlation,
allowlisted error code and technical/permission/version-or-eligibility/
validation classification, never SQL, raw errors, contact data or payloads.

### Current preparation and publication boundary

A subsequent read-only production catalog inspection found the commercial
idempotency and audit tables absent, along with the foundation guard functions.
This is a distinct, earlier failure than the optional-evidence guard problem:
the command reads the idempotency table before trying to change the quote.
Do not describe the old optional-table inference as the confirmed current cause.

The owner approved preparing missing commercial structure on the managed
development database without replacing data. The reviewed compatibility manifest
was rehearsed with rollback, then installed atomically on that development
target only. Existing quote, account, company and activity counts were unchanged;
the commercial read/guard catalog inspection subsequently reported no missing
dependencies. This does not authorize production writes or a historical backfill.

Commercial lifecycle commands use their own bounded transaction connection after active
quote-management checks; the general read-only pool and capture writer scope
remain unchanged. Missing core version/audit protection returns
`COMMERCIAL_REVIEW_SETUP_REQUIRED` without acknowledging a saved stage change.

The advancement reason is collected inside the stage-confirmation dialog.
For Nueva, that same confirmation acknowledges assignment to the current user;
no additional checkbox is required. Retries of identical payloads reuse their
operation key, while a changed reason gets a different key.

Replit's documented Publish schema diff copies tables and supported schema
objects, but **not functions, procedures or triggers**. After reviewing and
publishing the additive table/column diff, the corresponding reviewed custom
protection definitions require a separately approved, manual production
SQL-console installation. Do not add a production runner or startup/build DDL,
and do not declare live recovery until catalog checks, writer behavior and an
authorized persisted review claim have been verified.

Reference: https://docs.replit.com/features/data-and-storage/development-and-production

## Verification notes

`npm run check` passes. Isolated intake, lifecycle, compatibility, final-offer,
finance/outcome, service-operation and private-logging checks pass, including
the routed core-only missing-relation regression and safe failure responses.

`server/commercialJourney.integration.test.ts` now passes its customer and
assisted connected journeys through the real quote-detail review-ownership
dialog, review preparation, accepted synthetic send, verified synthetic TOKU
settlement and one staffed paid service. Its fixtures now include inventory,
explicit verified customer quote claiming for assisted intake, and a named
available driver. Staff prospect association still grants no customer
acknowledgement authority; payment still does not confirm an unstaffed resource
reservation. No application safeguard was weakened to correct the fixtures.

Preview startup still requires its prepared private setup-only dataset.
Its safeguard must not be bypassed. Signed-in quote interactions are verified
using isolated synthetic browser fixtures, not a real production account.
