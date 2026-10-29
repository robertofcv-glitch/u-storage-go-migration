# Intermittent account connectivity — 2026-10-29

## Finding and incident evidence

The screenshot is an **application identity-verification failure**, not proof
that Clerk logged the account out. The failed dependency is the backend
provider-session read. Its ultimate transport/provider cause remains unknown.

A read-only production investigation checked the 17:00–17:05 UTC window,
separately from the development preview. Deployment metadata identified the
public autoscale deployment at https://u-storage-go.com.mx, with a successful
serving build `f6d3191f-0d11-4e6b-afa5-c6968568a991`, created 2026-10-28 at 23:26:10.418 UTC and updated at
23:29:14.490 UTC. No listed build fell inside the incident window.

| UTC | Evidence |
| --- | --- |
| 17:01:02.554 | `auth.identity_connected`, then identity GET 200 in 754 ms |
| 17:01:18.536 | ready, then identity GET 200 in 701 ms |
| 17:01:34.835 | ready, then identity GET 200 in 808 ms |
| 17:02:00.159 | `auth.identity_failed`, `provider-session`, request `c960fb5a-32f1-4a8d-8e6a-36d0c39a4b28` |
| 17:02:00.165 | same request, GET `/api/impersonate/current`, 503, **10046 ms** |
| 17:02:09.682 | another `auth.identity_failed`, `provider-session` |
| 17:02:09.687 | same second request, GET **`/[unmatched]`**, 503, **10018 ms** |
| 17:04:25.370 | identity GET 401, 117928 ms |
| 17:04:35.633 | identity GET 401, 126370 ms |

The second request's route was unmatched in the historical logs: its auth stage
is established, but its exact endpoint is not. The later 401s have neither a
definitive session-status record nor enough detail to attribute them to this
account or prove session expiry. No subsequent ready event was found in this
bounded window. Nearby successes prove earlier availability, not later recovery.
No user/session identifiers were needed or retained.

A later read-only log refresh exposed `auth.identity_connected` at
17:06:47.236 UTC, followed by the same request's identity GET 200 in 769 ms at
17:06:47.408. This establishes later endpoint availability, outside the original
five-minute window; it does not establish recovery for the screenshot's account.

Historical records lack the underlying provider status/transport error.
Ten-second elapsed time alone does **not** prove a timeout, rate limit, outage,
revocation, database issue or a particular upstream/network fault.

## Source and synthetic transport findings

- The production proxy precedes body parsing; Clerk middleware precedes the
  application's account bridge. The failing authored stage is after middleware
  authentication and before provider-user/local identity resolution.
- The installed Express client delegates these reads to `@clerk/backend`.
  Its `buildRequest` uses native fetch without an application-configured abort
  signal, read retry loop or explicit ten-second deadline. It parses the
  response then constructs a `ClerkAPIResponseError`.
- In its fetch-error path the installed SDK replaces the original error with
  `unexpected_error` and copies the raw message internally, losing the original
  transport code/cause. Existing private logging correctly did not print that
  message. A generic old failure therefore cannot be classified retrospectively.
- A synthetic local HTTP upstream exercises the actual installed SDK: delayed
  active response, 429, 503, 401/404 and reset connection. Controlled diagnostic
  events additionally verify timeout classification and concurrent isolation.
  These are candidate reproductions, **not production root-cause confirmation**.
- Native transport failures are now observed only within the two provider
  identity reads. A weak request association handles reused socket contexts.
  Only allowlisted classifications are retained; headers, URL, body, provider
  error messages, cookies, tokens, user/session identifiers are never copied.
  No provider transport/settings/package change was justified by the evidence.

## Behavior and safety

Identity GETs have two automatic retries after 1 and 3 seconds. Each attempt has
a 15-second client deadline (at most roughly 49 seconds total, subject to browser
scheduling). Initial and background failures show reconnecting, then a stopped
manual-retry state. A fresh successful verification restores access.

The shared session query owns the budget. Poll/focus/reconnect and observer
mounts cannot restart failed checks. Concurrent manual reads share the flight.
Manual retry starts a new explicit budget. Session changes destroy the old
query client/tree and abort its pending fetch/backoff. Stale bodies cannot
restore the old identity. Cached identity is not exposed during failure.

Only network/deadline failures, 429/502/504 and selected identity-unavailable
503 stages qualify. Provider credential/request rejection explicitly disables
automatic retry and remains 503, **not** browser-session revocation.
Schema/local-identity denials, verification, account restrictions and permission
decisions remain authoritative and do not use the transient budget. A confirmed
invalid session still uses the independent session-retirement boundary;
explicit sign-out and cross-tab retirement remain unchanged. No writes, token
minting, sign-outs or original failed operations are retried by this feature.

Safe logs correlate `X-Request-ID` (the UI support reference) with authored
stage, stage/total duration, bounded provider status and failure class:
timeout, transport, throttled, provider failure, provider rejection or unknown.
Only returned inactive/mismatched session evidence authorizes the existing
session denial; a provider HTTP 401 is not itself such evidence.

## Authorized read-only acceptance

1. After a separately approved merge/release, use an owner-authorized signed-in
   account in the intended environment. Do not export cookies/tokens or use
   production keys in preview. Do not revoke real sessions for this test.
2. Open an already-permitted dashboard, then perform only current-identity GETs.
   Check a healthy response and ordinary focus refresh.
3. In that browser only, block the identity GET or temporarily go offline.
   Verify private content closes, reconnecting appears, exactly two delayed
   retries occur, then polling/focus do not restart requests.
4. Restore connectivity and select manual retry. Verify the same permitted
   workspace returns; no form/action/payment/message was resubmitted.
5. Correlate any failure's UI reference with the authored stage and duration
   records. Do not copy raw provider bodies or credentials into a report.
6. For a separately authorized explicit sign-out, verify private state retires
   and home replaces the document. Definitive revocation remains covered by
   isolated fixtures, not destructive live-session tests.

No authenticated real-provider session was available to this task's browser.
Historical production logs and synthetic fixtures are reported separately.
The signed-in published UI and real-provider recovery are **not verified**.
No production publication, schema migration, session revocation, settings or
customer-data changes were performed.

## Validation results

- **Passed:** actual installed SDK/synthetic upstream and safe diagnostic
  classification tests; identity retry policy tests.
- **Passed:** isolated `server/clerkAuth.integration.test.ts`,
  `server/clerkExistingPlatform.integration.test.ts`,
  `server/privateLogging.test.ts`, `server/sessionRecovery.test.ts`.
  The extended fresh-platform test includes provider-session 429/503/401/404,
  provider-user timeout, reference correlation, no local provisioning during
  unavailability, and returned revoked/expired session denial.
- **Passed:** `server/sessionRecovery.browser.test.ts` at `/` and with
  `SESSION_RECOVERY_BASE_PATH=/platform`. These use the actual auth hook and
  query library, real guards and multiple observers with only provider/API
  fixtures. They cover initial/offline/429/502/504 recovery, a hung request's
  client deadline, exhausted polling/focus, manual retry, background recovery,
  concurrent reads, old backoff and late identity cancellation, denials,
  cross-tab retirement and non-replay of writes.
- **Passed:** `node scripts/test-identity-recovery.mjs` for stable missing
  identity, source-read-only and verification errors plus manual recovery.
- **Passed:** `npm run check`, `npm run build`. Build emitted existing Zod
  annotation, large-chunk and `productionSeed.ts` CJS/import-meta warnings.
- **Passed:** dashboard cache checks and the focused compiled dashboard
  navigation run with `NAV_SALES_ONLY=1` (admin/restricted, desktop/mobile).
- **Separate baseline failure:** `npm run test:navigation` passed its four
  cache tests and client section/scroll checks, then failed at
  `/mover/dashboard/jobs`. The fixture supplies no modern partner-work
  envelope; the work board throws while reading `invitations`, and the current
  navigation assertion detects its error boundary.
  `NAV_AUTH_SOURCE_REF=HEAD NAV_MOVERS_ONLY=1 node --import tsx --test
  server/dashboardNavigation.browser.test.ts` reproduced the same failure
  using the unchanged pre-task auth hook **with all current assertions still
  enabled**. This is not a passing full-navigation suite and was not repaired
  as part of account connectivity. The new test-only source selector exists
  solely to make that comparison reproducible.
- Preview restart came up cleanly. A preview screenshot showed anonymous home,
  not signed-in account UI. Rendered signed-in recovery above was synthetic.
