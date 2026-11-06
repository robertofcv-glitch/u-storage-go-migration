# Fresh-launch readiness — 2026-10-12

**Prepared for isolated rehearsal; not authorized or declared ready for publication.**

> Current live platform (existing-platform mode): the main database connection
> saves normally; roles and permissions control changes, and `MIGRATION_MODE`
> only pauses outgoing services. After republishing, follow the browser
> checklist in [`START_HERE.md`](../START_HERE.md#live-platform-saving-existing-platform).
> The clean-launch notes below are historical/optional.

Administrator invitation schema, safety controls and separately authorized
real-provider checks: [`admin-invitations-readiness.md`](admin-invitations-readiness.md).
These features do not enable email or authorize production schema/data changes.

Navigation stability evidence and remaining real-session limitations:
[`dashboard-navigation-readiness.md`](dashboard-navigation-readiness.md). This
local pass does not change any publication, data or outbound-service approvals.

The fresh-launch policy supersedes account-preserving migration and historical
row-count parity as destination requirements. Historical source discrepancies are
preserved, not repaired or copied into the launch.

## Evidence

- Source metadata/count queries use repeatable-read/read-only transactions and
  roll back. All 95 current public tables have an explicit classification.
  New/unexplained tables block export.
- Protected destination `.migration-private/fresh-launch/` contains the private
  reviewed manifest, asset review, approval digest, dataset, per-table SHA-256/count
  fingerprints and rehearsal result. These files are ignored and not deployed.
- Retained-data calculation evidence is in private `catalog-calculation.json`:
  an actual clean-preview API call used retained category measurements/pricing,
  selected a retained truck and returned a positive MXN range without calling a
  route provider. Controlled-provider signed-in browser journeys separately
  cover complete quote creation and authenticated customer/mover/admin pages.
- Type checking/build pass. The full isolated suite passed before the final
  frontend account-status changes; affected identity/dataset tests and the final
  desktop/mobile browser journeys passed after those changes. Actual hosted
  signup/inbox recovery is not claimed by those fixtures.
- Authenticated database/support archive hashes match the recorded originals.
  A separate disposable backup restore matched every recorded archive table count.
- Separate clean initialization retained 36 setup tables / 766 rows, preserving
  catalog identifiers and FK dependencies. No old users, commercial records,
  company/partner operations, queues, personal uploads or historical analytics
  were imported. The credential registry has zero exported credential rows.
- 134 reviewed public runtime/image assets are packaged privately; nine retained
  data image references resolve locally or have checked public copies.
- Fresh managed Clerk was provisioned without a user-copy helper. Canonical
  hostname-key/proxy/path routing is used. App roles are database-backed.
- Synthetic identity tests cover verified/unverified email, exact admin address,
  retries/races, immutable first-email eligibility, disabled users, revocation,
  and rejection of legacy/browser-supplied identity assertions.
- Isolated browser tests use a **controlled Clerk provider**, real frontend pages,
  real APIs and synthetic PostgreSQL records. They are not real email-delivery,
  password recovery or provider verification evidence.

## Required production-only checks

No deployment and no production database currently exist in this workspace,
according to refreshed official metadata. There is no published URL to register.

1. Owner must separately authorize production data initialization, publication,
   outbound activation and domain cutover.
2. Choose an **empty** first production database in Publish. Never choose copying
   the restored development data. Review the exact managed schema diff before
   approval; all auth/worker/delivery schema and constraints must be present.
3. Reconcile secret/provider configuration securely without exporting credentials
   or silently switching the selected Claude billing source. Stripe/Gmail/
   WhatsApp/CRM remain inactive and their external history is not deleted.
4. Verify actual environment-specific Clerk email/password signup, verification,
   recovery, sign-out and revoked-session rejection. Actual inbox verification
   and recovery were not exercised by the isolated provider mocks.
5. Verify initial verified admin signup in the correct Clerk environment and
   root workspace access. No predefined account/password is installed.
6. Check all deployed assets, canonical/SEO/QR references, embedding behavior,
   anonymous drafts and clean client/mover/admin data-backed pages.
7. Perform a read-only post-import fingerprint/empty-history audit **before**
   accepting signup. Keep migration mode enabled until activation approval.

See [the runbook](fresh-launch-runbook.md). Production DDL belongs to approved
Publish; initialization is data-only and refuses a populated/unknown target.
