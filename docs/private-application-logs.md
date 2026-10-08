# Private application logs

The web entry point installs a deny-by-default console boundary before loading
auth, database, email, or provider modules. Legacy console calls record JSON with
timestamp, level, local code location, a generated request ID (when applicable),
and allowlisted error category/code/status. Arbitrary strings, error messages,
stacks, causes, objects, and serialized payloads are discarded, not regex-redacted.
This also applies to dependency console output. Fatal errors still exit with
status 1, but do not print Node's raw error fallback.

New operational events use `logEvent` in `server/privateLogging.ts`. Its schema
allows method, authored route template, status, elapsed milliseconds, generated
correlation ID, server port, and safe error metadata. Do not add email addresses,
names, addresses, user/session IDs, query strings, caller-supplied request IDs,
headers, SQL, provider bodies, prompts, MIME content, subjects, or reset URLs.
New fields/events must be explicitly added to the schema with captured-log tests.

HTTP completion logs are attached before body parsing, rate limits, and auth.
They do not intercept `res.json` or retain request/response payloads. Unmatched
paths use `/[unmatched]`; resolved paths use Express's authored parameterized
template, including the fixed `/api` mount where applicable. The response's
`X-Request-ID` is minted by the server and matches the request/error logs.

Useful searches:

- `event=http.request`: method, route, status, duration, requestId.
- `event=auth.reset_delivery_failed`: reset requested but delivery unavailable;
  the public anti-enumeration response is unchanged.
- `event=email.failed` or `email.attachment_failed`: safe provider status/code.
- `event=provider.places_failed` or `provider.place_details_failed`: provider status.
- `event=application.diagnostic`: level, local source location and safe error
  metadata. Locate the authored diagnostic at that source; its old free-text
  message is intentionally not emitted. Bundled production locations refer to
  the bundled file.

Stored application audit records are separate from console logs and remain
unchanged. Existing log history has not been deleted or edited.

Run the synthetic logging regressions without credentials or a database:

```sh
env -i PATH="$PATH" HOME="$HOME" MIGRATION_MODE=true NODE_ENV=test \
  node --import tsx --test server/privateLogging.test.ts
```

Tests execute actual narrow handler functions with in-memory storage/providers,
test a local Express server, and verify migration mode blocks email delivery.
They do not send real messages, reset real users, or write the restored database.
