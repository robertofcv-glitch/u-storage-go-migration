# Superadmin cleanup controls

The owner requested permanent deletion of production test quotes, users and
companies. No production record is deleted as part of implementing this feature.

## Operator flow

- Quotes: use the deletion action in the admin quote list.
- Users/companies: use the action in **Companies & users**, or their detail page.
- Open the preview first. It identifies linked quote folios with detail links,
  lists owned companies, shows affected row counts, and explains blockers.
- Delete linked quotes separately before a user or company. Company ownership
  must be removed/reassigned or the company deleted before deleting its owner.
- Type the exact displayed confirmation and enter a reason of 3–240 characters.
  This is permanent; it is not cancellation, suspension, or a recycle bin.
- Company deletion does **not** delete its members' accounts.
- User deletion removes the mapped Clerk account as well as local roles,
  memberships and identity mapping, freeing the email for registration again.
  A local-only account never causes an email-based provider search/deletion.

## Safety boundaries

- The server authorizes the real, active superadmin in the superadmin workspace,
  not `canManageUsers`, an arbitrary wildcard role, or client-submitted identity.
  Impersonation is denied. Self, superadmin and initial-admin accounts are protected.
- All permission checks are repeated at the write boundary. Preview tokens are
  signed, target/operator-bound, expire in 15 minutes, and bind a dependency
  snapshot. Changed rows require a refreshed preview and new confirmation.
- Financial, offer, payment, cancellation/refund and operational history block
  deletion. Unknown populated reference tables also block rather than silently
  following PostgreSQL cascades.
- Unattempted pending CRM work and pending pre-quote notifications are removed
  with their quote, so they cannot be delivered later. Attempted/uncertain CRM
  delivery and in-flight/uncertain email are blockers.
- Quote audit/idempotency history, deletion audit, and existing conversation/
  message history are retained. Eligible conversation foreign keys are unlinked;
  deleting accounts is not a historical-message or file-blob privacy erasure.
- The application-wide pool remains read-only. A private writer is used only
  after authorization, current preview validation and confirmation. Request
  fields are never used as SQL identifiers. Migration mode and global outbound
  email/payment safeguards remain unchanged.

## Interrupted identity deletion

The provider and local database cannot share a transaction. Before calling
Clerk, persist a recovery operation and deactivate the local account. After
provider deletion, recheck the dependency snapshot before deleting local data.
If either boundary fails, retain the inactive account and a review state.
Never report success or automatically reactivate/retry an uncertain operation.

To resume, a superadmin opens a fresh preview, reviews the recovery warning and
current blockers, and explicitly confirms again. Previously recorded successful
provider deletions are not repeated; a mapped subject already absent at Clerk
is safe to reconcile as absent. No real Clerk account was removed during tests.

## Schema and publishing

The only new table is `admin_deletion_operations`, with soft references and a
unique `(kind, target_id)` index for audit/recovery. It is excluded from reusable
launch exports. The additive development migration is
`migrations/admin_deletion_operations.sql`; it was applied only to development.
The isolated local launch rehearsal initializes the same empty table.

Startup performs a read-only readiness check. Missing storage disables deletion,
not authentication or quote reads. There is **no** production startup DDL or new
approval environment variable. Re-publish to apply the development schema diff.
Review that the schema change is only the additive audit table/index; do not
approve unrelated financial migrations or development-data replacement.

## Verification

Run the isolated deletion integration/browser tests along with the existing quote
visibility, persistence and clean-launch dataset tests. Integration tests use a
synthetic database, the real router/service, read-only application pool, and
reviewed quote guard migration. Browser tests render the real dialog with
browser-only synthetic API responses; they do not bypass real application auth.
