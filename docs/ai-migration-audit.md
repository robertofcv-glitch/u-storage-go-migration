# Native AI migration audit

Reviewed: 2026-10-08.

## OpenAI recovery update — 2026-10-11

Native setup succeeded through
`setupReplitAIIntegrations({ providerSlug: 'openai' })`, which set the managed
OpenAI key and base URL. After restarting preview, `/api/features` reports audio
available with `configured_unverified`; migration isolation remains enabled.

An independent, non-personal live request through the existing application
adapter succeeded with the unchanged `gpt-5` model and its existing request
parameters. OpenAI returned `gpt-5-2025-08-07` and the requested “OK” response,
without Anthropic credentials or fallback. The test consumed 23 tokens.

This resolves the development OpenAI setup blocker described below. The earlier
claim that no usable native setup operation was available was incorrect.
Production configuration, speech transcription, signed-in diagnostic UI, and
complete quoting-agent journeys were not verified by this connection test.
Claude settings, customer records, outbound-service guards, and migration mode
were not changed.

## Historical conclusion

The destination app's managed AI configuration is incomplete. The available
evidence does **not** establish that application code was damaged or that the
whole platform needs rebuilding. It also does not establish why the native
approval action is missing from the current Agent session.

Repair target: provision/reconcile the destination project's native Anthropic
and OpenAI connections, then verify actual model requests. Do not copy old
credentials, invent proxy URLs, disable migration safeguards, or treat metadata
declarations as successful authorization.

## Evidence

| Check | Finding | Meaning |
| --- | --- | --- |
| Provider adapter history | `server/aiProvider.ts` is identical to the earliest available imported Git snapshot. | No post-import adapter deletion or rewrite explains missing credentials. This is not proof the original live app worked. |
| SDK changes | No OpenAI dependency/version change appeared in the reviewed package/lockfile diff. | No demonstrated SDK-upgrade regression in this migration. |
| Imported integration declaration | `.replit` retained `javascript_openai_ai_integrations:1.0.0` from the initial import through the current version. Its integration array does not declare Anthropic. | A legacy OpenAI declaration survived, but it does not establish that the destination has a provisioned connection. Absence of an Anthropic declaration is not authoritative evidence about native platform records. |
| Read-only declaration lookup | The available integration lookup rejects that legacy handle as an unknown kind; it accepts connector/connection/catalog/MCP IDs. | This lookup cannot inspect that native legacy record. It does not prove that record is corrupt or explain the missing approval action. |
| Managed configuration | Presence-only checks report both API-key/base-URL pairs absent. A fresh Node process also reports both providers unconfigured. | The required application configuration is missing, not merely hidden by the settings UI. |
| Running server | Public Clara config reports `active: true`, `availability: not_configured`. A synthetic chat request returns HTTP 503, `AI_NOT_CONFIGURED`. | The running app reproduces the problem; chat is enabled in app configuration but cannot contact a provider. |
| Migration safeguards | `MIGRATION_MODE=true`; guards cover startup seeding/workers, Stripe, email and WhatsApp. No migration guard surrounds the AI adapter. | Disabling migration mode would not fix missing AI configuration and would introduce unrelated delivery/payment risks. |
| Startup/post-merge scripts | Reviewed scripts do not unset or overwrite the managed AI variables. | No discovered startup script is stripping credentials. |
| Archived private configuration | A metadata-only review of `production-config.json` found none of the four expected managed field names or the two ordinary provider-key field names, including `key`/`name` record forms. | No evidence in those expected fields that a managed credential bundle was available to restore. This does not prove the source project's platform-managed credentials were absent. |
| Controlled tests | 32 provider, response-contract, connection-status and availability tests passed. | Request construction, fallback, independent health checks and failure handling work under controlled transports; not evidence of live provider access. |
| Build | `npm run build` passed, with existing bundle/import-meta warnings. | No demonstrated build break in the AI integration path. |
| Database driver connectivity | Both the app's `pg` driver and the post-merge runner's Neon driver successfully executed read-only `SELECT 1` against the current development database. | The different driver choices did not reproduce a connection failure. No migration SQL was executed. |

## Project UI confirmation — 2026-10-11

The user confirmed that this project belongs to a paid workspace and supplied
screenshots establishing:

- Workspace-wide Replit-managed AI access and the OpenAI provider are enabled.
- The project's “Integrations used in this app” page lists only Gmail.
- An OpenAI search with **All integrations** selected, **All categories**, and
  **All types** returns “No integrations match your search.”

An earlier empty search was under **Your integrations**; it was not treated as
evidence about the full catalog.

These checks expose no usable OpenAI setup entry in the inspected UI. They do
not establish that native AI is unsupported or determine whether the project's
native binding is absent, stale, or incompletely provisioned. The documented
Agent-native approval operation remains unavailable in this session. Repeating
the same permission or connector-catalog checks is not a repair.

With the available setup paths exhausted, native platform inspection is needed
to inspect and, if necessary, reconcile the destination OpenAI binding.
The documented support route is the editor's “?” help button or
https://replit.com/t/replit?supportform=true.
No application code, credentials, provider/model selections, or migration
safeguards were changed during these UI checks. OpenAI activation remains
incomplete.

## Additional issues to verify

### Model compatibility after activation

The app pins its OpenAI fallback to `gpt-5`. The current official AI Integrations
page lists newer GPT models, including `gpt-5.4`, but does not list the exact
`gpt-5` ID. Documentation absence is a compatibility warning, not a confirmed
live rejection. Verify model availability and request parameters once the
managed connection exists. Do not silently change restored model choices.

Source: https://docs.replit.com/features/integrations/replit-ai-integrations

### Post-merge database runner: connection mismatch ruled out

`server/db.ts` uses the standard `pg` driver. `scripts/run-migrations.ts` still
uses `@neondatabase/serverless` with WebSockets; the post-merge script invokes
that runner. This initially raised a compatibility concern, so both drivers were
tested using a read-only `SELECT 1` and bounded connection/query timeouts.
**Both passed.** There is no demonstrated database-driver connectivity break to
repair here. The migration runner itself was not executed because it applies
database changes; this check does not certify every migration's DDL.

## Recommended repair sequence

1. Reconcile the destination app's **native** Anthropic/OpenAI bindings with its
   legacy imported integration declaration. Native platform inspection is needed
   to determine whether the record is absent, stale, or incorrectly attached.
   The connector-directory API available here cannot answer that.
2. Complete native authorization/provisioning, with organization settings left
   enabled. Do not delete integration declarations experimentally or reset
   database/Gmail connections to try to force a prompt.
3. Confirm managed configuration in the actual app process and test each provider
   independently with non-personal input, without fallback masking failure.
4. Validate the selected OpenAI model and its parameters; address any confirmed
   compatibility error separately.
5. Test Clara's inventory updates and media paths with known fixtures. Validate
   voice transcription separately from chat access.

## Limits and safeguards

- The earliest local Git snapshot is the comparison baseline. This audit did not
  access the source project's control-plane records or prove its pre-export
  connections were working.
- No native provider was contacted because the required configuration is absent.
- Credential values were not displayed, restored or reused. The archive review
  inspected expected field-name presence only; private files were not extracted.
- No database migrations, account changes, quote creation, publication, cutover,
  or outbound messaging were performed.
- Application code and `.replit` were not changed during this audit.
- This report does not certify the whole migration or the published environment.
