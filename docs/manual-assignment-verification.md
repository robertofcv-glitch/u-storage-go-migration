# Verify assignment without selecting a Mover

## Scope and evidence

Use an isolated preview and synthetic customer addresses only. Keep outbound
delivery paused. A synthetic accepted delivery in a test is not evidence of a
real provider delivery, a payment, a booking or a resource reservation.

Read-only inspection of the task preview on 2026-11-11 found:

- The running backend selected the marker-verified loopback rehearsal database,
  with outbound paused. All database pools use that startup-selected target;
  request write scopes select a writer, not another database.
- All eight manual receipt columns, the primary key and quote/command unique
  index were present. The enabled, unconditional row-level BEFORE UPDATE/DELETE
  trigger used the reviewed public zero-argument function and exact normalized
  append-only function body.
- The application's manual schema probe returned ready. For an active quote
  administrator, a saved review quote returned `routeChoice.canChange: true`,
  no manual blocker, and independently disabled direct/bidding launch flags.
- The previously reported installation warning and disabled manual selector
  were not reproduced on this running preview. No schema repair or real-record
  change was justified or made. This is not production evidence or evidence
  about the identity/session used in the original screenshot.

The code previously mounted both paths, even with no route, and gated route
choice on optional sourcing guards. The manual command already had an
independent obligation check. The read response now uses that same check,
without granting authority from table presence or hiding retained obligations.

## Owner click-through (no SQL)

1. Open a synthetic submitted dispatch quotation in **En revisión**.
2. Open **Asignación**. With no recorded route, confirm it shows one
   **Método comercial** selector and a short prompt, not a manual warning or
   partner-proposal form.
3. Choose **Envío sin Mover**, then **Guardar ruta**. Confirm this does not
   complete Asignación and does not send anything.
4. Use **Precio y fecha** in the manual panel. Confirm the existing editor opens
   even though Asignación is incomplete. Save a valid total and appointment;
   explain any acknowledged difference from requested dates.
5. Return to **Asignación**. Review the saved amount, currency and appointment.
   Enter a reason, acknowledge that Mover/resources remain pending, and press
   **Autorizar envío manual**. Confirm the audit evidence appears.
6. Reload. Confirm the recorded route, agreement, authorization and completed
   Asignación remain. **Historial de Movers** exposes retained history without
   enabling direct/bidding commands on the manual path.
7. In **Vista previa y envío**, explicitly prepare the quotation and review the
   email. Neither action sends. A missing payment link is disclosed, not a
   prerequisite for an otherwise valid quotation.
8. Only in an outbound-paused synthetic test, exercise **Enviar correo** and
   the separate **Confirmar y enviar**. Do not use a real customer to test this.
9. On separate synthetic quotations, choose **Asignación directa** or
   **Licitación**. Confirm direct company/suitability/acceptance controls and
   bidding invitation/window/selection controls appear only on their own path.
   A disabled optional route must not disable an otherwise safe manual route.

## Safety cases covered by automated checks

- Route selection is intent, never exact-agreement authorization.
- Missing immutable guards or unreadable retained history fail closed.
- Pending/accepted Mover obligations and unresolved/sent customer commitments
  cannot be bypassed by selecting manual.
- A blocked/failed authorization does not complete Asignación or enable send.
- Uncertain route/authorization commands preserve the exact key and payload,
  including after reload; conflicts preserve drafts for explicit comparison.
- Changes to the saved agreement/job invalidate approval. Preparation binds its
  own commercial version transition explicitly, rather than accepting arbitrary
  version drift.
- A synthetic manual send creates no Mover acceptance, booking or resource hold.
  Verified-payment and deferred Operations fulfillment remain separate.
