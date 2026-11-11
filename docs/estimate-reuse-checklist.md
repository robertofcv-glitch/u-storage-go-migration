# Original estimate reuse — release click checks

After this change is merged and included in an approved release, sign in with a
Commercial account allowed to edit quotes. No database queries are needed.
Use synthetic quotes; do not send customer messages as part of this check.

1. Open an **En revisión** quote whose original intake calculation preserved
   addresses and inventory. In **Estimación**, expect one applicable original
   range and **“Sin cambios; se conserva el rango original”**. The step is
   complete without clicking **Recalcular rango**.
2. Confirm Cliente, Ruta and Inventario without changing saved values. Open and
   cancel editors, save a general call comment, correct a synthetic contact and
   change the agreed commercial appointment. The preliminary range stays current.
   Independent confirmations and final price/date may need saving again.
3. Change only a saved origin or destination address. Estimación names the
   changed endpoint, shows no current range, and allows **Recalcular rango** once
   the existing route/city and review requirements are satisfied. Calculate once.
   The result becomes current; opening the step again does not calculate again.
4. Change only an inventory quantity or item. Expect the same deliberate
   recalculation flow with **inventario** as the reason. An unchanged/no-op save
   or reordered inventory must not require another estimate.
5. Restore the original saved addresses/endpoints and inventory exactly.
   Estimación should reuse the original range, not the last recalculated amount.
6. With eligible reused evidence, complete the independent scope/add-on, sourcing,
   approved commercial terms, price and city-local appointment requirements.
   Save **Precio y fecha**, prepare the offer and open its preview. There must
   be no requirement to recalculate unchanged inputs. Do not click send.
7. Open a genuinely historical quote without original input snapshots. Expect
   the specific evidence-unavailable explanation, not a manufactured original
   range or an unsolicited estimate. New preparation/sending must remain blocked.
8. Check a narrow phone-sized window and both Spanish and English. Use Tab and
   Enter to open **Historial y detalles**. Original/previous ranges and calculation
   metrics should be secondary. Check that an already-sent synthetic offer retains
   its frozen content and cannot be changed through these controls.

Automated isolated tests cover sending through injected synthetic transports,
repeat/concurrent calculation requests, stale versions, pricing failures and
retained-commitment locks. These checks do not authorize live pricing changes,
real messages, production repairs or publication.
