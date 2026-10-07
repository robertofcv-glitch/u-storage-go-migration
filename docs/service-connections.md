# Service connections and credentials

Review date: 2026-10-07 UTC. Credential values are deliberately excluded.

## Current status

| Service/configuration | What the existing app uses | Status / next action |
| --- | --- | --- |
| PostgreSQL | Replit-managed `DATABASE_URL` | Present. Do not request or replace it manually. |
| Sessions | `SESSION_SECRET` | Present. Keep stable across deployments. |
| Backup recovery | `MIGRATION_BACKUP_PASSPHRASE` | Present; only needed for archive recovery, not ordinary app runtime. |
| Google Places and driving distance | Server-side `GOOGLE_PLACES_API_KEY` | Added securely. Live autocomplete and place-details checks passed. Driving distance failed: Google returned `REQUEST_DENIED` because Distance Matrix Legacy is not enabled for this project. |
| Claude primary provider | Managed `AI_INTEGRATIONS_ANTHROPIC_API_KEY` plus `AI_INTEGRATIONS_ANTHROPIC_BASE_URL` | Both missing. Enable Replit-managed Anthropic; do not substitute a personal API key or invent a proxy URL. |
| GPT-5 fallback and audio transcription | Managed `AI_INTEGRATIONS_OPENAI_API_KEY` plus `AI_INTEGRATIONS_OPENAI_BASE_URL` | Both missing. Enable Replit-managed OpenAI; it is required for fallback and `gpt-4o-transcribe`. |
| Gmail | Replit `google-mail` connection | Existing authorization attached. The app's read-only connection check passed. No mail was sent; migration mode still blocks delivery. Sender-alias verification and a separately approved send test remain outstanding. |
| Salesforce | Replit `salesforce` connection, preferred | Available but not connected. Alternative env configuration is `SALESFORCE_INSTANCE_URL`, `SALESFORCE_CLIENT_ID`, `SALESFORCE_CLIENT_SECRET`; all are missing. Prefer connection setup rather than requesting duplicate secrets. |
| WhatsApp | Twilio credentials in the app's platform-secret store | The restored platform-secret store is empty. Current code reads `twilio_account_sid` and `twilio_auth_token` from app settings, not hypothetical `TWILIO_*` environment variables. Configure securely through the authenticated settings workflow or explicitly add secure env support; do not request unused variables. |
| Payments | Restored Stripe profile, or optional `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` env fallback | One restored profile has both sandbox and live credential fields. Presence only was checked; validity was not tested. Do not replace credentials blindly. Stripe API routes remain blocked in migration mode. |
| U-Storage availability | Optional `U_STORAGE_AVAILABILITY_URL` | Missing override is not automatically a failure: current code has a default public availability source. Verify returned real availability separately. |
| U-Storage reservation redemption | `U_STORAGE_RESERVATION_REDEEM_URL`, `U_STORAGE_RESERVATION_CREDENTIAL`, optional `U_STORAGE_RESERVATION_AUDIENCE` | Endpoint/credential absent. Obtain official partner configuration if this flow is required. The code has an audience default; do not invent partner URLs or credentials. |
| Canonical app URL | `APP_URL` | Not set. After a deployment exists, obtain its actual URL through deployment metadata and configure the appropriate trusted base URL. Do not use the development URL as the production URL. |
| Partner embedding | Optional `EMBED_FRAME_ANCESTORS` | Confirm the intended embedding origins before live release. This is policy configuration, not a credential. |
| Migration isolation | `MIGRATION_MODE=true` | Remains enabled. Do not disable as part of attaching credentials. |

Platform-provided identity, connector-host, domain, port, and runtime environment
variables are not user-supplied service secrets. Do not request replacements for
them.

## Google Maps / Places setup

The current code calls **Places API (New)** for:

- Address autocomplete.
- Place details/address components and coordinates.
- Text search/geocoding for U-Storage proximity/eligibility.

It calls **Distance Matrix API (Legacy)** for driving distance and time.

For the current code, the Google Cloud project must:

1. Have billing enabled.
2. Enable **Places API (New)**.
3. Already have access to **Distance Matrix API (Legacy)** if retaining the
   existing driving-distance implementation.
4. Use an API-restricted server-side key allowing those services. Browser
   HTTP-referrer restrictions do not suit these backend requests; review
   appropriate server restrictions without guessing allowed outbound IPs.
5. Store the key as `GOOGLE_PLACES_API_KEY` in Replit Secrets, never in chat,
   a frontend `VITE_*` variable, a source file, or the recovered production JSON.

Google's official documentation states that Distance Matrix is Legacy and cannot
be newly enabled for new Google Cloud projects. Reusing the original configured
project is the least disruptive option. If that is unavailable, update the
distance implementation to **Routes API** and verify it before relying on quote
distances; adding a key alone will not fix a unavailable legacy API.

No Maps JavaScript or separate Geocoding API dependency was found in the current
source: geocoding uses Places Text Search. The Google Maps MCP integration is for
assistant tool access, not a runtime credential for the website.

### Google code-review observations

- The frontend sends an autocomplete session token, but the backend does not
  forward it to Google, and the place-details call does not use it. Correct
  session billing/grouping needs verification.
- The distance service returns `success: false` with fixed fallback values when
  configuration or upstream requests fail. Quote callers may retain a default
  distance. Do not certify quote pricing until a real driving-distance request
  passes.
- No hardcoded Google API-key patterns or public Google environment-variable
  patterns were found in the inspected app source.

### Verification after adding the key

Live development checks on 2026-10-07 passed for autocomplete and place details
(address components and coordinates) using Palacio de Bellas Artes, Mexico City.
The quote estimate endpoint was checked without a quote ID or session ID and no
quote was created. Driving distance to Museo Nacional de Antropología failed with
Google's legacy-API-not-enabled error; the response explicitly reported
`distanceSource: "fallback"` and 20 km, not a verified route distance.
Storage-proximity checks and published-environment checks remain outstanding.

Use non-personal public sample locations to check autocomplete, select a result,
retrieve address components/coordinates, validate storage proximity, and calculate
driving distance. Distinguish an API permission/billing/restriction failure from an
empty location result. Verify both Preview and the eventual published environment.
Do not create customer quotes or expose the key in logs during the smoke test.

## LLM review

- Active configured models are **`claude-sonnet-4-6`** and **`gpt-5`**, both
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
- The app's current provider-status check reports neither primary nor fallback
  configured. No live LLM request was made.
- The connector directory does not expose managed Anthropic/OpenAI as ordinary
  connector entries. Replit's documentation describes enabling them separately
  through Replit AI Integrations in the project Integrations panel, with approval
  for managed credentials. Do not solve that setup gap by requesting personal
  Anthropic/OpenAI keys contrary to this project's instructions.

### Verification after managed providers are provisioned

Check Claude text/structured inventory output, an explicitly selected GPT-5 call,
the adapter's fallback behavior, a synthetic image/vision request, document
parsing, and audio transcription using a non-personal sample. Check that returned
inventory conforms to the app contract and that malformed/refused/truncated
responses fail explicitly. Preserve the existing model choices and source prompt
configuration rather than re-seeding the restored database.

## Safety and remaining publication checks

Connection setup does not approve live sending, payment processing, CRM backlog
delivery, reservation redemption, or original-site cutover. Keep migration mode
enabled and use separate approval for write/send tests with identified recipients
or targets.

See `docs/publish-readiness.md` for the remaining startup, permission, logging,
type-check, and production-data-copy blockers.

## Sources

- https://developers.google.com/maps/documentation/places/web-service/cloud-setup
- https://developers.google.com/maps/documentation/places/web-service/place-autocomplete
- https://developers.google.com/maps/documentation/distance-matrix/overview
- https://docs.replit.com/features/integrations/replit-ai-integrations
