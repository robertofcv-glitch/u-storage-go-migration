# AI connection status

The AI tab at `/admin/dashboard/settings` distinguishes managed credential
presence from successful live requests for each displayed model.

- **Not configured:** this app lacks that provider's managed key or base URL.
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
configured provider. This can consume Replit credits. Ordinary status polling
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
