---
name: Browser testing runtime
description: Testing callback and local Chromium availability can differ in this workspace.
---

Development proxy tooling can inject its own toolbar and body padding. Separate that extra chrome from the application's own overflow when testing viewport fit.

**Why:** A proxied viewport check reported scrolling even when all application content fit; inspecting the ancestor boxes identified injected development spacing.

**How to apply:** Confirm the unmodified app through the direct app-preview origin for geometry checks. Still use reduced usable viewport heights to represent real mobile browser bars; do not remove or compensate for proxy UI in application CSS.

Keep configured browser validation suites serialized when running in the shared
preview workspace.

**Why:** Concurrent cold Vite/Chromium builds produced changing page-load
timeouts across otherwise passing suites; unchanged suites passed separately.
The user approved running these checks one at a time.

**How to apply:** Preserve the same tests and assertions. Keep the shared
workspace-local validation lock for browser suites, and distinguish scheduling
failures from application regressions. Type checking can run independently.
Allow cold fixture navigation its own startup budget (up to 60 seconds), rather
than extending interaction assertions when dependency optimization delays loading.

Do not assume the specialized testing callback or Playwright's downloaded browser is available. Check local Chromium before installing another browser.

For server-confirmed controlled switches, click and wait for the saved-state
acknowledgment before asserting the checked state.

**Why:** Playwright's checkbox helper expects an immediate state change, whereas
an intentionally non-optimistic switch changes only after the server commits.

**How to apply:** Preserve persistence and failure assertions; do not add
optimistic UI merely to satisfy the checkbox helper.

For zoom-equivalent screenshots, configure the browser context's layout viewport
and device scale together rather than overriding device metrics only through CDP.

**Why:** Playwright screenshot capture restored the context's original viewport,
so direct metric overrides produced images at a different size than intended.

**How to apply:** Assert both `innerWidth` and `devicePixelRatio` in the fixture,
and distinguish viewport/scale emulation from a real browser zoom interaction.

Use explicit response gates when asserting a pending browser request, not a
fixed short transport delay.

**Why:** Parallel completion validation can pause browser commands long enough
for a fixed delay to expire. A correct refreshed option then looks like a stale
cached option, producing intermittent failures that do not reproduce in isolation.

**How to apply:** Hold the synthetic response until the loading/no-stale-content
assertions complete, then release it and assert the fresh result. Do not weaken
eligibility checks or remove the pending-state assertion.

For isolated Vite component fixtures, module interception must account for
both import aliases and their expanded absolute paths.

**Why:** Vite's alias resolution can run before a fixture's pre-resolution hook;
matching only the written import silently loads the real authenticated provider
instead of the synthetic company scope.

**How to apply:** Match the alias-expanded identity too, and verify the scoped
component renders before trusting interaction assertions.

**Why:** The runtime rejected the testing subagent kind, and Playwright's default headless-shell and full-browser cache paths were both absent. A system Chromium executable was available instead.

**How to apply:** If the specialized tester is unavailable, use local Playwright with an executable path obtained from `command -v chromium`. Keep production-backup data untouched by intercepting browser-only persistence requests.

For isolated checks of real app components, obtain React/ReactDOM/query dependency
URLs from Vite-transformed source, including their version query strings.
React and ReactDOM's dynamic modules may expose their APIs through the default export.

**Why:** Guessed optimized dependency URLs failed to load, and named-only
imports lacked `createRoot` or `createElement`; using the source URLs and actual export shape
let the inventory upload browser checks run successfully.

When a browser fixture directly imports Vite-transformed React hooks, install
the React Refresh preamble before the dynamic import.

**Why:** A custom fixture document does not receive Vite's normal HTML preamble;
its transformed hook modules can fail on undefined Refresh globals before any
component mounts.

Preview-injected controls and links can change independently of the app.
Scope exact control inventories to the app's landmark, while retaining
page-wide checks for forbidden navigation.

**Why:** The development preview adds a close button and documentation link;
counting them as application actions creates false browser-check failures.

**How to apply:** Keep runtime errors and forbidden app destinations checked
across the whole page; distinguish preview chrome from the product UI.

**How to apply:** Keep this setup confined to the browser test document. Use the
real hook and query library with browser-only identity responses; do not bypass
the application's server authentication.

For provider-isolated component fixtures, prefer an explicit minimal Vite config
rather than inheriting all preview plugins. Stub filesystem-resolved module IDs
as well as aliases when replacing a provider-dependent layout.

**Why:** Alias resolution can occur before fixture stubs, mounting the real
Clerk-dependent layout; preview plugin injection also produced a syntax error
in a custom fixture document. An explicit config kept these tests isolated.

**How to apply:** Keep these overrides confined to tests, use a separate cache,
and test real components and queries without altering application authentication.

Keep component-fixture tooling failures separate from application failures.

**Why:** An isolated fixture can fail before mounting without a JavaScript
exception even while the real application is healthy.

**How to apply:** Diagnose the fixture's own startup and asset-loading evidence;
do not change working application configuration or authentication to repair it.

Bind isolated Vite fixture HMR to each fixture's own ephemeral HTTP server when
browser suites can overlap; disabling HMR alone does not isolate its websocket.

**Why:** Concurrent fixture servers competed for the default websocket port and
produced browser errors despite successful application interactions.

**How to apply:** Give each fixture its own HTTP/websocket binding as well as a
separate dependency cache. Do not suppress browser errors to hide port contention.

Wait for dashboard width/margin transitions before measuring resized reflow.

**Why:** A resize immediately after sidebar expansion temporarily retained the
old sidebar margin, falsely reporting clipped content at enlarged text sizes.

**How to apply:** Let the existing transition settle (or explicitly use reduced
motion) before asserting geometry. Do not hide overflow to repair a transient
measurement, and check the public header independently of the dashboard shell.

Use API-shaped timestamps in layout fixtures, not already-formatted clock labels.

**Why:** Short mock times masked the overflow risk from real ISO timestamps in
candidate-availability windows, despite mobile browser checks passing.

**How to apply:** Feed actual ISO boundaries into read-only availability fixtures
and let the real component localize them. A requested move day is still a
calendar choice when the quote API serializes it as a midnight-UTC timestamp;
do not localize that value as an instant. Exercise a negative-offset browser
timezone and compare the requested day with candidate-window calendar labels.

Select controls can duplicate visible labels in hidden native options. Use a
visible semantic control or unique rendered file label in component tests instead
of taking the first exact-text match.

**Why:** A document fixture was fully rendered without browser errors while a
text locator kept waiting on a hidden select option. Increasing timeout did not
test the intended rendered content.

**How to apply:** Diagnose visibility and the actual matched element before
changing application loading or retry behavior.

Persistent hidden panels still mount their child components and fetch their
dependencies; their browser fixtures need complete API response shapes too.
Permission changes can also enable a management projection that replaces the
basic directory, so both projections must describe the same synthetic resources.

**Why:** A stage-only commercial-state stub was sufficient while the stage was
unmounted, but crashed nested controls once tab preservation kept it mounted.
The resulting detached-element timeout obscured the actual response-shape error.
An activated-company check likewise appeared to lose personnel because its
previously disabled management fixture returned an empty list.

**How to apply:** When preserving panels across tab changes, update isolated
fixtures for every newly mounted dependency and surface browser exceptions even
when a later interaction times out. Keep these synthetic responses in tests,
not as fallback data in the application.

Rendered component fixtures must load the real stylesheet and match the
application's CSS pipeline and minimum viewport contract.

**Why:** A component fixture without CSS produced false zoom-overflow failures.
Loading CSS then exposed a stale implicit PostCSS configuration, even though
the application's explicit Vite/Tailwind build worked.

**How to apply:** Use the same CSS entry and explicit plugin configuration as
the app. Verify mobile and desktop zoom separately; do not model a viewport
below an existing global minimum and attribute that unrelated constraint to
the component being tested.

Include fixture-only controls when diagnosing enlarged-text overflow.

**Why:** An unstyled inventory input's intrinsic character width overflowed a
narrow fixture at doubled root text size before the redesigned component did.
Existing nearby retry and comparison controls also overflowed independently.

**How to apply:** Identify the actual overflowing elements before changing the
component. Constrain fixture-only inputs, check the component's own geometry and
contents, and report surrounding product overflow separately rather than hiding it.

Do not assume opposite horizontal-scroll commands return to an exact starting
pixel when CSS scroll snapping is active.

**Why:** Browsers can settle each direction at different nearby snap points;
a working previous-stage control failed an exact-zero assertion despite moving
back to earlier columns.

**How to apply:** Respect reduced-motion preferences in deterministic fixtures,
wait for the relevant direction of movement, and verify the intended content is
reachable. Test exact pixel positions only when they are part of the UI contract.

Wait for a portaled menu to detach before sending Escape to its containing
mobile drawer or dialog.

**Why:** During Radix exit animations, an already hidden menu can still own
Escape and accessibility hiding. A second immediate Escape can reach the
retiring menu instead of closing the drawer, producing misleading missing-button
timeouts.

**How to apply:** In nested menu/drawer browser fixtures, wait for the raw
menu element to detach, not only for its accessible role to become hidden.
Then dismiss the drawer and wait for its own layer to detach. Locate the
navigation drawer by its accessible name, not any dialog: a closing form dialog
is not evidence that navigation is already open. Apply the same layer-by-layer
dismissal checks to menus inside form dialogs. Disable animations for captured
visual evidence so a half-faded portal is not mistaken for a stacking-order
problem.

Verify the active language in bilingual fixtures; setting a storage preference
is not evidence that the app reads it.

**Why:** A fixture labeled English/Spanish rendered Spanish in both runs because
application initialization deliberately used a fixed Spanish default.

**How to apply:** Choose language explicitly in the synthetic initialization or
through the real language control, including after full reloads, and assert a
translated UI label.

Avoid transpiler-generated helper references in serialized browser initialization.

**Why:** Nested functions serialized from a TypeScript test can retain generated
name helpers that do not exist in the browser, causing a misleading runtime
overlay before the intended interaction.

**How to apply:** Use a self-contained JavaScript string for complex
`addInitScript` fixtures, or verify that every referenced helper is defined
inside the browser context.

When traversing the quote wizard in browser fixtures, wait for the ancillary
catalog controls to render before trying to leave the services step.

**Why:** Fast synthetic clicks can reach that step while its catalog is still
loading; the valid availability guard refuses to advance. Treat that separately
from unavailable services or a broken submit flow.

**How to apply:** Wait for actual catalog controls, not just the step header.
Stub complete route evidence as well as estimated prices; the wizard correctly
refuses progression without verified driving distance and time.

Test browser back/forward-cache restoration explicitly for submit-first flows.

**Why:** Chromium can restore a still-mounted wizard from before submission,
even when refresh shows the correct receipt. Its cached capability can now refer
to a submitted quote and must not be treated as an editable active draft.

**How to apply:** Navigate back after submission and independently restart a
cloned tab; verify receipt/draft separation rather than assuming reload coverage
also covers cached-document restoration.

Treat compiled mobile route sweeps and populated workflow checks as separate
evidence; a fitting error boundary or empty section is not proof of usable forms.

**Why:** Completing nested synthetic service responses revealed long Operations
actions that an empty-route layout check had not exercised. Fixing fixture shape
must not become weakening application requirements or hiding overflow.

**How to apply:** Populate each added detail route's nested API contracts, check
runtime exceptions as well as geometry, and retain independent interaction/state
tests. Label Chromium emulation, short-height approximations and real-device
evidence separately. After a localized repair, supersede only that route's old
evidence, not unrelated failures or untested states.

Use real elapsed deadlines in animated wizard browser tests; keep accelerated
timer tests at the request-helper level unless the animation clock is controlled
independently.

**Why:** Advancing Playwright's clock made the quote header report the next step
while Framer Motion retained the exiting inventory panel indefinitely. The same
request timeout/retry path rendered correctly with real elapsed time. That was
a test-clock artifact, not evidence of a broken navigation handler.

**How to apply:** For deadline integration checks, allow the real bounded request
timeout and assert destination controls, not just the step number. Test stalled
headers/body quickly with isolated unit timers that do not run UI animations.

Wait for authenticated sidebar links to mount before deciding which navigation
layout a browser fixture should use.

**Why:** An empty visible-link query during identity loading looks like a mobile
layout even on desktop, leading the fixture to wait for a hidden menu trigger.

**How to apply:** Await link attachment first, then check visibility and open the
mobile drawer only when the attached desktop link is actually hidden.

Browser-evaluated callbacks must remain self-contained after TypeScript
transformation, not only in their source form.

**Why:** The test runtime can inject function-name helpers into nested function
declarations. Those helpers exist in Node but not in the browser, so evaluation
can fail before any application assertion runs.

**How to apply:** Keep DOM-measurement callbacks free of nested helper functions
and Node-side closures; use simple loops or explicitly pass serializable data.

Finish a coherent set of frontend edits before launching long Vite-backed browser
suites; do not change their imported pages or fixture entry points while they run.

**Why:** Hot reload can replace the document during an assertion and make a
previously populated worklist appear empty, producing a test failure unrelated
to the final application behavior.

**How to apply:** Batch edits first, then run browser checks against stable
sources. If hot reload interrupted a run, use a clean run as the verification
result rather than weakening its assertions.

Alternate full-App test entries must reproduce startup initialization before
rendering, not just import the App component.

**Why:** Missing language initialization in a new entry produced an undefined
language and a test-only crash in the session boundary, before any identity
request. That was fixture setup failure, not a deployed access defect.

**How to apply:** Compare alternate entries with the real startup side effects
and initialize translations before rendering. Inspect the first browser error
before attributing a timed-out access assertion to authorization.

Completion validation can exceed its polling budget when many independent
workflow groups all serialize on the same browser-validation lock.

**Why:** Shared serialization can leave queued checks unstarted when a runner's
time budget expires. Unstarted checks are incomplete validation, not failures.

**How to apply:** Preserve registered checks and their isolation controls.
Distinguish completed, failed and unstarted groups in reported evidence.
After the combined run exhausts its budget, run only unfinished groups in
bounded batches and retain their per-command results. Do not repeatedly rerun
already-passing groups or remove checks merely to escape the shared queue.

Isolated browser modes need explicit boolean-only allowlisting and logged cases.

**Why:** Isolation must exclude workspace credentials; an environment prefix alone
does not establish which cases the isolated child actually executed.

**How to apply:** Allowlist non-secret fixture modes narrowly, log selected cases,
and retain full-suite assertions. Never inherit arbitrary workspace environment
to pass through a test selector.

Verify calendar publication against the intended resource ID in a multi-resource
company, not just a rendered available/blocked label.

**Why:** A vehicle-specific portal link could fall back to the first truck after
readiness refreshed. Reloaded labels still looked correct while the intended
new truck had no persisted pattern; the older single-resource check missed it.

**How to apply:** Create distinct resources, assert the saved pattern and
exceptions belong to the targeted ID, then reload and switch companies and back.
Keep scoped membership checks in place; URL identity is not resource authority.

PlatformSelect renders the selected label in more than one place, including its
private form bridge. Do not wait for a global exact-text label to establish that
a resource switch finished.

**Why:** Such waits can match the selected display, hidden option and resource
summary simultaneously, failing before the intended availability assertion runs.

**How to apply:** Scope to the visible summary/control or wait for its selected
resource value; keep native-selector accessibility checks independent.

Represent deliberately stale review authority explicitly in synthetic fixtures;
do not make it stale accidentally through noncanonical timestamps.

**Why:** Exact evidence binding compares canonical serialized instants.
Malformed synthetic values can accidentally exclude the branch a test claims
to exercise.

**How to apply:** Derive synthetic agreement instants from the saved local time
and zone using the same canonical serialization as the API. Retire agreement
authority explicitly when testing stale drafts, and keep valid handoff scenarios
separate from those intentionally stale states.

Avoid indexed locators when each interaction shrinks the matching collection.

**Why:** Closing several open checklist panels changes the live selector's
indices; a previously returned indexed locator can skip a panel or wait forever.

**How to apply:** Use fixed panel IDs, or repeatedly act on the first current
match until no matches remain. Wait for server-controlled review state separately
from the click rather than assuming a checkbox changes synchronously.
