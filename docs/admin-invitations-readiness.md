# Administrator invitations and approval readiness

## Scope and release status

Implemented in the existing Companies & users → Administrators view. This is
application authorization, not Clerk invitations or company membership.
Ordinary verified clients start immediately. Uninvited eligible employees submit
an application; a non-impersonating effective superadministrator selects an active
assignable role before approval. Pending/denied applications do not remove client
access. Company membership links do not send email or grant platform roles.

**Not a live-provider readiness claim.** Isolated tests substitute Clerk and email
transport, use synthetic records and disposable PostgreSQL databases, and deny
external network calls. No customer/staff invitation was actually sent. No
production migration, data repair, deployment, global outbound activation or
Clerk tenant configuration change is part of this work.

## Schema and configuration prerequisites

1. Review the additive migration `migrations/0023_platform_invitations.sql` against
   the target schema. Apply it through the separately authorized release process
   before enabling this screen. Preserve existing records and tables; do not
   accept unrelated renames/deletions. The application does not run this DDL at
   startup. Existing authentication must not depend on this feature's new table.
2. Verify its nullable, non-cascading user references and partial unique pending
   email index. Intent/consumption evidence survives account deletion; deletion
   unlinks issuer/acceptor references. A missing issuer cannot authorize a grant.
3. Review `APP_URL` as the canonical HTTPS application origin (origin only, no
   path, credentials, query or fragment). Never derive it from request Host or a
   caller-supplied redirect. Without a valid configured origin, sending is
   visibly blocked; drafts and existing client authentication remain usable.
4. Retain migration/outbound safeguards, the approved shared-mailbox binding,
   mailbox generation/cutoff/recipient restrictions and transactional email
   policy. The invitation feature does not enable any of these controls.
5. Keep new invitation data excluded from setup-only clean-launch exports. If
   rehearsing an existing disposable preview, install the additive migration
   explicitly on that verified loopback rehearsal database, never the restored
   source or production database.

## Lifecycle and recovery

| State | Meaning / safe next action |
| --- | --- |
| Not invited | Saved name, corporate email and role only. No account or access created. Explicit Send is required. |
| Blocked / not sent | Origin, mailbox or outbound policy prevented a send. Fix only through the approved release process, then explicitly send/replace. |
| Queued | Durable local send intent was committed. It can also mean the process stopped before its outcome was recorded. It is not evidence that a worker will retry. |
| Provider accepted | Gmail transport returned acceptance evidence. This is **not** inbox delivery, reading or invitation acceptance. |
| Failed | A definitive provider rejection was observed. Explicit replacement/resend creates a new version and invalidates the old link. |
| Uncertain | The provider outcome could not be confirmed. Do not blindly resend or edit. Reconcile the existing support-email intent/provider evidence under separate authorization. |
| Accepted | An immutable historical consumption, not proof that the account still has access. Revisiting cannot restore later-revoked permissions. |
| Revoked / expired / replaced | Cannot activate access. A deliberate new invitation or replacement is required. |

Queued/uncertain sends can be revoked to disable the capability; revocation does
not recall an email already accepted by Gmail. Do not treat a new draft as a
retry of an ambiguous send. Review first; if the owner deliberately authorizes a
replacement, revoke the old capability and record the reason/evidence separately.
There is no automatic retry or reconciliation job for this workflow.

Editing email, name or role invalidates the current link. Version checks reject
stale forms and double clicks. Role/module identity is snapshotted; pending grants
fail closed if the definition or selected policy changes. Existing staff,
partner-workspace identities, legacy policy records and subject/email collisions
require explicit operator review rather than role replacement or email linking.

Invitation secrets exist only transiently in memory/email HTML. The application
stores a hash, strips the URL fragment before rendering auth/analytics, excludes
the acceptance/auth pages from application analytics, and exchanges the capability
for server-held session context behind an HttpOnly/SameSite preferences cookie.
Only the fixed local `/admin-invitation` return path is stored in browser session
storage. No invitation token is stored there or in local storage.

## Evidence and repeatable checks

Relevant isolated checks:

```sh
node scripts/run-isolated-tests.mjs \
  server/platformInvitations.integration.test.ts \
  server/platformInvitationsExisting.integration.test.ts \
  server/platformInvitations.browser.test.ts \
  server/staffAccess.integration.test.ts server/staffAccess.browser.test.ts \
  server/authRedirect.test.ts server/authRedirect.browser.test.ts \
  server/clerkAuth.integration.test.ts server/clerkIdentity.test.ts \
  server/platformAdmin.test.ts server/adminDeletion.integration.test.ts \
  server/freshLaunchDataset.test.ts
npm run check
npm run build
```

These cover save-before-send, no synthetic users, eligible roles/domains,
authorization, concurrent duplicate drafts, blocked sends, double clicks,
definitive failure versus uncertainty, replaced/edited/revoked/expired links,
existing-client and new-signup acceptance, wrong/unverified/changed primary email,
inactive account/role, revoked issuer authority, staff collisions, concurrent
claims, consumed replay after access removal, audit rollback, client role
preservation, fresh permission reads, mobile UI, local auth return paths and
clean-launch/deletion classification. Existing durable-mailbox tests separately
cover transport dispatch restrictions and ambiguous provider outcomes.

Local verification on 2026-10-22: all 13 relevant isolated test files passed
(the invitation integration file was rerun after correcting its expected inactive
account response to the existing identity bridge's HTTP 401 contract).
Type checking and the production build passed. Existing build warnings about
large client chunks and `productionSeed.ts` CommonJS/import.meta remain.
The application workflow started cleanly, and the public missing-context
acceptance/recovery screen was visually checked at mobile size. Signed-in UI was
verified only with the isolated browser fixtures, not a real Clerk session.
The additive migration was applied explicitly only to the marker-verified
loopback clean-launch preview; source and production databases were not changed.

The component browser fixture supplies signed-in identity and fake API results;
it does **not** establish a real Clerk session, verification email delivery,
cookie behavior on the published domain or real inbox delivery.

Existing-platform delivery additionally runs against an isolated general pool
with `default_transaction_read_only=on`. The approved queued invitation selects
an account-management writer only for its support-email persistence and exact
durable operation identity. It does not change the ordinary database pool,
mailbox activation, recipient restrictions, migration mode or outbound policy.
The injected Gmail test covers actual durable dispatch and accepted evidence,
while proving unrelated SQL/durable operations remain blocked before, during and
after dispatch. This test and the invitation/transport regressions passed after
the scoped-writer change; type checking and the build passed again. The required
color logo is retained as a source asset, not just a generated build copy.

## Existing administrators missing client access — reviewed repair approach

Do not run a startup backfill or silently modify historical/live accounts.
Supported future grants, selected-role edits and permission edits preserve the
client role. Initial-superadmin bootstrap retains its existing one-time guard.

For historical repair, obtain separate owner authorization:

1. Run a read-only inventory of active accounts with an active admin/platform
   assignment and missing/inactive `client`. Include exact user/role identifiers,
   existing policy, activity state and duplicate role evidence in a private
   review artifact, not logs or committed documentation.
2. Present the exact proposed before/after diff: only add/reactivate `client`;
   do not change platform assignments, module definitions, legacy permission
   booleans, partner memberships or account activation.
3. Resolve duplicate/ambiguous rows and inactive accounts individually. Approve
   an exact target list, environment, backup and rollback plan.
4. Apply only that list transactionally, lock each account and revalidate its
   state, record actor/audit evidence, then compare the final diff. Do not infer
   staff authorization from an email domain.
5. Verify client switching and unchanged restricted module access with real
   authorized sessions. This repair has **not** been applied to live records.

## Separately authorized real-provider acceptance checklist

Use only owner-designated controlled accounts/recipients and the approved
published origin. Record environment and evidence without secrets.

- [ ] Approve the additive schema, trusted origin, controlled recipient and
      existing mailbox policy for this test; do not enable outbound globally.
- [ ] Effective non-impersonating superadmin saves a draft. Confirm visible Not
      invited, intended role, no Clerk/local account created and no email send.
- [ ] Explicit Send produces one durable support-email intent. Verify sender,
      actual provider identifiers and eventual controlled inbox receipt separately.
      Verify branding, correct HTTPS origin and expiry in the received email.
- [ ] Fresh recipient opens the link, completes real Clerk signup and primary
      email verification using a supported method. Context must survive external
      auth and page refresh without exposing a token in storage, analytics or logs.
- [ ] Already signed-in recipient sees application-owned acceptance/recovery, not
      another profile/password/Google-linking/staff-onboarding gate.
- [ ] Existing verified client accepts into the same local account. Selected
      platform modules and client role appear on a fresh identity read without
      signing out; landing area is permitted and client switching works.
- [ ] Wrong primary email, unverified email, changed identity, inactive account,
      existing staff policy, inactive/changed role and revoked issuer cannot grant.
- [ ] Replaced/revoked/expired links fail. Two concurrent accepts yield one grant.
      Revisit consumed link after revoking access: no privileges are restored.
- [ ] Eligible uninvited staff apply; owner chooses a role or denies with a reason.
      Pending/denied applicants can still use their permitted client dashboard.
- [ ] Restricted-role and impersonating sessions cannot manage invitations or use
      legacy grant routes. Company invitations do not affect platform permissions.
- [ ] Pause/block and simulated safe failure recovery show truthful states.
      Reconcile any real ambiguous result before another send; never force retry.
- [ ] Confirm current accepted/revoked history, no raw token in application audit
      or browser persistence, and no unrelated production/data/outbound changes.

Leave missing evidence unchecked. A mocked result is never a substitute for any
of these published-origin, Clerk or inbox checks.
