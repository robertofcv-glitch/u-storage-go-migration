# Redirecting forbidden administrative sections

## Behavior

- Staff navigation uses only the verified permissions of the current selected
  role. Impersonation uses the operator's access, never the target's grants.
- A forbidden root or deep link is replaced in history with a real allowed
  section. Entry preference remains Overview, then Quotes, then sidebar order.
  Both sidebar visibility and the route's page-authorization policy must allow
  the destination. Service capabilities and granular Sales sections participate.
- Forbidden page content does not mount. A refreshed identity that removes
  access retires the old content through the existing authorization boundary,
  and the guard selects a new allowed destination.
- No usable destination means a bilingual no-access screen with explicit
  access retry, home and sign-out actions. It does not redirect to a forbidden
  dashboard or tell users to use a menu that is not present.
- A missing/revoked selected role with remaining assignments still requires
  explicit assigned-role selection. Redirects do not select roles, union grants,
  modify account assignments or relax server authorization.

## Local verification

Use the isolated database runner for the page-access, destination, auth-entry,
navigation-definition and role-recovery tests:

```sh
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  shared/adminPageAccess.test.ts \
  client/src/lib/adminDestination.test.ts \
  server/authRedirect.test.ts \
  client/src/lib/dashboardNavigation.test.ts \
  client/src/lib/workspaceCatalog.test.ts \
  server/platformRoleRecovery.browser.test.ts \
  server/platformRoleRecovery.fullRoutes.browser.test.ts \
  server/currentRoleAuthority.browser.test.ts
npm run check
```

The full-route test uses the actual App, authorization boundaries, guard,
layout, navigation and pages with a synthetic identity provider and isolated
database. It covers root/deep-link redirects, granular Sales and service
permissions, live removal, multiple assignments, protected role-management
denial, no destinations, retry, history replacement, sign-out and operator
authority during impersonation. It does not verify hosted Clerk or production.

### Results on 2026-11-24

- All eight task-focused files above passed (37 tests total).
- `npm run check` passed, including the platform-dropdown audit.
- The broader `server/dashboardNavigation.browser.test.ts` was also attempted.
  Its normal run failed the exact identity-fetch-count assertion (client 3 vs 2;
  an admin-only run reported 2 vs 1). Its Services selector run waited for
  `later-readiness-area summary`; its Sales selector run waited for
  `.sales-summary-grid`. Those checks did not pass and were not relaxed or
  removed. The task's actual-route tests above independently cover restricted
  Sales/Services redirects and working sidebar destinations.
- The preview server started and an unsigned browser reached the public
  homepage from the administrative URL. Signed-in behavior was verified only
  in the isolated full-app browser tests, not with a real staff session.
- Preview startup also reported role-guard installation and manual-loss
  prerequisite warnings. This navigation change does not alter those
  installers or claim that the preview's database setup is fully ready.

## Publish-and-retest checklist

No production account or saved role policy was inspected or changed for this
fix, and no publication was performed.

After this change is merged and the owner publishes:

1. Sign in on the published site as the reported Subgerente account using its
   normal sign-in method. Do not reset the account or add dashboard permission.
2. Open `/admin/dashboard` directly and reload. If the selected role has another
   allowed section, confirm it opens there and the sidebar works.
3. Open a known forbidden administrative deep link. Confirm it returns to an
   allowed section; browser Back should not repeatedly reopen the forbidden page.
4. Confirm an allowed section and its ordinary actions still respect the
   selected role. Having another assigned role must not expose its sections.
5. If no sections are available, confirm **Comprobar acceso** retries and
   **Cerrar sesión** signs out. This result alone does not establish which
   grants the account should have; review that separately, without automatic
   permission changes.

These steps require no SQL. The production report remains unverified until
this published-site retest is performed.
