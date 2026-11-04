# Administrator invitation registration and automatic activation

Administrator access is preallocated by the administrator. Verified registration
or matching sign-in through that invitation implicitly accepts the allocation.
There is no recipient acceptance button, consent page or success/continue page.
This supersedes the older explicit-acceptance requirement **only for platform
administrator invitations**; company and Mover invitations are unchanged.

The application journey now:

- Exchanges the scrubbed email fragment for server-held preferences-session
  context. Opening the link/status GET alone does not grant access.
- Offers Create account first, with existing-account sign-in secondary. Invited
  signup mounts the installed Clerk `SignUp` directly, without the standalone
  application name form. Clerk owns password input, verification subroutes,
  registration persistence and session activation; the app does not implement
  passwords or call signup again during continuation.
- Uses the installed component's `forceRedirectUrl` and cross-flow
  `signInForceRedirectUrl`/`signUpForceRedirectUrl` to pass through the shared
  continuation route back to the invitation. It waits for provider readiness;
  when returned without an active session it opens sign-in, never signup again.
  A fixed navigation-only query hint supports sign-in switching without exposing
  the capability. The stored return hint is retained through identity/permission
  remounts and cleared on workspace navigation, not before invitation arrival.
- Lets Clerk collect names when its tenant requires them. Those provider names
  still pass through ordinary verified local provisioning. The inviter already
  supplied a required full name; activation fills an absent local display name
  from that allocation, without replacing existing names or using names as
  identity/authorization evidence. No provider setting was changed.
- Validates invitation context before mounting invited auth; missing, expired or
  replaced context returns to application recovery, never a fresh signup.
- Waits for provider readiness and local verified identity, then makes the same
  authenticated transactional activation POST automatically. All existing
  email/subject, account, issuer, role-policy, staff-collision and audit checks
  remain authoritative. Ordinary customer signup does not activate staff access.
- Rechecks status before retries and after activation. Only the bound verified
  recipient receives `canContinue` for a consumed invitation. This is permission
  to refresh **current** authorization, not to rerun the grant. Concurrent
  transactions still permit one grant/audit; replay cannot restore revoked roles.
- Opens the first currently permitted workspace directly after a fresh identity
  read. Slow synchronization and failed/ambiguous reads keep application progress
  or retry recovery, not a registration/login loop.
- New invitation emails describe automatic activation. The composition revision
  is advanced with its persistence guard; older queued messages cannot silently
  borrow the new wording or send identity. Historical sent evidence is unchanged.

Application defects verified during inspection: the previous standalone name
form kept progress only in component state; invitation return intent was removed
before destination arrival; and an activation-success/identity-refresh-failure
had no reliable automatic continuation. These explain risks, not a proven
diagnosis of the reported live-provider sequence.

The isolated `adminInvitationSignup.browser.test.ts` uses actual auth, invitation,
query and routing components with a **synthetic Clerk boundary**. It covers
password-oriented signup, required verification before any activation, subroute
reload, signup/sign-in switching, a simulated provider-required subsequent
sign-in, provider/local-identity delay, identity retry, automatic signed-in
activation, ambiguous POST outcome, refresh failure, concurrent tabs, remounts,
consumed recovery and missing/mismatched/expired/revoked context. Existing
integration tests exercise real disposable PostgreSQL grant/audit transactions
and server identity checks. None of these prove hosted Clerk password signup,
real verification delivery, automatic session creation, or published-origin
cookie behavior.

Repeat the focused regressions with `npm run test:administrator-invitation-signup`,
then `npm run check` and `npm run build`. The browser entry includes the real
session-scoped query boundary and permission-scope remounts. Cookie-context
establishment is joined across those remounts so slow preparation cannot be
mistaken for a missing invitation.

Separately approved real-provider enrollment verification remains open in the
existing release checklist below. Do not create real accounts, send invitations,
change provider configuration or publish as part of application-code validation.

Validation on 2026-11-04: all nine focused isolated files passed, together with
type checking, the dropdown audit, production build and whitespace checks. The
final continuation-route adjustment was additionally checked by rerunning the
three affected browser files. Build warnings remain the existing large-chunk
and seed CommonJS/import.meta warnings. The preview restarted cleanly and the
public missing-context recovery page was visually checked at 390×844. Signed-in
behavior was exercised only through synthetic browser/provider fixtures, not
visually verified with a real signed-in Clerk account. No production/schema or
provider-configuration changes, real enrollment, real email or publishing were
performed.

# Individual invitations and CSV onboarding in the isolated preview

The preview failure reported on 2026-10-28 was correlated to its exact support
reference: invitation-history reads failed with PostgreSQL `42P01`. The existing
marker-verified loopback preview had no `platform_invitations` table. Its launcher
now installs the existing reviewed invitation and delivery-evidence migrations
only after validating the prepared preview marker. The source/managed database
and production are not targets of that launcher change. This creates no people,
grants, invitation rows or outbound messages.

The existing individual save/edit/send/revoke/accept flow remains authoritative.
CSV onboarding is a client-side review over those same endpoints, not a separate
bulk grant, identity store or email transport:

- Use a UTF-8 `.csv` with `fullName,email,roleSlug` headers (reordering is allowed).
  Comma and semicolon delimiters, BOM, CRLF, quoted commas and escaped quotes are
  supported. Download the template in the import dialog and use its displayed
  assignable role slugs.
- Limits: 100 recipients and 256 KiB. Every duplicate email within the file is
  blocked. Existing draft/pending emails, non-corporate addresses, invalid names,
  malformed emails and unavailable roles are marked before saving.
- Save valid drafts is explicit and sends nothing. The server rechecks all
  permissions, current role policy and pending-email uniqueness for each row.
- Sending the saved drafts is a separate confirmed action, gated on the existing
  invitation-only delivery readiness. Results are shown per recipient; provider
  acceptance never means delivery or recipient acceptance.
- Session/account/active-role/impersonation changes retire the import context.
  Interrupted or uncertain operations cannot be blindly replayed from that batch;
  review the canonical invitation history instead. A 401/403 stops the batch.
- The isolated preview's existing outbound guards remain enabled. No real
  invitations were sent during repair or tests.

Verification: the invitation-load, invitation lifecycle, existing-platform
scoped-writer, invitation-only transport and real-component browser suites pass
in disposable fixtures. Three CSV parser tests also pass, along with TypeScript
and the dropdown audit. Browser coverage includes Spanish/mobile and
English/desktop import review, saving only valid rows, separate confirmed sends,
provider-status wording, denied batch termination and uncertain-create replay
prevention. The permission-denial fixture explicitly grants its disposable reader
access to audit evidence so role-retirement checks cannot mask the table being
tested. No application grants were broadened. The signed-out invitation landing
was visually checked; a real signed-in manager session was not visually verified.

# Administrator invitations and approval readiness

## Owner-approved invitation-only sending

Administrator invitations have a separate production-only delivery capability.
It does **not** disable `MIGRATION_MODE`, enable general Gmail sending or intake,
activate background workers, or replay existing mail/CRM/payment queues.

Release prerequisites:

- Publish the reviewed additive invitation, delivery-operation and support-email
  evidence schemas. Development preparation is not a production migration;
  there is no startup schema creation.
- Production configuration must have `ADMIN_INVITATION_EMAIL_ENABLED=true`,
  `ADMIN_INVITATION_GMAIL_CONNECTION_ID` bound to the approved Gmail connection,
  and `APP_URL` set to the verified published HTTPS origin.
- The attached Gmail binding must remain unique and its primary profile must
  match the approved platform sender. Readiness and dispatch verify this binding.
- Only a current, explicitly queued invitation with its matching token, version,
  corporate recipient and expiry can use this capability. The application still
  requires superadmin authorization to save and send invitations.

The dedicated sender builds its own administrator-invitation template and
recipient from that persisted record. It cannot send arbitrary business emails.
New email evidence is stored in the shared support conversation tables, while
mailbox read/send activation flags remain disabled. A successful provider result
is **Gmail acceptance**, not proof of recipient inbox delivery.

The invitation panel reports readiness separately from roles/history. An
unavailable sender must not hide account roles or silently claim success.
Missing schema or invalid binding disables sending, but saving drafts remains
available. Unknown provider outcomes remain in review and cannot be automatically
resent. No real recipient is contacted by the test suite.

Verification:

```sh
node scripts/run-isolated-tests.mjs \
  server/platformInvitationOnly.integration.test.ts \
  server/platformInvitations.integration.test.ts \
  server/platformInvitationsExisting.integration.test.ts \
  server/platformInvitationsLoad.integration.test.ts \
  server/platformInvitations.browser.test.ts
```

## Scope and release status

Implemented in the existing Companies & users → Administrators view. This is
application authorization, not Clerk invitations or company membership.
Ordinary verified clients start immediately. Uninvited eligible employees submit
an application; a non-impersonating effective superadministrator selects an active
assignable role before approval. Pending/denied applications do not remove client
access. Company membership links do not send email or grant platform roles.

The owner's clarified acceptance scope is application-level superadministrator
recognition and invitation availability; a live delivery test is **not** a
prerequisite to completing that code verification. The existing assigned
`super_admin` role with its approved `*` policy works independently of the legacy
`isSuperAdmin` flag. The explicit legacy grant remains supported only with an
active admin assignment. No separate invitation feature flag needs activation.
The admin directory displays the panel for effective `*` permissions outside
impersonation; the API independently rechecks an active account, effective active
superadmin role and policy before listing, saving or explicitly sending.

Focused disposable-database regressions separately test modern-only and
legacy-only grants, rejection of a role name without its approved policy,
inactive accounts, restricted active contexts and impersonation. An explicit
authorized send reaches only an injected fake transport; no real recipient is
contacted. This verifies code behavior, not resolution of the screenshot's live
503. Missing database prerequisites must remain visible rather than being
bypassed to enable a button.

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

### Invitation-panel runtime diagnosis and separately approved remedy

Read-only inspection on 2026-10-22 found `public.platform_invitations` absent
in the preserved **development** database, while `platform_roles` and
`platform_role_modules` exist. This is a verified prerequisite failure there,
not proof of the published database's state. The clean-launch preview uses a
different database; a working preview does not establish production readiness.

Production database inspection was refused by the platform because this task
session has no authenticated production database access. Deployment metadata
reports a public, successful autoscale build; an anonymous GET to the published
invitation endpoint returns 401. The telemetry readers reported no deployment
despite the metadata result. Subsequently the workspace's saved deployment-log
snapshot confirmed two invitation-list 503 responses at 21:32:27 and 21:32:41 UTC,
but neither request has a correlated exception code or failed-stage diagnostic.
Unrelated quote-query `42703` errors do not prove an invitation schema failure.
No successful authenticated published invitation-list response, production schema
or production privilege evidence could be obtained. Therefore the published root cause remains
**unconfirmed**; do not assert that a migration or permission grant will fix it
without checking the actual application database and runtime principal.

The list operation now distinguishes authorization, assignable-role reads and
history reads in `admin.invitation_failed`. Logs contain only authored stages,
allowlisted nested error codes, account mode, request correlation and a generated
`supportReference` returned to the UI. They contain no exception message, SQL,
parameters, identity, invitation content or provider credentials.

| Evidence | Classification / response |
| --- | --- |
| HTTP 401 | Sign in again; the request has not established an authenticated operator. |
| Effective role denied or impersonation | HTTP 403; use a non-impersonating effective superadministrator session. No role/history results are returned. |
| Nested PostgreSQL `42P01` / `42703` | HTTP 503 `INVITATION_SETUP_REQUIRED`; missing/incompatible schema. |
| Nested PostgreSQL `42501` / `25006` | Same setup response; database privileges or read-only routing need review, not a user-role grant. |
| Connectivity/timeout or unexpected role/mapping error | HTTP 503 `INVITATION_UNAVAILABLE`; retry, then correlate the support reference with the failed stage. |
| Successful list, no valid assignable policies | Empty roles with explicit guidance; history remains visible and creation remains disabled. Do not manufacture a role or bypass module validation. |

`APP_URL`, Gmail and outbound settings are not consulted when listing or saving
a draft. Do not change them to repair history loading. All invitation-table reads
use the same account database selection as invitation writes; the ordinary
application pool stays read-only in existing-platform mode.

An authorized release operator should run these **read-only metadata checks**
against the database actually selected by the published application's
`DATABASE_URL`, using its runtime principal. Managed production-replica results
alone cannot establish writer privileges if the runtime target/principal differs.
Do not print connection strings or invitation rows.

```sql
SELECT name, to_regclass('public.' || name) IS NOT NULL AS present,
       CASE WHEN to_regclass('public.' || name) IS NOT NULL
            THEN has_table_privilege(current_user, 'public.' || name, 'SELECT')
       END AS can_select
FROM (VALUES ('users'), ('user_roles'), ('admin_permissions'),
             ('platform_roles'), ('platform_role_modules'),
             ('platform_invitations'), ('activity_logs')) AS required(name);

SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'platform_invitations'
ORDER BY ordinal_position;

SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND tablename = 'platform_invitations';

SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = to_regclass('public.platform_invitations');
```

**Narrow release remedy, not executed by this task:**

1. Establish the actual target, principal, failed stage and safe PostgreSQL code.
   Compare the metadata above with `migrations/0023_platform_invitations.sql`.
   Check the account writer's transaction read-only setting separately from the
   intentionally read-only general pool. Never disable the general safeguard.
2. If the table is confirmed absent, the exact additive schema remedy is the
   reviewed contents of `migrations/0023_platform_invitations.sql`: one invitation
   table with its status/delivery checks and nullable user references, plus the
   partial unique pending-email index. No other migration is required by this
   repair. For Replit-managed production, use the approved Publish schema review
   (review the diff; do not blindly accept unrelated changes); do not create a
   startup/build migration runner. An external production database requires its
   own separately authorized database-owner release process.
3. If a table exists but is incompatible, **stop**. `CREATE TABLE IF NOT EXISTS`
   does not repair missing columns, wrong types, constraints or indexes. Have the
   database owner review an exact additive before/after diff based on the verified
   mismatch. Do not drop/recreate, reset data, rerun all migrations or auto-backfill.
4. If `42501` is evidenced, inspect table/schema/column privileges with the
   runtime principal. Approve only the missing privileges on the evidenced
   objects, not `GRANT ALL`, blanket schema grants or a new superuser. Listing
   needs SELECT on the authorization, role and invitation tables. Draft creation
   additionally needs INSERT on invitations and activity logs, UPDATE on
   invitations for editing, and the existing row-lock privileges used by
   `lockReviewer` (PostgreSQL `FOR SHARE` needs SELECT plus UPDATE on at least one
   column of each locked table). Account/role policy changes remain out of scope.
   A grant cannot be specified safely until the real principal and missing
   privilege are known; retain the exact approved grant/reversal in the private
   release record. Do not change table ownership or grant broader user access.
5. Recheck metadata and use an approved non-impersonating superadmin session:
   list roles/history, open New invitation and save one controlled draft.
   Confirm `draft` / `not_sent`, no new account/role grants and no send intent.
   Retry after a safe simulated read failure; denied/impersonated callers must
   stay denied. Never press Send as part of load recovery verification.
6. Roll back the application release if needed; preserve any saved invitation
   evidence. Do not drop the additive table as an automatic rollback.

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
  server/platformInvitationsLoad.integration.test.ts \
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

Load-recovery regressions additionally exercise actual missing table/column and
SELECT-privilege failures on disposable PostgreSQL, injected nested privilege/read-only/network/
unexpected query failures at both role tables and history, empty valid roles,
safe correlated diagnostics, successful retry and draft creation, and denied
anonymous/restricted/impersonated contexts. Existing-platform fixtures keep the
general pool read-only throughout. Browser fixtures verify English/Spanish
setup/transient/access/session/empty-role guidance, successful retries, stale
role retirement after a background load failure, and no request while
impersonating. They are not production privilege or real-provider evidence.

Recovery verification on 2026-10-22: all six focused isolated files passed
(`platformInvitationsLoad.integration`, `platformInvitations.integration`,
`platformInvitationsExisting.integration`, `platformInvitations.browser`,
`privateLogging` and `staffAccess.integration`), as did `npm run check`,
`npm run build` and whitespace validation. The workflow restarted and served the
public invitation recovery page, visually checked at 390×844. Existing build
warnings about large chunks and the seed file's CommonJS/import.meta remain.
The signed-in invitation manager was verified only in browser fixtures; no real
signed-in published UI or live invitation delivery was verified. No schema/data
changes were made outside disposable test databases.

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

### Existing verified accounts: direct assignment is separate

For an already registered, active, verified corporate account, use the explicit
existing-account action in Administración or its person record. The confirmation
shows the name, email and selected restricted role and grants immediately without
email or recipient acceptance. A staff application is not a prerequisite.
Invitations remain available for recipients who still need to register or verify
their identity; searching or following the existing-account link never grants.

Saved drafts show No invitado / Envío: No enviada. Provider acceptance means
only that the provider accepted the send request, not inbox delivery. Failed,
queued and uncertain outcomes remain distinct. A direct grant supersedes pending
invitations administratively: history shows revocation by direct assignment,
not acceptance by the recipient, and retains the actual delivery evidence.
Queued/uncertain delivery requires technical review before a direct grant.

Isolated direct-grant checks use synthetic Clerk evidence and local PostgreSQL.
They cover authorization, identity restrictions, exact permissions and preserved
client/Mover relationships, concurrency, stale approvals and full rollback.
These results do not verify real Clerk sessions or real mailbox delivery.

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
- [ ] Already signed-in matching recipient automatically activates and reaches
      the first permitted workspace, with no acceptance, success/continue or
      profile/password/Google-linking/staff-onboarding gate.
- [ ] Existing signed-out client signs in once and automatically activates into the same local account. Selected
      platform modules and client role appear on a fresh identity read without
      signing out; landing area is permitted and client switching works.
- [ ] New email/password account registers once, verifies the primary email,
      survives verification reload and continues automatically signed in when
      supported by the tenant. If Clerk genuinely requires subsequent sign-in,
      record that provider evidence and verify exactly one sign-in without
      restarting registration. Confirm the effective name fields collect once.
- [ ] Simulated safe local identity/permission-read failures keep the invitation
      and recover without a second account or grant, including a successful
      activation followed by a failed permissions refresh.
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
