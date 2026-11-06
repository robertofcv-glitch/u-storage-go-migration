# Service connections and credentials

Review date: 2026-10-08 UTC; outgoing-services update 2026-11-06. Credential values are deliberately excluded.

See [Safe service activation](service-activation-checklist.md) for the readiness
contract, isolated fixture results and required external approvals.

## Current status

| Service/configuration | What the existing app uses | Status / next action |
| --- | --- | --- |
| PostgreSQL | Replit-managed `DATABASE_URL` | Present. Do not request or replace it manually. |
| Sessions | `SESSION_SECRET` | Present. Keep stable across deployments. |
| Backup recovery | `MIGRATION_BACKUP_PASSPHRASE` | Present; only needed for archive recovery, not ordinary app runtime. |
| Google Places and driving distance | Server-side `GOOGLE_PLACES_API_KEY` | Configured. Live Places and Routes checks passed. The weekday 08:00 Mexico City baseline returned 5.97 km and 29 minutes for Bellas Artes → Anthropology Museum. |
| Browser coverage maps | Separate `VITE_GOOGLE_MAPS_API_KEY` | Owner entered the browser key through Secrets, preview was restarted, and the owner added the preview website restriction. Live preview check on 2026-10-26 verified real Google base-map tiles and server-proxied city autocomplete/details, with no provider authorization errors. Signed-in editor/private saved layers and production remain unverified. |
| Claude primary provider | Working direct `ANTHROPIC_API_KEY`; a complete managed Anthropic pair takes precedence if present | Preserve direct Claude Sonnet 5.5 and compatible parameters (no legacy custom temperature). Missing managed Anthropic variables do not disable the existing direct connection. |
| GPT-5 fallback and audio transcription | Managed `AI_INTEGRATIONS_OPENAI_API_KEY` plus `AI_INTEGRATIONS_OPENAI_BASE_URL` | Both missing. Enable Replit-managed OpenAI; it is required for fallback and `gpt-4o-transcribe`. |
| Gmail | Replit `google-mail` connection | Live sending is no longer paused platform-wide. Sends still require the support mailbox's own verification and release in Communication settings; until then email shows **Needs setup** with the missing step. Owner verifies with one test email to themselves (checklist below). |
| Salesforce | Replit `salesforce` connection, preferred | **Needs setup**: not connected. Alternative env configuration is `SALESFORCE_INSTANCE_URL`, `SALESFORCE_CLIENT_ID`, `SALESFORCE_CLIENT_SECRET`; all are missing. The CRM worker also still needs `CRM_WORKER_APPROVED` / `CRM_TIMER_APPROVED`. Prefer connection setup rather than requesting duplicate secrets. |
| WhatsApp | Twilio credentials in the app's platform-secret store | **Needs setup**: the restored platform-secret store is empty; sends refuse with a clear message (HTTP 423). Current code reads `twilio_account_sid` and `twilio_auth_token` from app settings, not hypothetical `TWILIO_*` environment variables. Configure securely through the authenticated settings workflow or explicitly add secure env support; do not request unused variables. |
| Payments (Stripe) | Restored Stripe profile, or optional `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` env fallback | The active profile's keys are checked read-only (a cached product-list read; no charge, no customer or payment object created). Invalid keys, a key whose mode doesn't match the profile, or sandbox keys in production show **Needs setup** and payment actions refuse. The app creates no charges itself; financial-rule approvals still gate payment flows. Do not replace credentials blindly. |
| Payments (Toku) | Toku approval/config flags | **Needs setup** until its own approval settings are present; requests refuse with the specific missing gate. |
| U-Storage availability | Optional `U_STORAGE_AVAILABILITY_URL` | Missing override is not automatically a failure: current code has a default public availability source. Verify returned real availability separately. |
| U-Storage reservation redemption | `U_STORAGE_RESERVATION_REDEEM_URL`, `U_STORAGE_RESERVATION_CREDENTIAL`, optional `U_STORAGE_RESERVATION_AUDIENCE` | Endpoint/credential absent. Obtain official partner configuration if this flow is required. The code has an audience default; do not invent partner URLs or credentials. |
| Canonical app URL | `APP_URL` | Not set. After a deployment exists, obtain its actual URL through deployment metadata and configure the appropriate trusted base URL. Do not use the development URL as the production URL. |
| Partner embedding | Optional `EMBED_FRAME_ANCESTORS` | Confirm the intended embedding origins before live release. This is policy configuration, not a credential. |
| Outgoing pause | `MIGRATION_MODE` | **Removed from shared/production config on 2026-11-06** — outgoing services are live. Preview and the isolated test runner still force it on as a test-only pause. Never re-add it to deployed config as a way to "turn off" one service; use that service's own setting. |

Platform-provided identity, connector-host, domain, port, and runtime environment
variables are not user-supplied service secrets. Do not request replacements for
them.

## Google Maps / Places setup

The current code calls **Places API (New)** for:

- Address autocomplete.
- Place details/address components and coordinates.
- Text search/geocoding for U-Storage proximity/eligibility.

Driving distance and time now use **Routes API Compute Routes**, with
`DRIVE` and `TRAFFIC_AWARE`, with an explicit departure time of **08:00 on the
next available Monday–Friday in America/Mexico_City**. Before 08:00 on a weekday,
today can be used; at or after 08:00, use the next weekday. Saturday and Sunday
are skipped. Calendar weekdays do not exclude public holidays.
Duration is Google's predicted traffic estimate for that reference time, not
necessarily the customer's scheduled move date or a truck-specific route.
It excludes loading and unloading. The API returns `trafficDepartureTime` and
`trafficTimeZone` alongside distance/time, and the English/Spanish quote label
describes the weekday-morning baseline.

For the current code, the Google Cloud project must:

1. Have billing enabled.
2. Enable **Places API (New)**.
3. Enable **Routes API** for driving distance and time.
4. Use an API-restricted server-side key allowing those services. Browser
   HTTP-referrer restrictions do not suit these backend requests; review
   appropriate server restrictions without guessing allowed outbound IPs.
5. Store the key as `GOOGLE_PLACES_API_KEY` in Replit Secrets, never in chat,
   a frontend `VITE_*` variable, a source file, or the recovered production JSON.

Distance Matrix Legacy is no longer a runtime dependency. The supplied project
denied the previous legacy request; the Routes API replacement subsequently passed
a live development check with the same securely stored key. Routes requests use a
server-side API-key header and a minimal distance/duration field mask.

The city coverage editor and public recovery map now use **Maps JavaScript API**
with a separate browser-restricted `VITE_GOOGLE_MAPS_API_KEY`. Coverage place
search remains server-proxied; there is no browser Places library dependency.
Geocoding still uses server Places Text Search, not a separate Geocoding API.
The Google Maps MCP integration is for assistant tool access, not a runtime
browser credential for the website.

See [Browser Maps setup](city-service-areas.md#browser-maps-setup) for the owner
checklist. Use secure Secrets entry, restart development after configuration, and
reload preview; production needs the browser variable in its build environment
and a **separately approved rebuild/rollout**, not just a runtime restart.
Missing configuration prevents the script request; that condition alone is not
evidence of a billing or referrer failure. After secure browser-key entry and a
preview restart on 2026-10-26, a live-browser check did establish a specific
`RefererNotAllowedMapError`. The owner then added the exact preview HTTPS host
(`/*`) to the key's allowed websites. A subsequent real-browser check verified
`tilesloaded`, map idle, a visible Google base map and city search resolution
without provider authorization errors. The key was not printed; Google Cloud
restrictions were changed by the owner, not the agent. Successful script loading
or map construction alone is not proof of rendering: Google reported the earlier
failure after construction.
Authorization/load failures are setup/retry states and never evidence that an
address is outside coverage.

### Google code-review observations

- The frontend sends an autocomplete session token, but the backend does not
  forward it to Google, and the place-details call does not use it. Correct
  session billing/grouping needs verification.
- Routing failures return `success: false`, null distance/time, and safe error
  codes. Address-based estimate requests fail explicitly instead of returning a
  fixed-distance quote. The wizard blocks advance on failure and permits retry.
  Requests without addresses still support explicitly labeled pricing defaults;
  other pre-existing inventory repricing callers may still use configured defaults.
- The quote summary displays route distance and weekday-morning traffic-aware minutes separately
  from moving-service hours. Current addresses are rechecked instead of relying
  on a stored distance without a corresponding live duration.
- The route service has a 10-second timeout and logs safe codes only.
- No hardcoded Google API-key patterns or public Google environment-variable
  patterns were found in the inspected app source.

### Verification after adding the key

Live development checks on 2026-10-07 passed for autocomplete and place details
(address components and coordinates) using Palacio de Bellas Artes, Mexico City.
After replacing the legacy distance call and setting the weekday-morning default,
the estimate endpoint returned HTTP 200, `distanceSource: "google_maps"`,
5.97 km and 29 minutes to Museo Nacional de Antropología, with departure
`2026-10-08T14:00:00.000Z` (Thursday, 08:00 America/Mexico_City). This was checked
without a quote ID or session ID and no quote was created. The estimate endpoint
does record calculation audit activity.
All 32 focused routing unit tests passed, including request contract, permissions,
billing, quota, missing routes, malformed responses, network errors, timeouts,
weekday/weekend boundaries, local-vs-UTC dates, and month/year boundaries.
Build passed; the full type check retains the 85 pre-existing errors, with none
reported in the distance service or wizard. Storage-proximity checks and
published-environment checks remain outstanding.
The mobile public quote entry page rendered without browser errors. A separate
HTTP check confirmed that a missing destination returns 400 with null distance/time,
not a fallback. Full interactive summary/error/retry verification did not complete:
the specialized browser tester was unavailable and the isolated component harness
could not load an optimized dependency. No real quotes were created for browser
testing. The complete customer quote journey still needs a browser pass.

Use non-personal public sample locations to check autocomplete, select a result,
retrieve address components/coordinates, validate storage proximity, and calculate
driving distance. Distinguish an API permission/billing/restriction failure from an
empty location result. Verify both Preview and the eventual published environment.
Do not create customer quotes or expose the key in logs during the smoke test.

## LLM review

- Supported request models are **`claude-sonnet-5-5`** and **`gpt-5`**, both
  recorded as vision-capable. The older imported OpenAI models are inactive.
- The active agent configuration still selects Claude and retains its 8000-token
  limit.
- All seven primary English/Spanish prompt pairs are populated: greeting, system,
  mission, guardrails, inventory rules, image analysis, and document parsing.
  Presence was checked without printing prompt text. This does not establish
  bilingual semantic consistency.
- Chat, image/video-frame analysis, document parsing, and translations use the
  existing provider adapter. Audio uses **`gpt-4o-transcribe`** separately.
- All **17** provider/response-contract unit tests passed. These use controlled
  transports; they do not establish live provider connectivity.
- Direct Claude was subsequently connected and Sonnet 5.5 validated with compatible
  parameters. This service-readiness work makes no metered live LLM requests and
  preserves that configuration. Native OpenAI was subsequently provisioned and
  GPT-5 chat access verified independently; see `docs/ai-connection-status.md`.
- Media upload processing has now been reviewed and repaired. Local processing,
  deterministic imports, request contracts and upload UI checks passed; real AI
  transcription still requires a separate live test despite successful managed
  OpenAI provisioning; direct Claude supports
  the existing perception adapter. See
  `docs/media-file-readiness.md` for tested formats and limits.
- The connector directory does not expose managed Anthropic/OpenAI as ordinary
  connector entries. Replit's documentation describes enabling them separately
  through Replit AI Integrations in the project Integrations panel, with approval
  for managed credentials. Do not solve that setup gap by requesting personal
  Anthropic/OpenAI keys contrary to this project's instructions.

### Verification after managed providers are provisioned

The earlier 2026-10-08 managed-provider reconnection attempt remained blocked: this Agent session exposed
no native activation/approval control, and all four managed variables were absent
from the running preview server at that time. This OpenAI setup blocker was
subsequently resolved through the native setup callback, followed by a preview
restart and a successful independent GPT-5 request. Organization switches are already confirmed
enabled; do not ask to repeat them. See `docs/ai-connection-status.md` for current
evidence, verification limits and the resume condition. Direct Claude was later
verified independently; preview now reports audio configured, but transcription
has not yet been tested live. Published
runtime and live transcription support remain unverified.

Check Claude text/structured inventory output, an explicitly selected GPT-5 call,
the adapter's fallback behavior, a synthetic image/vision request, document
parsing, and audio transcription using a non-personal sample. Check that returned
inventory conforms to the app contract and that malformed/refused/truncated
responses fail explicitly. Preserve the existing model choices and source prompt
configuration rather than re-seeding the restored database.

## Safety and remaining publication checks

Outgoing services are live, but connection setup alone still does not approve
CRM backlog delivery, catch-up sends, reservation redemption or domain changes.
Each service keeps its own credential, approval and release checks.

### Go-live retirement of old queued items

On startup with outgoing services live, a repeat-safe step marks queued items
created before **2026-11-06T04:30Z** as `retired` with the reason "Retired at
go-live: created before outgoing services were turned on; never sent". Rows are
kept, never deleted, and counts are logged per category (`outbound.retired`).

- **Fail-closed prerequisite.** Until the retirement transaction commits, every
  outgoing path stays on hold exactly as if paused, and the workers (CRM,
  pre-quote receipts, Toku, collection expiry) do not start. If it fails, the
  status card shows "Sending is on hold until items queued before go-live are
  retired" and it retries automatically every 5 minutes.
- **Reasons.** CRM and paid-confirmation rows keep the reason in their error
  field. Pre-quote receipts keep a frozen message snapshot, so their reason is
  recorded as an `outbound.retired` entry in the activity log instead.
- **Terminal.** A quote whose CRM entry was retired never gets a new deliverable
  CRM entry from later edits or storage acceptance.

| Store | Retired | Already protected by existing safeguards |
| --- | --- | --- |
| CRM outbox | everything not sent/retired | — |
| Pre-quote receipts | `pending` | 24-hour expiry; held/review excluded |
| Paid-service confirmations | `pending` / `failed` | frozen generation/cutoff; suppressed/review/accepted are immutable |
| Support email operations | not touched | current-generation scope, human takeover, uncertain = review |
| Toku / collection records | not touched | Toku approval flags; no provider calls without them |
| WhatsApp records | not touched | Twilio not configured; uncertain sends stay in review |

### Owner checklist (no queries)

1. Republish.
2. Open **System → Communication settings**; the service status card shows each
   service as Ready / Needs setup / Turned off with a plain reason.
3. In the **Support inbox**, send one new email to your own address.
4. Confirm it arrives.

Still needs credentials or approvals: Twilio (WhatsApp), Salesforce (CRM),
Toku settings, and valid live Stripe keys if the current profile fails the check.

See `docs/publish-readiness.md` for the remaining startup, permission, logging,
type-check, and production-data-copy blockers.

## Sources

- https://developers.google.com/maps/documentation/places/web-service/cloud-setup
- https://developers.google.com/maps/documentation/places/web-service/place-autocomplete
- https://developers.google.com/maps/documentation/distance-matrix/overview
- https://developers.google.com/maps/documentation/routes/compute_route_directions
- https://docs.replit.com/features/integrations/replit-ai-integrations
