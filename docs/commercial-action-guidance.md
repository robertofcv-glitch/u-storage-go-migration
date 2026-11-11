# Commercial actions and contact updates

## Authority and blocker inventory

The guidance reads the existing action guards. It does not authorize actions,
complete checks, save drafts, send messages or reconcile payments.

| Action area | Existing authoritative requirement | Local guidance |
| --- | --- | --- |
| Assisted capture, next/submit | Existing form schema, contact requirement, coverage, current catalog, persistence and estimate readiness | Existing field messages and focused validation; action-adjacent validation/pending/retry summary. Optional empty values are not made required. |
| Nueva → En revisión | Current stage/version/owner, current staff authority, explicit transition reason | Reason feedback, pending verification, stale-confirmation warning and retry. |
| Cliente | Durable customer association, active customer, collision checks, unprotected source, signed matching impact evidence | Unchanged/editing/review-ready/pending/saved state; field-specific validation; explicit preview then save. |
| Ruta y bodega | Saved scope, configured city authority, documented access and existing storage requirements | Access-field guidance, save-before-confirm guidance and city prerequisites. |
| Inventario y adicionales | Existing inventory/scope evidence, catalog availability and quantities | Save-before-confirm guidance, existing catalog errors and quantity/reconfirmation blockers. |
| Estimación | Saved confirmed contact/route/inventory/scope and origin city; current review version | Adjacent prerequisite list with a route to the required collapsed step. |
| Asignación | Existing sourcing route, eligibility, acceptance and internal-allocation authority | Retains the previously implemented sourcing guidance; preparation links back to this step. No sourcing rules were changed. |
| Precio y fecha | Existing decimal, price explanation, approved defaults/payment setup, cities and local-time evidence | Field-specific messages and adjacent save blockers. Optional exclusions remain optional. |
| Vista previa y envío | All existing confirmations, general call summary, current calculation/allocation/price evidence, unchanged saved draft, frozen revision, delivery authority | Adjacent list of prerequisite steps; existing frozen-send controls stay enforced. |
| General call comment | Existing minimum length, expected review/call version, authority and exact retry identity | Length guidance, pending status, local save failure, explicit conflict recovery. |
| Sent contact, funds and confirmation | Current offer revision, current permissions, exact message preview, receipt fields, verified funds and financial eligibility | Local required-value guidance, pending-operation status and separate recording/verification/confirmation labels. |
| Manual transition, reopening and loss closure | Existing stage/version/evidence guards, current permissions and explicit reason/category | Adjacent required reasons and navigation to the relevant field; no financial or stage bypass. |

## Contact failure evidence and repair

The fully provisioned integration baseline passed. A schema-only inspection of
the development target found that commercial-contact storage was absent.
Applied the existing additive migration `0078_customer_commercial_contacts.sql`
to development only. No production queries, data edits, startup DDL or outbound
sends were performed. The schema already existed in the Drizzle source; normal
schema rollout must include that table.

The regression deliberately removes the fixture's table, verifies the explicit
unavailable result, then applies that same migration and exercises authenticated
preview and save. It also verifies late-failure rollback, stale/expired/replayed
evidence, concurrent saves, protected records, customer-identity collisions,
unchanged authentication email/identity and immutable prepared offers.

This establishes a reproduced development failure, **not** a proven cause of
the original production screenshot. Other failures retain an unavailable
response with a support reference and privacy-safe structured classification.
No valid field is marked as missing because a service failed.

Preview authority expires after ten minutes and is bound to the actor, source,
customer, edited values, affected/protected records and current versions.
Changing a draft or receiving a conflict requires an explicit new review.

## Click checklist after the normal merged release

### Contact storage rollout verification

A later production contact-preview failure was correlated to the explicit
`CONTACT_SETUP_REQUIRED` event. Read-only catalog checks confirmed the contact
table was absent in production **and** the main development database, despite
the schema declaration and earlier task-local preparation. Reapplied only the
existing additive `0078_customer_commercial_contacts.sql` to main development.
No customer records were changed. Production requires the normal Publish schema
diff; a code merge alone does not establish database parity.

Contact confirmation remains blocked when saved name, valid email or phone is
missing. The checkbox now explains the required review/update sequence instead
of sending a request that can only return a generic conflict. Complete saved
contact can still be confirmed without editing.

### Confirmations across mounted sections

Visited guided sections remain mounted and share the same server review. Form
hydration can suggest a requested appointment, resolve cities and normalize
amounts even when no administrator edited a field. Compare actual local edits
against that hydrated form when deciding whether a newer server version can
be adopted. Keep the separate comparison against persisted preparation for
offer readiness: suggestions are never proof of a saved final agreement.

The browser regression mounts contact, route, inventory and price together
with no saved preparation, confirms the first three sequentially, and reloads
to verify saved checks. A deliberate price edit remains preserved and conflicted
when another section saves. Missing inventory/scope shows local prerequisite
guidance rather than making a confirmation request that must fail.

Resolved route-city labels are not persisted city evidence. When valid cities
are displayed but differ from the saved review, **Guardar ciudades** explicitly
saves them without manufacturing an address confirmation. A changed city can
invalidate the existing route check, which must then be confirmed normally.
Estimation lists missing customer, address, inventory/scope and city requirements
separately and links each to its owning section; it never substitutes a
historical range when no current applicable range is verified.

Use an authorized administrator and synthetic/internal test opportunities.
No database queries are needed. Do not send to a real customer or activate a
provider as part of this check.

1. Open an En revisión opportunity. The original values show as saved with no
   pending changes; “Revisar cambios” is disabled with a visible explanation.
2. Edit a required contact value to an invalid value. Review should focus that
   input and explain the problem beside it. Correct it; the error should clear.
3. Edit valid values and choose **Revisar cambios**. Confirm affected and
   protected records and the before/after values. Nothing should have saved yet.
4. Choose **Actualizar datos**. Reload the opportunity and an eligible sibling.
   The saved values should remain. Protected records, sign-in email and frozen
   offers/recipients must remain unchanged.
5. Edit after reviewing the impact. The save action must disappear until another
   review. An expired or conflicting review must not save automatically.
6. In a separate test session, interrupt the preview request. The draft must
   remain; the local error must say nothing was saved. Restore connectivity and
   review again. Valid inputs must not be highlighted as missing.
7. Try Nueva without a reason, a short general call comment, incomplete access
   information, an estimate before confirmations, and preparation before the
   call/price/allocation evidence is ready. Each blocker must be visible near
   its action, with a usable route to the missing requirement.
8. Follow a prerequisite link into a collapsed review step. It must open and
   receive focus without losing the contact or price draft.
9. On a synthetic sent opportunity, inspect incomplete contact/receipt,
   confirmation and manual-loss forms. Required values must be explained;
   recording evidence must not claim to verify payment.
10. Repeat in Spanish and English, using Tab/Enter, a narrow viewport and 200%
    text zoom. Check that fields, guidance and action labels remain reachable.
