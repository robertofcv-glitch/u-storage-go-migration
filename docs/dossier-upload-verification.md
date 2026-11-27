# Dossier upload verification

2026-11-27. Tests use newly initialized synthetic databases and provider doubles.
No real customer data, credentials, messages, payment calls, production transfer
or production deletion was used.

## Passing focused checks

- `npm run check`: TypeScript and platform dropdown audit.
- `server/services/dossierBinaryStore.test.ts`: five checks for exact binary
  persistence, dry-run/resume/source drift, ambiguous writes, provider failures,
  conditional deletion, orphan eligibility, bounded thumbnail reuse and format
  validation.
- `server/dossier.integration.test.ts`: eleven checks including stale versions,
  concurrent writes, queued upload versus stage change, quote/service continuity,
  authorization/cross-quote denial, immutable original PDFs, historical unknowns,
  idempotent additive setup, source/activity rollback, bounded binary transport,
  pending-write recovery, read-integrity denial, write pause and orphan protection.
- `client/src/components/quote/SharedDossier.browser.test.ts`: real Chromium picker
  and drag/drop, multi-file partial failure, binary body inspection, successful-file
  isolation on retry, stable UUIDs, version propagation, deliberate conflict retry,
  invalid-file removal, empty-filter upload access, mobile Spanish and 200% text.
- Synthetic `dossier:storage-rehearsal` dry-run, copy-verify and verify commands.

The fixture screenshot is saved under ignored
`generated-artifacts/dossier-screenshots/mobile.jpg`.
The running application's unauthenticated screenshot redirected to the public
home page; **real-account signed-in UI was not verified**. The dossier rendering
and interactions were verified in the isolated browser fixture instead.

## Broader regression limitations

The complete `server/services/finalOffers.db.test.ts` run passed 78 of 83 cases
after supplying explicit synthetic inventory category estimates. Five managed
Toku request/binding cases still fail on existing payment-readiness/accepted-state
fixtures, before the new bound-document provenance call is reached:

- manual deferral preserves Finance approval through managed request, exact binding, preview and send
- managed request/binding races preserve one debt, immutable terms and original PDFs; only exact bound outgoing artifact is sent
- binding racing an explicit send cannot swap the chosen link or PDF, and later readiness never resends
- ambiguous/refused link creation never recreates a debt; local accepted evidence recovers without provider calls
- accepted email with a lost final-offer commit reconciles only the bound PDF and exact durable intent without resend

This matches the separately tracked work to restore isolated Toku-linking checks.
No payment, Finance or simulation safeguard was weakened to make those tests pass.

`server/reviewJourney.integration.test.ts` completed its rendered review and
document work after explicit synthetic chair estimates were supplied, but its
later unrelated fallback-price assertion failed with `CITY_PRICING_UNAVAILABLE`:
it expects truck defaults without installing the currently required Mexico/CDMX
backup tariff. No production pricing fallback was added or relaxed.

`server/quotePdfAssets.integration.test.ts` and
`server/freshLaunchDataset.test.ts` passed in the broader run.
`server/productionQuoteCleanup.test.ts` failed while restoring its synthetic
snapshot: the existing `guard_quote_history_reference()` attempted to insert an
already-retained `quote_history_references` primary key. The dossier's additive
migrations passed repeat-install checks; no history-retention guard was disabled
to make this older cleanup fixture pass. The final seven-file batch therefore
has five passing files and two failing files (the 78/83 offer file and this
cleanup fixture). The separately attempted review-journey limitation is above.
Do not describe these results as a full-platform green run.

The preview process serves requests. Its existing role-guard and manual-loss
setup warnings remain outside this upload change; the old failed typecheck
workflow log is stale relative to the passing final `npm run check` command.

## Scope and rollout

Only dossier, directly affected document/cleanup/storage regressions and typecheck
were selected; unrelated platform suites were not run. The cost comparison,
target-approval boundary, migration/rollback procedure and owner-friendly test
steps are in [dossier-storage-costs-and-rollout.md](dossier-storage-costs-and-rollout.md).
No object-store provider is active by default. Live-provider contract tests must
use a separately approved private target before activation.
