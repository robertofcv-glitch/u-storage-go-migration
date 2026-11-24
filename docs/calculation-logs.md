# Calculation logs

In **Registro de Actividad → Logs de Cálculos**, the read-only calculation feed
combines initial `activity_logs` calculations with retained
`quote_activity_log` recalculations, including failed attempts.

- Earlier recalculations appear without a backfill or copying events.
- The feed is paginated independently of unrelated platform activities.
- **Actualizar cálculos** refreshes the saved evidence; **Cargar más cálculos**
  retrieves earlier records.
- Recalculations link to their own quote and cannot be manually relinked.
- Their displayed time, actor, inputs and result come from the retained event,
  not the current quote owner, inventory or price. Missing evidence is shown as
  unrecorded, not zero. Failed attempts never display a successful new range.
- Only the existing Activity and Quotes read permissions allow this combined
  feed. Private drafts are excluded. No new role grants or bypasses are added.
- The general **Toda la Actividad** feed and user-last-activity semantics are
  unchanged. Reading this projection does not write audit events.
- No schema migration, production data update or provider call is required.

Focused verification: `npm run test:calculation-logs`, also available as the
separate **calculation-logs** workflow. This suite uses isolated synthetic
databases and a browser fixture; it is not part of the Run button.
