# Loss closure release checks

## What this repair changes

- Staff provide the loss category and a short explanation. No new follow-up,
  document, payment setup or sourcing entry is required.
- **Iniciada** now uses this same action in the list, Kanban and quote stage.
  Closing an unfinished request retains its capture and unsubmitted flag while
  placing it in **Cerrada – Perdida**. It creates no submission, sale, payment or
  service. The reason, explanation, actor and original stage use the existing
  loss activity, finance-event and status-history records.
- A lost unfinished request cannot be edited or submitted accidentally. Controlled
  reopening returns it to **Iniciada**, not review, so staff can finish capture
  and submit normally. Previously submitted losses still reopen to review.
- The system checks existing records. Payments, linked services, accepted
  commitments and unresolved financial obligations still retain their protections.
- Sales separates booked/performed outcomes from lost/cancelled outcomes. The
  individual outcome badge remains authoritative for what each card represents.
- A narrowly scoped startup installer repairs the reviewed manual-loss guard and
  readiness function. It does not run the finance migration, grant permissions,
  close quotes, send messages or rewrite history.
  It also extends only the reviewed draft-loss/reopening predicates in the
  existing commercial guard, with a bounded transaction and prerequisite checks.

## After this change is merged

1. Republish using the normal process, then allow the application to start.
   No SQL console work is needed.
2. Sign in as staff who already have quote-management permission. Open Sales,
   choose an explicitly approved test opportunity with no funds, linked service,
   accepted commitment or pending payment operation.
3. From **Lista**, choose **Marcar como perdida**. Check its quote/customer identity,
   choose a reason and enter its explanation. Close the dialog without confirming:
   the quote must remain unchanged.
4. Reopen and select **Confirmar pérdida**. Expect success feedback, updated
   counts and the quote in **Cerradas – Perdidas y canceladas** with its own
   **Perdida** badge, without a page reload.
5. Use a second approved test opportunity to repeat from **Kanban**. Opening the
   dialog must not navigate to the quote. Check keyboard access and a phone or
   enlarged-text layout.
6. Check **Cerradas – Programadas y realizadas**: Programada still means booked,
   not performed. Cancelada must remain separate from Perdida.

Do not use a real customer opportunity merely to test this repair. Publishing
and any live test closure require the owner's own approval.

## If setup is still unavailable

The dialog says that no changes were saved and keeps the entered reason.
Do not register unrelated Finance or sourcing records to clear a setup error.
After an engineer repairs the reported setup issue/restarts the application,
use **Verificar etapa** before retrying.

Startup emits the privacy-safe event `quote.manual_loss_install`:

| Code/result | Meaning and next action for an engineer |
| --- | --- |
| `ready` / `installed` | Reviewed guard is ready, or this startup installed it. |
| `LOSS_INSTALL_PREREQUISITES` | Restore the reviewed commercial/current-role prerequisites; then restart. |
| `LOSS_INSTALL_GUARD_DRIFT` | The closure guard differs from approved definitions. Review it; never overwrite newer protections blindly. |
| `LOSS_INSTALL_READINESS_DRIFT` | The readiness function differs. Review its intended contract before restarting. |
| `LOSS_INSTALL_TRIGGER_DRIFT` | Trigger wiring differs. Review the trigger before restarting. |
| `LOSS_INSTALL_VERIFY` | Verification failed and the entire repair rolled back. Investigate before retrying startup. |
| `LOSS_INSTALL_SOURCE` | Reviewed release assets could not be parsed; correct the release package. |
| SQLSTATE `55P03` / `57014` | Bounded lock/statement wait expired. Retry startup after contention is resolved. |

Missing assets or connection failures also leave the command blocked. Release
assets must include both reviewed SQL files in `dist/manual-loss`.

An uncertain network/server response retains the exact request, version and key.
**Reintentar** replays that request, not a new closure. A known rejection offers
**Editar motivo**, which deliberately creates a new attempt after checking the
stage. Neither error state is evidence of a saved change.

## Evidence boundary

For repeatable scoped verification, run `npm run check` and
`npm run test:loss-closure`. The browser portion uses the existing exclusive
browser-validation lock; each test file receives a fresh synthetic database.

Automated checks use fresh synthetic databases and isolated external transport.
They exercise startup repair, drift refusal, rollback, ordinary guarded closure,
permissions, concurrent payment protection, exact retries and Sales presentation.
They do not prove the currently deployed database is ready. No production
publication, real closure, financial mutation or outbound sending is part of
development validation.

The development preview inspected during this repair reported
`LOSS_INSTALL_PREREQUISITES` after its existing current-role installer failed.
The app continued serving, and ordinary loss closure stayed
blocked. This is not evidence about the deployed database, and this narrowly
scoped repair does not override that unrelated authority-protection refusal.
