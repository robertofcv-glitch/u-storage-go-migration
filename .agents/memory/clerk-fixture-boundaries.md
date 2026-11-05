---
name: Clerk fixture boundaries
description: Keep synthetic Clerk tests isolated without mistaking them for real provider verification.
---
Use explicit test-only provider boundaries and keep Vite test caches separate
from the running preview.

**Why:** The Clerk SDK requires a branded auth handler and caches its client only
with configured credentials. A credential-free runner can silently mock a different
client instance; shared Vite caches can invalidate the preview's optimized modules.
These caused misleading auth/browser failures rather than application failures.

**How to apply:** Synthetic fixtures may use non-working synthetic SDK configuration,
never inherited real credentials. Prefer the installed SDK's current contract
over guessing its internals, isolate test optimizer output, and do not claim
mocked signup/revocation checks prove hosted verification or email recovery.

Credential-free anonymous compiled fixtures still need nonworking synthetic
Clerk configuration; never remove authentication to make startup checks pass.

**Why:** Native middleware validates configuration before sign-in. A provider
migration can also make a legacy discovery-request assertion reject correct
no-network startup.

**How to apply:** Keep the real middleware and synthetic-only credentials in
fixtures, and update network expectations when changing providers. No old-provider
request is not an error when that provider has intentionally been removed.

Verify appearance overrides in the real anonymous provider as well as typed
fixtures; hosted variant rules can override a valid base field style.

**Why:** Typed border overrides passed synthetic checks but the real hosted
input variant still reset border width, making fields almost invisible.

**How to apply:** Assert computed field borders, focus, and button contrast
in anonymous live UI without submitting credentials or sending email.
Keep account fixtures explicitly synthetic when no authorized session exists.

Provider-readiness fixtures must distinguish first-load initialization from
restored state on later documents.

**Why:** Browser initialization scripts run on every navigation. Resetting a
simulated loading flag there can falsely leave a healthy invitation continuation
waiting forever after a reload.

**How to apply:** Model readiness transitions and their persistence explicitly;
do not interpret a reset fixture as evidence of a real provider/session failure.

For production-compiled browser fixtures, a production React define alone does
not override Vite's JSX development transform when the runner inherits
`NODE_ENV=test`. Keep the transform mode and React runtime mode consistent.

**Why:** Forcing only the runtime to production while inheriting the test
environment produced `jsxDEV is not a function` before the shell could mount.

**How to apply:** Run the standalone navigation command in its normal environment,
or explicitly align Vite's JSX mode before integrating it into a test-mode runner.

Routed admin browser fixtures need the same surrounding app providers as the
real route, and response payloads must match each actual endpoint's shape.

**Why:** Missing layout context and object-shaped catalog fixtures can crash a
real page before its controls render, misleadingly appearing as missing actions.

**How to apply:** Reuse the app's provider boundaries in isolated entries, keep
synthetic network responses contract-shaped, and capture page errors before
interpreting a locator timeout as a product regression.

Cache assertions must observe the query client used inside the authenticated
session provider, not a separately imported outer singleton.

**Why:** A browser fixture seeded and inspected an unused outer cache, making
working action invalidation appear broken. Session isolation deliberately gives
the rendered application a different cache.

**How to apply:** Instrument the real provider only within the fixture when
cache assertions are necessary; retain normal session isolation in the app.

Synthetic company contexts and API fixtures must agree on membership identity,
role and selected company, including after a full-page reload.

**Why:** A context that resets to one company while its test server retains
another produces misleading access failures once authoritative readiness is
checked. Do not loosen application identity checks to accommodate that mismatch.

**How to apply:** Keep one coherent selection across fixture navigation and
reloads; model real membership evidence rather than role-only placeholders.

Distinguish browser layout notifications from JavaScript exceptions in
interactive synthetic fixtures, without disabling the real app's diagnostics.

**Why:** Chromium's “ResizeObserver loop completed with undelivered
notifications” event has no Error object. The development runtime-error overlay
turns it into an unknown exception and intercepts subsequent clicks, while
Playwright's pageerror listener sees nothing.

**How to apply:** Capture raw window error messages as well as pageerror. A
fixture may omit the visual runtime overlay while still failing on every real
runtime error; allowlist only the exact known resize notification, not unknown
exceptions or all console errors. Keep the production/development app unchanged.

Impersonation fixtures must include the original operator's verified access,
not only the viewed user and an impersonation boolean.

**Why:** Quote viewing checks the original operator during impersonation. An
incomplete fixture can stay at “Checking access…” without a JavaScript error,
which looks like an authorization regression but is missing test identity data.

**How to apply:** Model both identities and their separate access faithfully.
Keep ordinary-role, impersonated-session and unavailable-schema cases distinct;
never bypass the application's verification boundary to finish a browser test.
