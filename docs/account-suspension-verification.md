# History-preserving account suspension

## Owner checklist after merging and republishing

No SQL is required. This task did **not** publish, suspend a real employee,
change a live account, or test the published site.

Use a separately approved disposable account with Commercial access and a
separate superadmin browser session for the first published-site check. Do not
use the real manager until the owner explicitly approves their offboarding.

1. Select **Superadministrador**, open **Usuarios → Administración**, find the
   approved account by name/email in **Miembros del personal**, and choose
   **Abrir persona**. Note its existing quotes, activities and memberships.
2. Keep the disposable account signed in in another browser. In the superadmin
   session select **Suspender cuenta**, read the confirmation, then
   **Confirmar suspensión**. This blocks every platform profile; it does not
   delete the account, history or previously downloaded information.
3. Refresh the account detail page. Confirm **Suspendido**, unchanged name/email,
   retained history and memberships. The account remains in the staff directory;
   the general user directory can also search by name/email with all states shown.
4. In the already-open disposable session, try a protected read and save.
   Neither may succeed. Its private view should close on identity revalidation
   (normally within the existing 15-second check while the tab is active).
   Refresh, open direct Client/Mover/Admin URLs, and sign in afresh:
   **Tu cuenta no está disponible** must appear, not a sign-in retry loop.
   Switching profiles/companies cannot restore access.
5. In the superadmin **Actividad** view, find `user.account.updated` for the
   target account: the actor must be the superadmin and the event must have its
   own time and `oldStatus`/`newStatus`. Earlier actors/events must remain intact.
6. Only if approved, use **Reactivar cuenta → Confirmar reactivación**.
   In the disposable account choose **Comprobar acceso** or reload. Access
   returns subject to the unchanged role and membership permissions.

Do not suspend the only active superadmin as a live experiment. The operation
is protected with an actionable error telling the owner to assign and verify
another active superadmin first. Ordinary staff cannot modify staff account
status through the detail page, direct PATCH or compatibility editors.

## What the isolated evidence proves

`npm run test:account-suspension` uses fresh, synthetic PostgreSQL databases,
synthetic provider assertions and paused outbound traffic. It includes:

- The real Clerk-to-local-account adapter, account PATCH handler, transactional
  permission checks, account directory and organization impact preview.
- An already-open provider session and a fresh provider-session ID rejected on
  subsequent protected reads, writes, profile/company switches and onboarding.
  Role/profile/company representative test routes are intentionally simple;
  denial happens in the real global bridge before those route handlers.
- A newly initialized authentication adapter after suspension reading the
  committed inactive status rather than a process cache.
- Full before/after comparisons of synthetic quotes, quote actor history,
  communications, memberships, companies, identity mappings, role assignments,
  original activity records and account names/email, through suspension and
  explicit reactivation.
- Acting superadmin, target, timestamp, old/new status and rollback if writing
  the new audit event fails. Retained staff assignments stay protected.
- A routed Chromium journey through Usuarios/Administración and real account
  details/confirmation, open-session blocking, refresh, direct profile URLs,
  sign-in/account/invitation entry URLs, reactivation and last-superadmin error.
  Clerk's hosted screens and surrounding catalog reads are fixture adapters.
- Existing identity, invitation, organization, direct-access and session-recovery
  regressions. Typecheck is separate: `npm run check`.

The policy stream contains only an opaque permission revision, never protected
record contents, and expires after 1.5 seconds. Subsequent connections pass the
same local-account check. Existing downloaded data cannot be remotely erased.

## Explicit limits

- Clerk provider sessions are **not revoked** by suspension. Application
  blocking is independent of that external operation.
- No corporate email, Google access or other external access is changed.
- Requests already accepted before the suspension commits are not retroactively
  erased or recalled. Requests authenticated after commit are denied.
- The published site, real Clerk cookies/hosted sign-in, production database
  contents and the actual manager's account were **not tested or changed**.
- No schema migration or production database repair is required for this change.
- The running preview was restarted and its public visitor view rendered.
  Its existing prepared snapshot reported role/manual-loss/correction safeguard
  readiness warnings; those unrelated safeguards were not repaired or bypassed.
  The signed-in preview UI was not verified with real authentication; the routed
  synthetic Chromium journey supplies the signed-in UI evidence described above.
