# Session recovery

## Temporary current-identity connectivity

See [the 2026-10-29 incident report](account-connectivity-incident-2026-10-29.md)
for the published evidence, transport findings, bounded identity-read recovery
and an authorized read-only acceptance procedure. Current-identity GETs alone
use two delayed retries (1 and 3 seconds), with a 15-second deadline per attempt.
During a failed initial/background check, cached identity is withheld and the UI
shows reconnecting, then manual retry. Polling/focus/reconnect/mounts cannot
reset an exhausted budget. Session query destruction cancels old work.
Schema/verification/account denials are not transient retries; neither original
actions nor token/sign-out operations use this policy.

## Navigation and classification

- `ClerkShell` retains managed Clerk's host-derived key, proxy URL, branded
  sign-in/sign-up routes and cookie transport. No SDK, secret, session-duration
  or production configuration changes are needed.
- The recovery boundary sits outside session query clients and private contexts.
  Confirmed signed-out protected links return home with replacement. Provider
  initialization is not a sign-out. A previous signed-in -> signed-out transition
  retires the tree immediately and replaces the document with the public home.
- Same-origin API 401s are session-scoped candidates, not conclusive expiry.
  Reload provider metadata and independently read the current identity using
  fresh cookies. A current identity 401 confirms expiry; local-account restriction
  codes remain denial states. An identity success/403/409 is not expiry; a
  network/503 failure leaves a branded retry state without revoking the session.
- One in-flight recovery per session handles concurrent guards, polling and raw
  fetches. Revisions reject old responses, including late JSON bodies. A brief
  healthy-identity cooldown prevents a broken data endpoint from causing repeated
  private-tree remounts.
- Supported Clerk sign-out targets the expired session only. Redirects are
  controlled by the app, use BASE_URL and replace history. A failed or timed-out
  sign-out keeps private UI retired, with a tab-local marker across refresh and
  an honest retry action. Never claim sign-out succeeded on failure.

## Private state and explicit flows

Unmounting the entire session tree cancels and destroys its query clients
(including nested Personal/company caches), selected companies, impersonation
views, permissions, dialogs and unsaved forms. Old destinations and quote-access
pending inputs are removed. Original requests, especially writes, are never
automatically replayed.

Cross-tab retirement messages identify a session, contain no account data or
credentials, and cause independent revalidation. BFCache resume also rechecks.
Clerk continues to own provider cross-tab transitions.

Valid intentionally opened `/account` remains available, including required email
verification/security actions. Generic identity errors no longer offer account
settings as a connection/authorization fix. Sign-in, sign-up, invitation and
quote-access callbacks remain explicit public flows; deliberate quote-access
account switching retains its existing continuation.

## Verification and limits

The records below describe the earlier expiry-only change. Current connectivity
recovery checks and their separate navigation baseline result are recorded in
the linked 2026-10-29 incident report.

- `server/sessionRecovery.test.ts`: classification, concurrent work, stale session
  responses, late bodies, failed sign-out and non-replay.
- `server/sessionRecovery.browser.test.ts`: real guards, session query clients,
  company provider and account page with a synthetic external provider. Includes
  client/Mover/admin/account, initial loading, 401/403/503/offline, mobile Spanish
  and English, concurrent failures, stale responses, cross-tab, history, refresh
  and deliberate login. Also run with `SESSION_RECOVERY_BASE_PATH=/platform`.
- Identity, routing, account relationship, quote access and compiled dashboard
  navigation checks remain separate regression checks.
- The focused expiry tests (root and `/platform`), identity/auth/quote-access
  regression tests, TypeScript and production build passed. The broad
  `npm run test:navigation` reached all client/Mover/admin section links and
  mobile/desktop scroll checks, but is not fully passing: its shared-service
  detail fixture times out on historical timeline content. Running that helper
  against unmodified HEAD also fails, on its outdated assigned-team button
  expectation. Do not describe the whole navigation suite as passing or treat
  these synthetic shared-service fixture failures as real-provider evidence.
- Synthetic tests are **not** evidence of real published Clerk revocation,
  cross-tab cookie propagation, Google callbacks, email delivery or provider
  network failure behavior. The preview screenshot verifies only anonymous home.
  No live session was revoked or production change published.

The separately reported production login incident was traced through its support
reference to the schema-readiness gate, not an expiry path. Production logs
reported a required membership column missing. Read-only production schema access
was unavailable in this task workspace, so the exact missing column and the
approved production schema remediation remain unverified. Do not bypass readiness
or loosen verification to work around that failure.
