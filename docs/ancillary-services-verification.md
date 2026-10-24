# Additional-service verification evidence

## Read-only configured-target check — 2026-10-23

`npx tsx scripts/check-ancillary-readiness.ts` returned exit `2`:

- Missing all six sidecar columns: `id`, `identity`, `configuration`, `version`,
  `updated_by`, `updated_at` on `ancillary_service_config`.
- Missing four canonical configurations: `ancillary-insurance`,
  `ancillary-boxes`, `ancillary-packing`, `ancillary-unpacking`.
- Three unclassified IDs requiring exact-ID owner review:
  - `5c9017fd-15ec-4789-9f7f-8b1c26fc0a23`
  - `e78b9e3c-da7a-4a2c-a7d3-24470777d6e4`
  - `f5cb13f3-a61c-4d0d-800c-e69011d776a2`
- No established alias conflicts. These three IDs are **not confirmed
  duplicates**. Their labels were not used to assign an identity.

This refers only to the shell's configured target at the time of the check.
It is not evidence of the published database's state. Preview startup uses a
different, local rehearsal target; no approval to activate either is implied.
No migrations, alias changes or configuration writes were made on a shared
target. Re-run the check when seeking target-specific approval.

## Trace and selection contract

- Public, embedded and assisted capture use `QuoteWizard` and one picker.
  Explicit saved `addOnIds`, including `[]`, override stale draft flags and
  snapshots. Loading old records without IDs restores their flags/associations.
- Review formerly exposed intake flags **and** catalog choices. Only the
  catalog selector now edits scope; saving derives the four compatibility
  flags from IDs. Catalog refetches canonicalize reviewed exact aliases but do
  not re-import flags after hydration. Cancel restores the saved selection.
- Base services remain their own association list. Storage remains its own
  input/context and is not listed as an optional extra in summaries.
- Summaries merge flag/snapshot/association representations by exact IDs and
  explicit aliases only. Missing choices remain visible with an explicit
  removal/restoration decision; inactive retained choices require authorized
  reconfirmation. No label-based aliasing is performed.
- Finance is the only management page, still protected by Settings permission.
  Customer guidance names available requests and review-confirmed prices.
  Internal setup terminology and diagnostic failures are not customer copy.

## Disposable migrated-database evidence

The isolated runner creates fresh synthetic PostgreSQL databases, removes
workspace credentials from child environments, and blocks external fetches.
The following targeted checks passed:

- Shared identity/selection/summary tests: explicit empty draft selections
  override stale snapshots; aliases and legacy flags count once; storage is
  excluded; decimal money and explicit-zero rules remain unchanged.
- Database service tests: optional-sidecar compatibility, migration twice
  without duplication, retry after an approved fixed edit preserves it,
  sample prices stay untouched/unapproved, readiness identifies exact
  blockers/conflicts, concurrent stale writes reject, preview emits guarded
  merged aliases without applying them, and cross-identity aliases reject.
- Routed API tests: authorized create/edit/read-back, visibility and order,
  quoted version conflicts, Settings versus payments-only/quotes-only
  permissions, public and assisted capture restrictions, inactive review
  reconfirmation, and permission-aware management links.
- Actual-component browser checks: Finance create/edit, request-only and fixed
  proposals, compatibility/check/retry states, retained removal, draft
  restoration, alias/flag deduplication and save/reopen. Both English desktop
  and Spanish mobile were exercised. A background catalog recheck did not
  restore a removed request.
- Actual wizard browser matrix: English/Spanish × customer/embedded versus
  assisted × ready/compatibility. Select boxes, remove insurance, save, reload,
  restore from explicit IDs despite deliberately stale snapshots, remove all,
  and reload again. No external providers were called.
- Existing final-offer and quote-finance database regressions passed, including
  exact single-count breakdowns, current-evidence invalidation, and unchanged
  bytes for an already-sent snapshot after catalog changes. Existing assisted
  storage browser regressions also passed.

`npm run check` passed. The running preview's public landing page was visually
checked. Signed-in production UI was **not** verified; browser coverage used
synthetic authenticated fixtures and real components, not an auth bypass.

The broad `server/quoteWorkspaces.browser.test.ts` exceeded its existing
240-second budget. It is not recorded as passed. The focused ancillary
browser suites above cover the changed selection and pricing paths; the
existing navigation-test performance follow-up already covers the broad
suite's cost. No timeout, application auth or launch safeguard was weakened
to obtain a passing result.

See [the activation procedure](ancillary-services-rollout.md) for separately
approved target migration/mapping steps. Passing isolated tests is not
production activation, price approval, publication or proof of live delivery.
