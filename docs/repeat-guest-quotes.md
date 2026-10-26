# Repeat guest quotes and metered-work budgets

## Scope and evidence

The original public route restored `quote_submission_receipt` from session
storage and placed restart below a full-height confirmation. Embedded U-Storage
and reservation confirmations used history receipts without a restart action.
There was no intentional one-quote guest policy. Public (including partner
branding), embedded and reservation confirmations now share an in-card restart.
No account is required for another ordinary submission.

Restart clears the active draft mapping, inventory snapshot and managed-signup
handoff and explicitly creates a new session identity. It does not call a quote
mutation endpoint or reset the visitor cookie, server counters or prospect
allocation protection. Reservation restarts discard the previous verified
reservation claim and use manual context; a completed reservation is not redeemed
again. Partner/campaign attribution remains. Up to ten public references remain
in this tab's session history, linked only to `/quote-access`; possession of a
reference never authorizes private reads. Submitted rows remain immutable to
draft autosaves and return receipt-only retries.

Public receipt state is kept separately from the active draft, per surface.
Back/forward-cache and history restoration re-read that receipt so an older
mounted wizard cannot revive a capability whose draft has since been submitted.
Explicit restart clears only the surface's active receipt, not reference history
or any server budget.

Session storage is per-tab. Cloned tabs may resume the same draft capability;
server draft locks and immutable-submission handling prevent last-tab retries
from modifying a submitted record. An explicit restart in one tab rotates only
that tab's draft. A stale wizard reports that its quote was submitted instead
of treating receipt-only autosaves as saved new inventory.

## Effective initial defaults

All integer overrides below use the `QUOTE_BUDGET_` environment prefix. Invalid,
zero or negative overrides fail closed, not unlimited. Do not rotate the shared
`SESSION_SECRET` as a limit-reset mechanism. Overrides require a normal process
restart. No challenge provider or claim of perfect bot detection is included.

| Suffix | Default | Scope |
| --- | ---: | --- |
| `SUBMISSIONS_DAY` | 3 | New guest submissions, rolling 24 h, signed visitor |
| `SUBMISSIONS_15M` | 2 | New guest submissions, rolling 15 min, signed visitor |
| `IP_SUBMISSIONS_15M` / `IP_SUBMISSIONS_DAY` | 40 / 200 | Independent aggregate network safeguards |
| `DRAFTS_15M` / `DRAFTS_DAY` | 10 / 30 | Attempted new guest draft allocations, visitor |
| `IP_DRAFTS_15M` / `IP_DRAFTS_DAY` | 80 / 400 | Aggregate draft flood safeguard |
| `CHAT_15M` / `CHAT_DAY` | 60 / 200 | Chat requests, visitor |
| `UPLOAD_15M` / `UPLOAD_DAY` | 12 / 24 | Upload requests/files, visitor |
| `CALCULATION_15M` / `CALCULATION_DAY` | 60 / 200 | Calculation requests, visitor |
| `IP_CHAT_15M` / `IP_UPLOAD_15M` / `IP_CALCULATION_15M` | 600 / 120 / 600 | Aggregate request safeguards |
| `GLOBAL_CHAT_15M` / `GLOBAL_UPLOAD_15M` / `GLOBAL_CALCULATION_15M` | 600 each | Aggregate service requests |
| `GLOBAL_CHAT_DAY` / `GLOBAL_UPLOAD_DAY` / `GLOBAL_CALCULATION_DAY` | 6000 each | Aggregate service requests |
| `GLOBAL_REQUESTS_15M` | 600 | Combined metered provider work |
| `INPUT_BYTES` | 96000 | Serialized JSON input, before work |
| `UPLOAD_BYTES_DAY` | 104857600 | Multipart bytes per visitor, rolling 24 h |
| `VISITOR_SPEND_DAY` / `IP_SPEND_DAY` / `GLOBAL_SPEND_DAY` | 8000000 / 40000000 / 80000000 | Conservative weighted spend units, rolling 24 h |
| `CALCULATION_SPEND_DAY` / `IP_CALCULATION_SPEND_DAY` / `GLOBAL_CALCULATION_SPEND_DAY` | 2000000 / 20000000 / 60000000 | Independent routing/calculation work units, rolling 24 h |
| `AUDIO_SECONDS` / `VIDEO_SECONDS` | 300 / 600 | Maximum duration; no silent truncation |

Hard ceilings: 8000 characters in one chat message, 80 history entries (the
existing chat uses the most recent ten), 500 inventory lines, one file per
request, five 1 KiB fields, six multipart parts, 25 MiB file maximum and the
existing per-kind limits from `shared/inventoryUpload.ts`. Multipart requests
must declare their length and be at most 26 MiB; chunked/undeclared uploads are
rejected before parsing.

Concurrency: two active operations per visitor per endpoint, twelve per IP,
twenty globally; combined provider-work limits additionally enforce two per
visitor, twelve per IP and twenty globally across chat and uploads. Combined
provider request ceilings are 1000/visitor/day and 10000/IP/day. Expiring leases
survive process crashes for at most ten minutes; normal completion releases
them, not browser disconnection. Provider calls time out after thirty seconds.
No new provider attempt begins after eight minutes within a bounded operation.

Before metered work, chat reserves **200000** spend units and each upload
**500000**. These are conservative capacity reservations, not currency charges
or reported actual tokens. Chat is capped at two logical calls (normal reply
plus the existing evidence-based recovery), 4096 output tokens per call and
100000 total text-byte/image/output units. Uploads allow twelve logical calls,
16000 output tokens per call and 250000 cumulative units. Each image reserves
8192 units. Each full request is reserved at twice its logical ceiling for the
existing primary/fallback adapter. Audio is additionally bounded to five
minutes before transcription. This allows normal multi-message inventory and
multi-frame video work rather than a one-message allowance. Conservative
reservations are **not refunded** for provider failures or rejected malformed
requests; retries can spend request budgets. Submission retries are different:
only a successfully finalized new quote consumes submission allowance.

Same-draft identical calculations reuse a one-minute durable result only after
current quote authorization is checked. The reuse key includes signed visitor,
server-recognized account and exact request input. In-flight duplicates return
a short busy response before another route-provider call. Cached results contain
only the calculation's existing public result, not prompts, inventory inputs,
contacts or private quote records. Request admission still counts requests,
including cache hits, to prevent unbounded polling.

The calculation request gate also covers partial saves (which recalculate
inventory), storage recommendations/address validation and public pricing
resolution, not just the explicit calculate-estimate URL. This does not charge
submission allowance for autosaves.

The pre-existing prospect allocation limiter remains **40 newly allocated
profiles per IP per 15 minutes**. It is independent of submissions and does not
equate a household IP with one visitor. Autosaves/resumed sessions do not consume
new draft admission or new-submission allowances; changing contacts can still
consume that pre-existing profile-allocation budget.

Each admitted calculation-family request also reserves **10000** independent
calculation work units before routing/geocoding/recalculation work. These do not
consume the customer's AI capacity; cached requests still reserve capacity
conservatively.

## Storage, privacy and failure behavior

`usg_visitor` is server-issued, signed, HttpOnly, SameSite=Lax, Secure on HTTPS
and valid for thirty days. It identifies a browser, not a verified customer.
No client-supplied visitor ID, authentication flag or new quote ID bypasses
hard budgets. Cookie clearing can mint a new visitor, but independent aggregate
network, global request/concurrency/spend and profile-allocation limits remain.
Distributed abuse and deliberate cookie churn are not perfectly detectable.
IP comes only from Express `req.ip`, under the application's existing trusted
proxy configuration; do not read arbitrary forwarding headers here. Confirm
that proxy configuration against the release topology before activation.

`quote_abuse_budgets` stores keyed HMAC identifiers, bounded rolling timestamp/
cost events, expiring leases and short-lived numeric calculation results.
It never stores raw IP addresses, contact details, conversations or provider
payloads. Sorted transaction advisory locks give cross-process atomic admission.
Submission allowance updates run inside the same transaction as finalization,
after validation, with submitted receipt retries returning before charging.
Other budget operations use a dedicated pool whose only mutations target the
ledger: general/business-data read-only and outbound safeguards stay intact.
Expired rows are removed in bounded batches during metered admission; idle
expired rows do not count toward future admission.

Limit errors provide a no-store response, bilingual message, phone and verified
consultation route. Timed errors carry `Retry-After` seconds and matching
`retryAt`; byte/input limits and setup failures do not invent retry times.
The accessible bilingual recovery notice preserves mounted draft/inventory
state, offers a working `tel:8009660000`, email to the existing support mailbox,
verified previous-reference access and a dismiss action, without promising
manual continuation or AI completion for unrelated failures. Provider outages
keep their existing distinct provider-unavailable responses.

Telemetry adds only authored rejection/unavailable events with status and
blocked outcome. No raw key, prompt, provider payload, contact or pricing rule
is emitted. Budget storage/configuration failure denies new work explicitly.

## Verification and release requirements

For the 2026-10-26 inventory-estimate incident, evidence limitations, classified
readiness diagnostics and separately approval-gated recovery, see
[`inventory-estimate-recovery.md`](inventory-estimate-recovery.md). Do not
interpret budget-infrastructure 503s as exhausted allowances or bad addresses.

Use `node scripts/run-isolated-tests.mjs server/quoteSubmission.integration.test.ts server/quoteBudgets.integration.test.ts server/repeatQuote.browser.test.ts`
and the existing inventory-media, Clara recovery and public quote saving tests.
Tests use disposable synthetic databases and mocked browser API/provider paths;
they are not evidence of production identity, delivery or metered provider work.

Apply **only** the reviewed additive `0066_quote_abuse_budgets.sql` to an approved
development/release database through its existing approved schema process.
There is no runtime or production migration hook. New ledgers are classified as
excluded clean-launch operational data; do not import historical counters.
Missing ledger schema fails closed rather than disabling budgets.

Before an approved release, verify the actual database role can write only the
required ledger and existing authorized quote paths, stable shared signing
configuration, configured overrides, proxy topology, runtime provider timeouts,
normal inventory size and aggregate usage against expected traffic. Start with
these conservative limits, tune the independent network/global thresholds from
safe aggregate rejection evidence, and separately evaluate a real configured
challenge provider only if necessary. Do not activate outbound services,
remove migration/read-only guards, or test real customer/provider traffic as
part of this change.

## Public versus internal scope

### Temporary public testing switch

Set the server environment variable `PUBLIC_QUOTE_LIMITS_ENABLED=false` to
temporarily pause public visitor/IP allowances while testing. Only the exact
value `false` disables them; missing, `true` or unexpected values enforce them.
Restart Preview after changing it; the published website needs a republish.
Set it back to `true` and restart/republish to restore normal limits.

This pauses guest draft/submission quotas, public per-visitor/IP chat, upload,
calculation, spend, concurrency and daily upload-byte allowances, plus the
public Clara, Places/coverage, estimate and storage endpoint rate limits.
Existing ledger entries are retained, not reset; while paused, public quota
entries are not charged. Re-enabling resumes still-current rolling windows.

Global provider request/concurrency/spend ceilings, protection-ledger readiness,
hard request/file sizes, provider attempt/time/output caps, authentication,
record ownership, login/reset limits and launch/outbound safeguards stay on.
This is not an unrestricted provider-spending mode or a bypass for unavailable
protection infrastructure. Do not use a browser parameter or client flag to
control this setting.

Public metered visitor/IP allowances apply to guests and ordinary signed-in
customers. Signing in alone is not a metered exemption. The existing signed-in
draft/submission exemption is unchanged.

Authorized staff with the same verified identity, active stored admin role and
active `module:quotes` permission (or wildcard) required by assisted sales do
not consume public visitor/IP request, concurrency, spend or daily upload-byte
allowances. This works on shared endpoints and with an exhausted public browser
cookie or network. Browser headers, body fields, route names, Origin and Referer
cannot confer this classification. Authority lookup failure blocks metered
work; it never grants an exemption. Existing record access, lifecycle,
assisted persistence readiness and launch safeguards remain independent.
Assisted draft creation/save/finalize already use their protected admin routes,
not the guest draft/submission ledger.

Global per-family and combined provider request/concurrency/spend ceilings,
hard request/file sizes, provider attempt counts, cumulative input, output
clamps and time ceilings apply to internal work too. Global admission failures
use `QUOTE_BUDGET_SAFETY`, not public allowance copy. Exact calculation reuse
remains behind current record access and binds staff results to the verified
account, draft/session and exact request, without requiring a public visitor
cookie. Guest/customer reuse retains the visitor binding.

Submission exhaustion uses the approved Spanish message:
“Has llegado a tu límite de cotizaciones. Con mucho gusto te ayudamos a
continuar: llámanos al 800 966 0000. Tus datos se conservan.”
English, new-draft and automatic-processing allowance wording are separately
contextualized. Infrastructure, oversized input, already-running calculations
and safety-capacity failures remain distinct. Only actual timed rejections
include retry guidance. Estimate retry is disabled until its reported time;
the generic notice has no retry shortcut. The notice never clears form data
and offers a callable phone and previous-quote access. Internal dashboards
suppress external assistance and retire public notice state on navigation.

Additional isolated checks:
`node scripts/run-isolated-tests.mjs server/publicQuoteScope.integration.test.ts server/quoteLimitRecovery.browser.test.ts client/src/lib/estimateRecovery.test.ts`.
These use synthetic identities, ledgers and responses, not live provider or
production evidence. Production verification remains pending a separately
approved release: validate trusted proxy/signing configuration and use real
authorized and ordinary customer sessions on a shared network. No counters,
capacity defaults, production schema, outbound guards or pricing were changed.

The public submission/repeat-quote, estimate recovery (endpoint and browser),
assisted start/storage-finalization, quota/provider-ceiling and local Clara/media
checks passed in isolation. The broader
`server/assistedSalesAccess.integration.test.ts` additionally attempted during
verification failed at the independent `/api/admin/quotes/sales-attribution`
read (503 instead of 200), before its assisted-create checks. That attribution
failure was not changed or represented as a passing check here.
