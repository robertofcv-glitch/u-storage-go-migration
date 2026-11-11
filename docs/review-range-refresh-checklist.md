# Latest range: release click-check

Use this after the changes are merged and included in the next approved release.
No database queries, tariff edits, live messages or provider calls are needed.
Use a designated test quote in **En revisión**, not a sent or paid customer quote.

1. Open **Estimación**. Confirm the latest saved low/high amounts and currency
   appear, with calculation time when recorded. Open **Historial y detalles**:
   the original range must remain separate, or explicitly lack evidence.
2. With saved valid addresses/inventory and confirmed review sections and origin
   city, click **Recalcular rango** without editing anything. The button must be
   disabled while pending. Success must show the newly saved range and time.
3. Click **Recalcular rango** again after success. A second deliberate run is
   allowed even if amounts stay identical. Reload: the newest result persists.
4. Open **Precio y fecha**. Its comparison must use that latest eligible range.
   A previously confirmed unsent agreement must need reconfirmation; an old
   preview must not become sendable merely because the amounts stayed the same.
   Do not send a message as part of this check.
5. If a blocker appears, check that it identifies the actual missing confirmation,
   unsaved edits, city setup, permissions, protected commitment or conflicting
   version—not unchanged inputs or missing original history.

Stale-input, missing-original, changed-tariff, duplicate-request, concurrent-save,
failed-refresh and lost-acknowledgment cases are covered with isolated synthetic
fixtures. Do not create a production failure or change tariffs to reproduce them.
In a failed refresh, the last successful amounts remain visible, but no new
preparation authority is established.
