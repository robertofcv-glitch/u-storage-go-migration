# Verify final price and schedule without queries

Use an isolated preview with a synthetic customer and controlled delivery, not a real customer or production message.

1. Open a dispatch quote in **En revisión**. Confirm the earlier customer, route and inventory sections and retain an applicable estimate. Do not recalculate merely to agree a different appointment.
2. Open **Precio y fecha**. Check the preliminary low–high range, currency and service-only label. Check the original requested day or availability window, any captured time and preferred days, and the origin's timezone. A day/window without an exact time must not fill an appointment.
3. Leave the final amount blank. It must remain unconfirmed, not become 0.00 or show an outside-range warning. Enter the complete tax-inclusive amount the customer will pay. Expand supporting detail: selected additions must already be included once, not added again.
4. Choose an exact future appointment in the origin's local time. If the clock repeats, explicitly choose its occurrence. Unknown cities, nonexistent times, blocked days and dates outside saved availability must not establish confirmation.
5. Press **Confirmar acuerdo**. Reload: the same amount, currency, local appointment, timezone and actual confirmation author must return. Missing Finance setup is explained separately and must not, by itself, prevent this save.
6. Open **Vista previa y envío**. Compare preliminary/requested context against the confirmed total and appointment. Finance terms, payment authorization and all independent sending prerequisites still apply. Confirming an agreement alone must not send anything, accept a Mover proposal, reserve resources or confirm a paid booking.
7. Return through **Revisar acuerdo**, then choose **Editar acuerdo**. The editor should appear only after the edit action succeeds. The old preparation must no longer be sendable. Reconfirm deliberately, then prepare a new preview.
8. In a second session, change the quote while the first has unsaved edits. The stale save must fail visibly and preserve those edits without establishing confirmation. Reload or deliberately discard the stale edits to see the real saved state.
9. Leave offer validity blank for the existing 48-hour default, bounded by the existing service safety limit. Optionally save a specific origin-local expiry; extended or urgent exceptions retain existing Finance authorization and evidence requirements.
10. Repeat in English and Spanish, with keyboard navigation and a narrow viewport. Action labels must be short and explicit. Do not send a real message as part of this checklist.

Automated verification uses disposable PostgreSQL data and injected delivery transports. No production writes, live payments or real reservations are required.
