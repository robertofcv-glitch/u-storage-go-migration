# AI connection status

## Latest native OpenAI verification — 2026-10-11

Native setup succeeded through
`setupReplitAIIntegrations({ providerSlug: 'openai' })`. Both managed OpenAI
configuration fields are present in development. Preview was restarted and
now reports audio as available with `configured_unverified`, while payments,
email, WhatsApp, and CRM remain paused by migration mode.

An independent live request through `createAiClient` used the existing `gpt-5`
model and request parameters, with no Anthropic credentials. It returned “OK”
from `gpt-5-2025-08-07`, without fallback, using 23 tokens.

This verifies development native OpenAI chat access, not speech transcription,
production configuration, the signed-in admin status screen, or a complete
quoting workflow. The one-off probe does not populate the running server's
admin diagnostic cache; a protected UI check can still show “not checked.”
The older missing-configuration and setup-blocked findings below describe the
pre-recovery state.

## Diagnostic status behavior

### Claude credential-source selection — 2026-10-11

Native Anthropic setup succeeded through
`setupReplitAIIntegrations({ providerSlug: 'anthropic' })`. Independent live
requests using native and personal credentials both returned “OK” from
`claude-sonnet-5-5`, with no OpenAI fallback, consuming 24 tokens each.

The Anthropic provider row now uses the platform's standard Select control and
an explicit save action. The selected source is persisted as a non-secret enum
in the existing provider configuration registry. Both credentials remain in
Secrets; the default preserves personal-key billing until an admin saves a
different source. No schema migration or customer-record edits were needed.

Real Claude requests resolve the saved selection before contacting a provider.
Source switching invalidates cached proof; missing credentials for the selected
source are not replaced by the other Claude key. Existing OpenAI fallback
behavior is unchanged.

Type checking and 39 focused tests passed. A controlled browser test exercised
the real panel, saving in both directions and mobile keyboard behavior, with
intercepted API responses. The signed-in settings screen and a real
authenticated database-backed save were not exercised. Unauthenticated status
and source-change requests returned HTTP 401; authentication was not bypassed.

The AI tab at `/admin/dashboard/settings` distinguishes supported credential
presence from successful live requests for each displayed model.

- **Not configured:** this app lacks a complete managed pair or, for Claude,
  a personal `ANTHROPIC_API_KEY`.
  Workspace permission switches can still be enabled.
- **Configured / not checked:** credentials exist, but there is no current
  successful live check.
- **Checking:** an explicit connection test is in progress.
- **Connected:** a recent independent request to the displayed model succeeded.
- **Failed:** that model's live request failed, timed out, returned no content,
  or did not provide an independent provider response.
- **Status unavailable:** the browser could not retrieve the protected status;
  a previous green result is not presented as current proof.

“Refresh and test connections” sends a small, non-personal request to each
configured provider. Direct Claude requests are billed by Anthropic, not Replit;
managed requests can consume Replit credits. Ordinary status polling
does not call providers. Tests are coalesced and results reused for 60 seconds;
expired proof and changed credentials require a new check.

Each provider is isolated during testing. OpenAI fallback success must not make
Anthropic appear connected. Raw errors, credentials and response text are not
included in diagnostic output. No quotes, accounts or application records are
created by the check. Both diagnostic endpoints remain admin-protected.

For backward compatibility, `connected` in the status response still means
credential readiness; `liveConnected` and individual provider states describe
the live test. This preserves upload preflight behavior without requiring an
admin diagnostic before ordinary AI calls can work.

These checks verify chat/model access, not image recognition, speech transcription,
or every AI workflow. They do not provision Replit connections.

## Sonnet 5.5 upgrade — 2026-10-08

The authenticated Anthropic model listing included `claude-sonnet-5-5`.
The shared primary model, saved Clara model, existing Claude catalog entry,
admin selectors and future seed/schema defaults were updated to Sonnet 5.5.
Legacy Sonnet 4.6 configurations resolve to the new primary model.

A live compatibility probe rejected the legacy custom temperature parameter
with HTTP 400. The adapter now omits it for Sonnet 5.5, leaving saved settings
intact. A subsequent live structured-JSON request succeeded on the exact new
model before the saved configuration was changed. A transaction changed only
the agent model/timestamp and Claude catalog metadata; all other agent fields
were compared and preserved.

After restart, Clara returned HTTP 200 with the expected two synthetic chairs
and cost/truck estimate. A live generated-image check returned the correct red
color on `claude-sonnet-5-5`, without fallback. All 52 focused regressions and
the application build passed. No customer inventory or quote was saved by these
requests. The signed-in admin selectors were not visually verified.

Migration safeguards and Anthropic billing remain unchanged. OpenAI fallback
and audio transcription remain unconfigured; nothing was published.

## Platform activation verification — 2026-10-08

After the direct-Claude support merge and credential update, preview was restarted
and the existing shared-provider wiring was verified. The saved agent remains
active on `claude-sonnet-4-6`; no model, prompt, customer record or migration
safeguard was rewritten.

- Public Clara configuration now reports `availability: ready`.
- An actual `/api/clara/chat` request with synthetic Spanish input returned HTTP
  200, two dining chairs, a Spanish response, and the calculated truck/cost
  estimate. The endpoint returned proposed items; no quote or inventory record
  was saved by the test.
- A live shared-adapter request with a generated red PNG correctly returned
  `color: red` and translated “two chairs” to “dos sillas”. It identified
  `claude-sonnet-4-6` and did not use fallback.
- 51 provider, response-contract, diagnostic, availability and media regressions
  passed. The homepage rendered after restart without browser errors.

All identified production LLM call sites already use `createAiClient` and the
central model configuration: Clara chat, prompt translation, category weight
generation, preset inventories, image/document/video inventory analysis, email
template translation and blog comment analysis. These now select the configured
Claude provider without separate keys or per-feature rewiring.

The live tests establish Clara chat and shared vision/translation functionality.
They do not certify every upload format, every admin workflow, or the signed-in
UI; admin authentication remains intact.

Usage is billed directly by Anthropic. OpenAI remains unconfigured, so GPT-5
fallback and `gpt-4o-transcribe` audio transcription are **not** activated. CSV
and Excel parsing remain deterministic rather than dependent on a Claude key.
`MIGRATION_MODE=true` and the deployment safety gate remain unchanged. Nothing
was published or sent through outbound messaging services.

## Personal Claude setup

Enter `ANTHROPIC_API_KEY` only through the workspace Secrets flow, never chat,
source files, browser forms, or logs. Restart preview after changing the secret.
Create a workspace-scoped key in Anthropic Console. Organization-scoped keys
require an additional workspace header and are not supported by this adapter.
A complete managed Anthropic key/base-URL pair always takes precedence. Otherwise
the personal key goes only to `https://api.anthropic.com/v1/messages`, including
when a managed pair is incomplete. A managed request failure never retries with
the personal key. The existing GPT-5 fallback behavior is unchanged.

The provider row identifies `anthropic_direct` (Anthropic billing) or
`replit_managed` (Replit billing); no key or endpoint is exposed. Credential
presence is not verified connectivity. Key rotation/removal invalidates cached
proof. Click the explicit test button after reading its metered-cost notice.
For feature verification, use a small synthetic text/JSON request, not customer
data. Mocked tests are not proof of live provider access.

Direct Claude requires no OpenAI configuration. GPT-5 fallback and separate
OpenAI capabilities remain unconfigured without their managed credentials;
personal OpenAI keys and audio transcription are not enabled by this change.

When managed access becomes available, verify its source label and live check,
then remove the temporary `ANTHROPIC_API_KEY` from Secrets and restart preview.
Revoke the temporary key in Anthropic if no longer needed. No migration isolation
settings or outbound services should be changed, and this does not publish the app.

### Personal-key verification — 2026-10-08

- 38 provider, response-contract, connection-status and Clara availability
  regressions passed using controlled transports. Build passed.
- The full type check still reports 82 pre-existing errors, with none reported
  in the changed provider, diagnostic service, shared status or panel files.
- Secrets confirmed the personal key's presence without exposing its value.
  Readiness identifies direct Anthropic access and unconfigured OpenAI.
- After replacing earlier rejected credentials with a workspace-scoped key,
  the actual independent connection check succeeded for direct Claude.
  A synthetic inventory JSON request also succeeded with `claude-sonnet-4-6`,
  validated the requested item shape, and used no fallback (49 input tokens,
  20 output tokens). Requests followed the Anthropic metered-cost notice.
  OpenAI remained unconfigured. Earlier HTTP 400/401 attempts were not success.
- Preview was restarted; migration mode remains enabled. No customer records,
  saved prompts, provider selections, outbound-service settings or deployments
  were changed. The signed-in admin panel was not visually verified.
- These live results verify the diagnostic service and shared adapter, not every
  feature or the authenticated browser journey. Admin GET status and POST check
  both returned 401 without authentication; no authorization bypass was added.

Verification on 2026-10-08:

- 27 provider, response-contract and connection-status tests passed.
- Browser checks used the actual panel with controlled HTTP responses: missing
  credentials, unverified credentials, checking, success, partial failure,
  request failure, proof expiry, and mobile width.
- Build passed. The full type check still reports 82 existing imported errors;
  no diagnostics were reported for the changed settings panel or new files.
- Real unauthenticated requests to GET status and POST check returned 401.
- The actual runtime still reported both providers unconfigured; no live model
  requests could be made.
- The signed-in settings screen was not verified as a complete authenticated
  journey. The screenshot browser reached the sign-in page; auth was left intact.

## Native reconnection investigation — 2026-10-08

**Outcome: blocked at app-level native provisioning; neither provider restored.**

The current official guide describes an Agent-triggered approval prompt for
Replit-managed AI Integrations:
https://docs.replit.com/features/integrations/replit-ai-integrations
The available session controls and relevant integration skills expose no native
OpenAI/Anthropic activation operation. A focused integration discovery also
returned no entries; that result alone is **not** evidence that native AI is
unsupported. No native approval prompt was opened. The already-confirmed
organization/provider permission switches were not requested again.

### Evidence and limits

| Check | Result |
| --- | --- |
| Managed OpenAI key and base URL | Both absent in the shell and running preview server process environment; values were not displayed |
| Managed Anthropic key and base URL | Both absent in the shell and running preview server process environment; values were not displayed |
| Public preview `/api/clara/config` | `availability: "not_configured"` |
| Migration isolation in preview process | `MIGRATION_MODE=true` |
| Unauthenticated admin GET status / POST check | Both HTTP 401; authorization was not bypassed |
| Provider, response-contract, diagnostic and Clara availability regressions | 32 tests passed with controlled transports, not live provider proof |
| Independent live admin provider checks | Blocked by missing provisioning; no metered requests made |
| Existing assistant, inventory, explicit GPT-5, translation and image interpretation | Live success unverified; no saved prompts, activation, model selections, conversations or customer records changed |
| Audio transcription | Separate OpenAI `audio.transcriptions.create` path using `gpt-4o-transcribe`; missing managed configuration blocks live testing. Current model/proxy support is unverified, regardless of the source comment claiming support |
| Video/document AI interpretation | Live success unverified |
| Published runtime | Not inspected, provisioned or published; preview evidence makes no claim about production |

No application compatibility failure was demonstrated, so no adapter, settings
UI or model changes were made. No personal keys were requested, credentials
fabricated, or email/WhatsApp/CRM/payment delivery enabled. No restart was
necessary because no runtime configuration or application code changed.

### Resume condition

Retry native provisioning in an Agent session that exposes the documented
Replit AI Integrations activation/approval control. This is a session-control
blocker, not a diagnosed account, plan, organization-policy or provider outage.
Do not substitute an ordinary connector or manually invent managed credentials.
After native approval, verify configuration presence in the running process,
restart preview if needed, and run the existing explicit admin checks with notice
that they may consume Replit credits. Require separate successful provider rows.
Then exercise synthetic inventory/conversation, explicit GPT-5, translation and
image requests, plus a separate synthetic speech transcription request. Preserve
saved settings and migration isolation throughout.
