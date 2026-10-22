# Dashboard navigation readiness

Local evidence recorded 2026-10-22.

## Scope and authorization boundary

This is a local navigation stability pass, not production approval, a security
audit, real Clerk verification, or load-capacity certification. No publication,
production writes, domain cutover, outbound activation, database replacement or
launch-safety configuration change is part of this work.

The fixture compiles the actual application with Vite's production build and
serves it locally. Only the external Clerk provider, analytics and floating-chat
widget are synthetic. APIs are intercepted in the browser; no restored records
or application authentication bypass are used. Fresh-database integration tests
run separately through the existing isolated runner.

## Inventory and contracts

- Customer sidebar: overview, moves, quotes, saved addresses, company/team.
  Quote detail and new quote remain directly routed, non-sidebar destinations.
- Partner sidebar: overview, assignments/jobs, legacy quotes, documents, fleet,
  crews, operational calendar, profile and company/team. Previously each page
  supplied a different subset; the calendar was missing from the common shell.
- Admin: 19 canonical sidebar links in eight workspace groups, plus existing
  detail routes, role editor, assisted capture and workflow status routes.
  Legacy `/users`, `/movers` and `/admins` lists retain their canonical
  `/usuarios` redirects and query parameters.
- Restricted admins only receive permitted links and page access. The fixture's
  quote-only admin can navigate quotes and services, not the database module.
- The existing role-editor link, workspace, role-switch and browser-history
  guards remain authoritative. Section forms unmount when intentionally leaving
  them; company changes reset context-local forms. No blanket form persistence.
- Initial identity/membership resolution still fails closed. An identity error,
  signed-out provider session, denied module, or failed membership verification
  never uses retained data as permission to render protected content.

## Fixed issues

- Customer and partner routes now own one persistent outer layout; lazy loading
  and section render failures are contained inside its content region.
  Admin retains its existing outer-layout ownership.
- Sidebar rendering no longer creates a new component type on every parent
  update. Nav/link DOM, focus, collapse state, group state and scroll survive
  routine route/language/background changes.
- Controlled mobile drawers close after accepted navigation, same-link clicks,
  back/forward and desktop resizing, while rejected guarded navigation stays
  open. Drawer titles, collapsed-link names and collapse controls are accessible.
- Mobile header sizing no longer forces overflow on narrow screens.
- A fresh query client is selected synchronously for a different Clerk session;
  retired requests are cancelled/cleared. Changes to effective identity,
  impersonation or admin permissions retire non-identity caches before content
  remounts. Same-context identity refreshes keep the shell.
- Company membership reads are identity-scoped and enabled only where needed.
  Partner selections follow the server response, not a persistent local override.
  Partner reads include company scope, and switches cancel/remove the previous
  context's queries before changing server selection. Late results cannot
  populate the new context. Changes to a membership's role/status/permissions
  also retire partner data before section content is rendered, even when the
  company identifier does not change. Failed company switches wait for an
  authoritative selection reread too: a failed response can follow a committed
  server change, so failure is not evidence that the previous company is active.
- Partner overview/profile/company/quotes share a consistent company-detail
  envelope and invalidation prefix. Previously overlapping cache keys held
  incompatible wrapped/unwrapped payloads and repeated company requests.
- Client team membership queries include the selected company and are cancelled
  on switches. The guard and page share company lookup policy.
- Restricted admins no longer poll the forbidden WhatsApp unread endpoint.
  Identity, company and workspace query behavior is targeted; global stale times
  were not increased, sections are not bulk-fetched, and no metered prefetching
  was added.
- Representative overview/company/analytics failures now show explicit retry
  states instead of silently substituting empty/zero data. Chunk failures offer
  reload and allow navigation to a different section without losing the shell.
- Organization views read query strings using the router's search subscription;
  legacy redirects now select their intended user/profile views.
- Existing anonymous auth fixtures discover current Vite dependency URLs and
  assert application continuation rather than obsolete direct dashboard
  redirects. The merged admin cleanup's safe audit-log declaration is retained
  without broadening logged payloads.

## Repeatable measurement

```sh
# Before: compile the original shell/router/provider sources from this frozen ref.
NAV_BASELINE=1 NAV_BASELINE_REF=0f215d31b557c8200e67a0a58a49c3c1f5774006 \
  node --import tsx --test server/dashboardNavigation.browser.test.ts
# After + cache cancellation/invalidation checks:
npm run test:navigation
```

Requires the existing system Chromium (`which chromium`). Each fixture build
uses a separate temporary build/cache directory and ephemeral HTTP port. It does
not share the preview optimizer cache. Outputs are in ignored
`generated-artifacts/navigation/before.json` and `after.json`; those artifacts
contain only synthetic data. The baseline replaces the original router, shell,
identity hook, query client and partner provider at build time, never the working
tree. All other pages use the current source in both runs.

First document load includes compilation-independent browser startup and the
initial identity/API reads. Section samples include a first visit and two warm
visits. Feedback is click-to-correct URL; content completion additionally waits
for the content landmark and visible loading skeletons/spinners to clear. Values
include Playwright dispatch/polling overhead and are not browser event-handler
CPU benchmarks. Per-request latency/status is recorded separately. Delayed API
and chunk scenarios inject 800 ms latency; these are not bandwidth/load tests.
The restricted-admin initial single-link sample does not itself demonstrate a
route transition; the full regression subsequently visits both permitted
workspace destinations.

### Recorded baseline

| Identity | First document ms | First section content ms | Warm feedback ms (two visits) | Warm content ms (two visits) | Header retained | Sidebar retained |
|---|---:|---:|---:|---:|---|---|
| Customer | 948 | 459 | 50–122 | 72–139 | No | No |
| Partner | 865 | 390 | 55–71 | 65–87 | No | No |
| Full admin | 634 | 408 | 49–62 | 60–76 | Yes | No |
| Restricted admin | 600 | 71 | 40–67 | 48–96 | Yes | Yes* |

All baseline documents stayed client-side; baseline geometry was 256 px and
measured layout shift was zero. That did **not** detect the reproduced header/nav
remounts or lost keyboard focus. Baseline request counts for the short navigation
sequence were already one identity read and one company-membership read for the
partner; this work does not claim a reduction where there was none.

## Validation and limitations

The local targets are warm feedback within 100 ms and cached representative
content within 500 ms; network-dependent completion is reported separately,
not counted as success just because a spinner appears.

### Final after measurements

| Identity | First document ms | First section content ms | Warm feedback ms (two visits) | Warm content ms (two visits) | Header/sidebar/document retained |
|---|---:|---:|---:|---:|---|
| Customer | 920 | 422 | 65–70 | 77–105 | Yes / Yes / Yes |
| Partner | 830 | 390 | 65–76 | 79–86 | Yes / Yes / Yes |
| Full admin | 646 | 499 | 65–68 | 78–79 | Yes / Yes / Yes |
| Restricted admin | 590 | 74 | 43–44 | 49–52 | Yes / Yes / Yes* |

Both warm visits meet the local 100 ms feedback and 500 ms content targets in
this final run. The baseline customer's warm-back sample was 122 ms and did
not meet the feedback target. These are single-run observations, not confidence
intervals or a claim that every production navigation will meet the targets.
The restricted-admin timing caveat above still applies.

All after samples retain the 256 px sidebar and focused route link. Explicit
checks also retain a 45 px scroll offset and focused link across a language
rerender, retain the 64 px collapsed sidebar across navigation, and retain
expanded-group state. Baseline focus was lost for customer, partner and full
admin. Layout shift remains zero in both short fixtures; DOM/focus evidence,
not that zero score, establishes the stability improvement.

Short-sequence request counts before/after:

| Read | Before | After |
|---|---:|---:|
| Identity (each identity) | 1 | 1 |
| Partner company memberships | 1 | 1 |
| Partner company detail | 1 | 1 |
| Admin workspace layout (each admin identity) | 1 | 1 |
| Full-admin unread count | 1 | 1 |
| Restricted-admin forbidden unread count | 1 | 0 |

The full-admin activity list is fetched twice in both sequences; this pass does
not claim it is an entirely cache-only audit view. The detailed JSON retains
all endpoint counts, rather than attributing ordinary page-specific reads to
identity or shell overhead.

With 800 ms injected API latency, **end-to-end** completion from starting the
fresh entry through the representative section is: customer 1502 ms, partner
1386 ms, full admin 1692 ms, restricted admin 1279 ms. The network records
separately show approximately 800 ms per delayed request. These are **not**
sub-500 ms completions. Cold sections also still take approximately 390–499 ms
for the three nontrivial samples; faster visible feedback is not presented as
faster finished data. No unresolved local target failure was observed in the
final warm fixture, but no production/network latency guarantee is made.

### Commands/results

- `npm run check`: passed, no TypeScript errors.
- `npm run build`: passed. The existing server `productionSeed.ts`
  `import.meta`/CommonJS warning remains; this pass does not claim to fix it.
- `npm run test:navigation`: five tests passed (full production navigation
  matrix plus four cancellation/invalidation/default-fetch checks).
- Frozen-source baseline command above: one fixture passed.
- `node --import tsx --test client/src/lib/dashboardNavigation.test.ts client/src/lib/workspaceCatalog.test.ts`:
  16 passed.
- `node scripts/run-isolated-tests.mjs server/authRedirect.browser.test.ts server/quoteWorkspaces.browser.test.ts server/adminAccess.integration.test.ts server/accountAccessRecovery.integration.test.ts server/platformRoleReconciliation.test.ts server/clerkIdentity.test.ts`:
  six isolated test files passed; no restored data.
- `node scripts/run-isolated-tests.mjs server/dashboardCache.test.ts server/privateLogging.test.ts server/adminDatabaseAudit.test.ts`:
  three isolated files, 16 tests passed. The logging test must use this runner;
  a direct non-isolated invocation correctly rejects its database target.
- `node scripts/test-identity-recovery.mjs`: all three explicit-recovery cases
  passed.
- `node scripts/test-clerk-branding.mjs`: branding contracts and synthetic
  wrappers/recovery/continuation passed in English and Spanish at 1280 and
  390 px. No live-provider flag was used.
- After the final company authorization-retirement change,
  `node scripts/run-isolated-tests.mjs server/quoteWorkspaces.browser.test.ts`
  passed again across both languages and desktop/mobile.
- Preview workflow restarted and starts cleanly on port 5000. Anonymous mobile
  `/sign-in` rendered correctly. The real SDK reports development keys; this is
  not a signed-in dashboard check or evidence of production Clerk configuration.

The navigation matrix loads every canonical visible link: customer 5, partner 9,
full admin 19, restricted admin 2 across its permitted workspaces. Additional
checks cover keyboard-focused links, retained 45 px sidebar scroll, collapse and
expanded groups under language changes, history/back-forward, direct query URLs,
refresh, legacy profile redirects, role switching, active admin-role reduction,
explicit forbidden-module access, role-editor cancel/discard, mobile same-link
closure/Escape/focus restoration and no persistent overlay/overflow.

Failure checks inject 800 ms API and first-chunk delays, failed API retries and
failed chunk recovery on customer quotes/saved, partner assignments/fleet and
admin quotes/analytics. They assert the shell stays mounted while content waits
or fails. Company switching releases a delayed old-company crew response after
the new company has loaded; old rows do not appear. Account changes test a fresh
cache and fail-closed identity recovery; separate unit checks release
unabortable retired account/company work. Sign-out removes the protected shell.
All four identities finish with no unexpected application exceptions. Injected
503s and the deliberately failed dynamic imports are expected, not hidden
application successes.

After integration with the main project, the navigation matrix (five tests),
type check and production build passed again against the combined tree. The
after measurements above are from this final combined-tree run. The company-switch
failure scenario additionally models a selection that committed before its
response failed, delays the authoritative reread and confirms old-company rows
remain hidden while that reread is pending.

Published-origin, real signed-in Clerk users, multi-tab provider behavior and
real network/API latency require separately authorized checks before launch.
Anonymous preview inspection cannot verify a signed-in dashboard. Synthetic
screenshots and provider events are not proof of real provider permissions,
email recovery, or production approval.

The local navigation changes are ready for merge, not a launch authorization.
Remaining launch evidence blockers are the real-session/published-origin checks
above. Pre-existing hardcoded business totals on the partner overview were not
changed: replacing those totals is a separate business-data task, not navigation
performance work.
