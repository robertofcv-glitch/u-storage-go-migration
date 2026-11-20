# Manual closure to Programada

## Behavior

An administrator with quote-management **and the existing booking/finance
authority** chooses **Cerrada – Programada** from the normal manual stage
actions, supplies a reason, and selects **Confirmar cambio**. The same dialog
reports unmet conditions. This is not administrative queue placement.

The command pins the commercial version and current offer identity. It reuses
the explicit booking contract: verified full payment, current delivery evidence,
commercial acceptance, payment-window and cancellation checks remain required.
It does not verify receipts or invent acceptance/delivery evidence.

Quote confirmation, one numbered service, original agreement snapshot,
collections/checklists, reservation outcome and the existing communication
intent commit together. Failure rolls them back; repeating the same action
returns its original service. No second service or communication intent is
created. A missing Mover or finalized appointment does not itself prevent
booking. Programada means a commercial booking, not completed scheduling or
successful service performance.

## Republish/retest checklist — no SQL

Use approved test records and normal UI actions only. This change does not
require historical backfill, production data edits, provider activation or a
new migration. Publishing remains the owner's separate release decision.

1. After the merged release is published, sign in with the authorized
   administrator account. Open an eligible **Enviada al cliente** quote.
2. Choose **Cerrada – Programada** in the stage actions. Check the displayed
   eligibility and enter a case-specific reason. Cancel first: neither the
   quote stage nor Servicios should change.
3. Open it again and confirm. Check that the quote shows Programada and a
   numbered **Abrir servicio** link. Open it, then find that same number in
   **Servicios**.
4. Check the service's original agreement, scope and originating quote. For an
   approved eligible case without Mover/appointment, confirm they remain pending
   rather than being invented.
5. Reload/revisit both pages. There must still be exactly one linked service.
   Repeated clicks must not produce another move or confirmation message.
6. With separate eligible test records, inspect cases missing verified full
   payment or acceptance, missing current delivery, or pending reconciliation.
   The dialog must explain the blocker and refuse confirmation. Do not modify
   real financial evidence merely to test a blocker.
7. With a quote-management account lacking financial authority, verify the
   dialog explains the permission restriction. A customer must not access the
   administrator command.
8. Close a separate eligible unpaid quote as **Perdida** using its normal
   category/explanation control. It must not create a service. Cancellation and
   successful performance retain their separate workflows.

Database-failure, stale-offer/version, same-action concurrent retry and
rollback checks run only against isolated synthetic databases; do not disable
production guards to repeat them. If setup is missing, keep the quote unchanged
and report the exact on-screen explanation through the approved release process.

## Focused automated verification

Run typecheck and only affected suites:

```sh
npm run check
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  shared/quoteLifecycle.test.ts \
  server/services/quoteFinance.db.test.ts \
  server/services/quoteLifecycle.db.test.ts \
  server/manualQuoteLoss.integration.test.ts \
  client/src/components/quote/CommercialStageActions.browser.test.ts \
  server/paidHandoff.browser.test.ts \
  server/services/serviceNumbers.db.test.ts
```

The runner creates fresh synthetic databases, strips workspace credentials, and
pauses outbound communication. Signed-in UI coverage uses a rendered isolated
browser fixture, not a live administrator session.
