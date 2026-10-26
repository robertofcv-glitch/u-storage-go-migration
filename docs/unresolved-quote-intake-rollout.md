# Unresolved historical workflow → Nueva

## Contract and precedence

- Only successfully loaded authoritative evidence permits the fallback. A failed
  request, timeout, forbidden response, missing schema or incomplete evidence
  query is **not** Nueva. The commercial endpoint returns an error (including
  `503 commercial_evidence_schema_unavailable` for detected evidence-schema
  drift). The saved-record projection retains its separate unavailable marker;
  no write capability comes from that compatibility display.
- Incomplete drafts remain Borrador. Valid explicit stages are retained. The
  existing explicit-Cerrada completion-evidence check remains fail-closed.
  Unresolved/invalid stages use authoritative cancellation, successful linked
  performance, previous confirmation/full verified payment, then current sent
  evidence, in that order. Raw labels never establish these outcomes.
- If none establishes a stage, display Nueva with a historical-classification
  warning. This is not proof that there are no commitments. Detailed history,
  finance and evidence-conflict tools remain available.
- Linked services, any sent revision, frozen offer snapshots, outcome evidence
  and funds/uncertainty independently prevent intake restart. Partial, pending,
  refunded, reversed, wrong-currency and additional receipts retain the existing
  finance policies. No payment deletion, resend, new service handoff, cancellation,
  readiness or customer-authority bypass is introduced.

## Mutation and compatibility

GETs never initialize saved state. `claim_review` is the sole initialization
boundary. It checks active quote-management authority even on idempotent replay,
acquires the existing `quote:<id>` transaction lock and a quote-row update lock,
checks the caller's version, and rereads all evidence under those locks.

An otherwise eligible unresolved record is initialized to submitted_new, with
its original workflow unchanged, and then claimed into under_review in the
same transaction. The database guard allows that initialization only with the
command's transaction-local quote identity, active reviewer authority and
independent obligation checks. Audit, explicit initialization activity,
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

1. Review and install `0064_unresolved_quote_intake.sql` only through an approved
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
  cause without the actual failed response/logs.

Isolated tests cover real commands, concurrency/replay, late service/payment/
stage changes, missing evidence schema, permission denial, filters, reporting
cohorts and rendered ES/EN review/error states. These tests do not prove every
historical production record is safe. Production data, real signed-in UI and
the screenshot's original failed response was not available for this work.

## Verification notes

Type checking and the production build pass (the build retains its existing
bundle-size and CommonJS `import.meta` warnings). Isolated lifecycle, intake,
shared classification, reporting, schema-failure compatibility, reviewed-offer,
finance/outcome and ES/EN rendered workspace checks pass.

`server/commercialJourney.integration.test.ts` remains failing at its existing
reservation/assisted-customer boundaries: one case expects a confirmed resource
reservation but receives tentative, and the assisted case does not acknowledge
the exact offer as the verified customer. Both failures were reproduced on an
unchanged HEAD checkout with the same runtime brand assets, separately from
this task's changes. Do not weaken resource or customer authority to make that
test green; its paid handoff/direct-allocation setup needs separate correction.

The configured preview workflow cannot start without its prepared private
setup-only dataset. Its safeguard was not bypassed. The normal preview
screenshot therefore could not be captured; rendered verification used the
isolated synthetic browser harness, not a real signed-in account.
