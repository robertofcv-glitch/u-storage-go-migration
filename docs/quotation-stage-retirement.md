# Cotizaciones: historical-review presentation removed

## Behavior

- Cotizaciones now has Iniciada plus the existing formal commercial stages.
- Submitted records with unresolved classification appear in Nueva. A stored
  completion without matching completion evidence also appears there, with an
  evidence warning rather than a separate stage.
- Verified stages, unfinished drafts and administrative work placement retain
  their precedence. Counts and CSV stage labels use the same placement.
- Old `stage=needs_review` list links and `status=needs_review` export requests
  select the complete Nueva queue, not only previously conflicted records.
- The internal evidence-conflict classification remains available to commands.
  Nueva placement alone cannot grant review editing, payment, sending, closure
  or service-completion authority. Failed reads remain errors.
- No backfill or schema migration is needed. Nothing changes original dates,
  ownership, submissions, sales credit, money, delivery or service evidence.

## Republish-and-click check after merge

These steps require no queries. Publishing is not performed by this task.

1. Republish the merged app, sign in with normal quotation-viewing access and
   open Comercial → Cotizaciones.
2. Open the stage filter and stage reference. Confirm that neither language
   includes “Registro histórico — requiere revisión” or
   “Historical record — review required”. Check the overview and Kanban too.
3. Find a previously historical-review submitted quote. Confirm that it appears
   once in Nueva in table and Kanban, and that its detail workspace also says
   Nueva. Existing dates, contact, owner and history should remain intact.
4. If it has missing or contradictory evidence, confirm the supporting warning
   remains. Do not create a payment, submission or service just to test placement.
5. Open `/admin/dashboard/quotes?stage=needs_review&view=list`.
   Confirm Nueva is selected and the same records appear as under Nueva.
6. Open `/api/admin/quotes/export.csv?status=needs_review` and compare its quote
   IDs and row count with the Nueva export. The two exports should select the
   same records; generated timestamps and export references naturally differ.
7. Check one unfinished Iniciada and one verified Enviada or closed quote. Each
   should retain its correct stage and existing evidence. An administratively
   placed quote should retain its administrative placement and warning.
8. With the browser network panel set to offline, reload the list/detail.
   Confirm a load/verification error appears, not a successfully loaded empty
   list or a fabricated Nueva record. Restore networking and use Retry.

## Focused automated checks

Run typecheck and dropdown audit with `npm run check`.

Shared placement/filter/guard and CSV tests:

```sh
node --import tsx --test shared/quoteLifecycle.test.ts shared/quoteSalesWorkspace.test.ts shared/quoteWorkspace.test.ts shared/quoteList.test.ts shared/retiredQuoteStage.test.ts server/services/quoteOperationsExport.test.ts server/services/retiredQuoteExport.test.ts
```

Isolated database and signed-in browser fixtures:

```sh
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs server/adminQuoteVisibility.integration.test.ts server/quoteAnalysisExport.integration.test.ts server/services/quoteLifecycle.db.test.ts
flock -x .local/state/browser-validation.lock env QUOTE_CLOSED_MATRIX_ONLY=true node scripts/run-isolated-tests.mjs server/quoteSalesWorkspace.browser.test.ts server/quoteWorkspaces.browser.test.ts
```

These use disposable fixtures, not production data or real customer sends.
The workspace browser run uses its bounded all-stage matrix; it does not claim
the unrelated full editor/payment journey passed.
