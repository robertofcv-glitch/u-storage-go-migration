# Superadmin cleanup controls

The owner requested permanent deletion of production test quotes, users and
companies. No production record is deleted as part of implementing this feature.

## Operator flow

- Quotes: **Cotizaciones** at `/admin/dashboard/quotes`: the explicitly labeled
  **Eliminar permanentemente / Delete permanently** action beside each quote's
  details action. It is also above the workspace in
  `/admin/dashboard/quotes/:quoteId`. These are the current routed screens,
  not the obsolete dashboard's embedded QuotesManagement component.
- Users/companies: **Empresas y usuarios / Companies & users** at
  `/admin/dashboard/usuarios` (users: `?tab=users`). Each row has a named trash
  action. The same workflow is in the identity summary on
  `/admin/dashboard/users/:userId` and organization summary on
  `/admin/dashboard/companies/:companyId`.
- Open the preview first. It identifies linked quote folios with detail links,
  lists owned companies, shows affected row counts, and explains blockers.
- Delete linked quotes separately before a user or company. Company ownership
  must be removed/reassigned or the company deleted before deleting its owner.
- Following a linked quote includes a **Return to record and refresh preview**
  action. Deleting that quote returns to the original user/company detail with
  a fresh preview open. Reviewing without deleting can use the same return
  action. Every record still needs its own exact confirmation and reason.
- A failed, stale, expired or ambiguous operation keeps the dialog open and
  blocks resubmission until the preview is refreshed. Do not assume a network
  failure means the provider account is intact; read any recovery warning.
  A missing preview after a lost response is not a deletion-success receipt:
  return to the list and ask an authorized operator to review audit/recovery state.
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
launch exports. The additive migration is
`migrations/admin_deletion_operations.sql`.
The isolated local launch rehearsal initializes the same empty table.

Startup performs a read-only readiness check. Missing storage disables deletion,
not authentication or quote reads. There is **no** production startup DDL or new
approval environment variable.

**Production rollout is still unverified and requires separate approval.**
Before enabling cleanup, an authorized operator must read-only check the
published database for all nine expected columns (`id`, `kind`, `target_id`,
`actor_id`, `state`, `reason`, `details`, `created_at`, `updated_at`) and the
unique `(kind, target_id)` index on `public.admin_deletion_operations`.
If absent, separately approve only the additive SQL in
`migrations/admin_deletion_operations.sql`, review the resulting schema diff,
and arrange the approved rollout/restart so readiness is rechecked.
Do not approve unrelated financial migrations or development-data replacement.
No production schema change, publication, or production deletion is part of this
implementation. An absent table/index must continue to disable deletion.

## Verification

Run the isolated deletion integration/browser tests along with the existing quote
visibility, persistence and clean-launch dataset tests. Integration tests use a
synthetic database, the real router/service, read-only application pool, and
reviewed quote guard migration. Browser tests render the real dialog and canonical
list/detail pages using the real query hooks, Wouter routing and layouts with
browser-only synthetic API responses and a test-only provider alias. They do not
bypass application authentication.

### Cleanup integration verification (2026-10-22)

- `server/adminDeletion.browser.test.ts`: shared dialog confirmation, blocked
  links, unavailable/denied capabilities and Spanish/English phone layouts.
- `server/adminDeletionRouted.browser.test.ts`: actual current quotes list and
  details, both canonical organization tabs and details, separate linked-quote
  cleanup then parent deletion, fresh lists/counts, double click, failed
  refresh, stale preview, uncertain provider result, recovery warning, browser
  back, same-session impersonation change with an in-flight preview, unauthorized
  controls and missing schema.
- `server/adminDeletion.integration.test.ts`: actual router/service on a fresh
  synthetic database; repeated authorization, protected targets, expiry,
  target-bound tokens, financial/unknown-reference blockers, audit retention,
  concurrent requests and mocked Clerk recovery/404 handling.
- Also run quote-workspace browser, quote visibility, quote persistence repair,
  clean-launch dataset tests, `npm run check` and `npm run build`. Results and
  any remaining workspace-wide check blockers are recorded in the task handoff.

Recorded results:

- All seven listed isolated test files passed (24 tests including integration
  subtests). The routed suite also checks leaving a detail while deletion is
  pending: late success refreshes the list without redirecting the operator.
- `npm run build` passed. Existing bundle-size and CommonJS `import.meta`
  warnings remain.
- `git diff --check` passed.
- Completion review identified two previously deleted but still referenced
  runtime assets: `brand/v1/logos/official-reverse.svg` and
  `brand/qr-truck-cartoon.webp`. Both were restored unchanged from project
  history. `server/quotePdfAssets.integration.test.ts` verifies image decoding
  and real legacy quote PDF generation in Spanish and English with a synthetic
  quote; no email delivery is invoked.
- `npm run check` passed after synchronization with the main project's completed
  database-audit fix. Before synchronization it reported that unrelated logging
  event-type error; the incoming main version fixes it. Both
  `server/adminDatabase.browser.test.ts` and `server/adminDatabaseAudit.test.ts`
  also passed after conflict resolution (four additional tests).
- Restarting `Start application` failed its existing clean-launch preparation
  guard: the private setup-only dataset/rehearsal is unavailable in this fork.
  The app-preview screenshot therefore failed with connection refused. No
  launch safeguard was bypassed, restored data used, or private dataset generated
  to work around it. A Spanish mobile screenshot of the actual routed deletion
  dialog was captured and visually inspected within the synthetic browser suite.

**Not verified by synthetic evidence:** a real active superadmin session and
ordinary/impersonated sessions at the published origin, hosted Clerk deletion/
re-registration, and published database readiness. Those checks require a
separately approved disposable account/quote plan; never test with existing
production records. The signed-in production UI is not verified by an anonymous
preview screenshot.
