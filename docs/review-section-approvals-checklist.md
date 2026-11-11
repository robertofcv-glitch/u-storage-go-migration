# Independent review approvals: click-through verification

Use an authorized staff account and an **unsent, unpaid** dispatch quote in
**En revisión**, after these changes are merged and included in a normal
republish. No database queries are needed. Do not send a real customer message.

1. **Leave all sections unchecked.** In Ruta y bodega, verify the saved
   addresses. If the origin city is only displayed as a suggestion, select the
   correct configured city and use **Guardar ciudades**. Leave Ruta unchecked.
   Ensure the quote has a valid saved inventory and the origin city's pricing
   is configured by an authorized administrator.
2. **Recalculate independently.** Open Estimación and click **Recalcular rango**.
   It should use saved information with Cliente, Ruta and Inventario unchecked,
   and leave every approval unchecked. Repeat from **Detalles completos**.
3. **Save price before approving the estimate.** In Precio y fecha, enter a
   valid final total, currency and future appointment. Supply an explanation if
   the service amount is outside the applicable range. Click **Confirmar acuerdo**.
   The agreement should save without checking Estimación or another section.
4. **Confirm and withdraw in any order.** Confirm Inventario, then Cliente,
   then Ruta and Estimación. Withdraw a sibling approval. The saved agreement,
   result and other approvals should remain; final preparation must still be
   blocked while a required approval is missing. Reload and verify the state.
5. **Protect unsaved edits.** In Detalles completos, edit an access note without
   saving it. Recalculate and confirm Estimación. The note should remain local,
   not appear as saved, and not block either saved-information action. A newer
   server version should require explicit conflict recovery before saving the
   old editor; do not silently overwrite another staff member's changes.
6. **Require a fresh estimate approval.** Recalculate the same saved inputs
   again. Even if the amounts match, Estimación should become unchecked and the
   price agreement require renewed confirmation. Missing saved addresses,
   inventory, origin city or configured city pricing should block only the
   action that needs them and explain the correction.

**Sending remains separate:** preparation/preview/sending still require complete
current review evidence, approved commercial settings, and either valid sourcing
or the separately authorized deferred-Mover route. This checklist does not
authorize publication, payment-provider activation, or customer messages.
