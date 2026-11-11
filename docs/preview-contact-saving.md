# Preview contact saving

## Scope

`npm run dev:launch` prepares the existing reviewed commercial-contact table
using `migrations/0078_customer_commercial_contacts.sql`. This is a narrowly
scoped preview prerequisite, not a schema synchronization runner.

Before any contact DDL, preparation verifies the client targets loopback,
the `launch_preview` role and the exact dataset-derived database name. Inside
the same transaction it checks server address/port, database, current role
and the matching `setup-imported` manifest marker. A mismatch fails closed.
The launcher also requires its existing private dataset/rehearsal proof.

Both first preparation and restart run the prerequisite, then verify all seven
required column names before serving staff requests. `CREATE TABLE IF NOT EXISTS`
does not replace an existing table or overwrite contacts. An incomplete existing
table stops preparation for technical review rather than attempting broad repair.
The restored source, managed development and production are not prepared by this
path. Outbound remains paused in preview and isolated tests.

## Staff behavior

`Guardar cambios` checks impact, without saving. The confirmation lists affected
and protected records. Cancelling retains edits and makes no save request.
Only explicit confirmation writes changes. Reload reads persisted details;
`Cliente` approval remains a separate action.

Missing table or required columns produce `CONTACT_SETUP_REQUIRED` (503) on
preview/save, with a support reference and no field-validation errors. The editor
explains that technical setup is needed, preserves edits and requires an explicit
retry after setup. There is no background save or automatic replay.

## Evidence collected on 2026-11-11

- Before repair, the running loopback preview's server port, dataset-derived
  database and manifest marker matched; its contact table was absent.
- After the supported launcher restart, the same verified preview had all seven
  required columns and served port 5000. An unauthenticated screenshot loaded
  the public landing page; the real signed-in screen was not visually verified.
  Startup also reported a separate platform-role-guard warning (`P0001`); this
  task did not modify role guards or broaden contact permissions.
- Read-only managed-development metadata showed all seven required column names.
- Production metadata access in this task environment was denied because an
  authenticated user was required. The earlier planning snapshot's production
  column observation was not independently reverified here.
- A separate read-only runtime investigation on the public autoscale deployment
  found one `CONTACT_SETUP_REQUIRED` log with status 503 on the normalized
  contact-preview path at **2026-11-11 02:37:32.718Z**, in the window
  **2026-11-10 21:37:55.776Z–2026-11-11 21:37:55.776Z**.
  The log did not independently expose the HTTP method. No same-error log matched
  the contact-save path in that window.
- Endpoint metrics showed five preview requests, four with 5xx responses. This
  aggregate does not identify the cause of every failed request. The endpoint
  list was limited to 100 entries; absence of the save path is not evidence of
  zero save traffic.

The same setup error therefore **has occurred in production**, but its current
cause/schema and functional save behavior remain unverified. Table existence
alone, a successful build, or an absence of later errors cannot prove saving.
No production schema changes, customer writes, action replays or publication
were performed. Any production repair or real-record test needs separate scope
and approval.

## Regression checks

The `preview-contact-saving` suite includes preview preparation and contact checks.
Focused checks:

```sh
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  server/previewCommercialContacts.test.ts \
  server/reviewContacts.integration.test.ts \
  client/src/components/quote/ReviewContactPropagation.browser.test.ts
npm run check
```

Preparation uses a disposable sibling database in the isolated test cluster,
including a verified marker, missing table, wrong target, wrong marker, repeated
preparation, reconnect, preserved contact values and incomplete columns.
The real server integration checks setup failures, permissions, collisions,
stale previews, rollback, persisted reload, independent Cliente approval,
authentication identity separation and frozen offers. The browser fixture uses
controlled API responses in Spanish/English for confirmation, cancellation,
technical setup errors, retained edits, deliberate retry, reload and independent
approval. It does not establish real Clerk-session or production save success.

Verification result: preparation regression, real-server integration and the
Spanish/English Chromium browser fixture passed. The server check reloads the
persisted correction through HTTP and separately approves Cliente through the
actual final-review endpoint. The preparation regression reconnects before
reapplying setup and confirms existing contact values are unchanged.
