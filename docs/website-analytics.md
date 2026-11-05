# Website analytics

Marketing → **Analítica del sitio / Website analytics** lives at
`/admin/dashboard/website-analytics`. It requires `module:marketing`. The read
endpoint `/api/admin/website-analytics` is intentionally outside the general
Analytics prefix; it does not grant general Analytics, quote funnel, revenue or
other reports. Existing `/api/admin/analytics/marketing` remains Analytics-only.

## Measurement contract

- Date controls are inclusive calendar dates in **UTC**; the database interval
  is start midnight inclusive through the midnight after the end date exclusive.
  Default: 30 days including today. Presets: 7, 30, 90. Custom: at most 366 days,
  no future dates.
- Views are accepted public SPA page views. Rerenders and locale changes are not
  additional views. Very short navigations may not survive the collection delay.
- Recorded sessions are distinct random browser-tab identifiers, not people,
  accounts or unique visitors. They survive reloads if session storage works;
  with blocked storage they survive only in the current document's memory.
  The server stores a one-way environment-scoped hash, never the browser ID.
- Views/session divides views with session evidence by distinct recorded
  sessions. Views missing sessions are separately reported and excluded from
  this ratio. The ratio is unavailable when there are no recorded sessions.
- Daily sessions count distinct sessions within each UTC day. Their sum can
  exceed period sessions when a session spans midnight.
- Page/source/campaign groups each account for all accepted report views.
  Referrer groups include only recorded safe external domains.
- Acquisition is fixed by the session's first accepted view. Both collector
  aliases use the same validation, server classification and shared rate limit.
  The collector serializes first-view inserts for a session to avoid races.
  Ordinary internal links neither replace acquisition nor become self-referrals.
  Quote attribution and frozen quote evidence remain independent and unchanged.
- Tags/referrers are unverified browser evidence, not proof of advertising
  performance. Search paid/organic and social paid/organic use the existing safe
  acquisition classifier; email and recognized AI referring domains are explicit.
  QR entry is retained across that recorded session.

## Storage, coverage and privacy

This uses the existing optional `marketing_page_views` table. There is no schema
rollout or historical rewrite. New `source_type` values are versioned
`website:v1:<published|preview>:<channel>`. The server's trusted
`REPLIT_DEPLOYMENT === "1"` context alone marks published collection. Client
environment, source classification, account identity and geography are ignored.
Other retained rows belong only to **Legacy · unknown environment**, never
silently included in published results.

The first-record date is the earliest retained safe public-path record for the
selected environment, across all dates. It is not an installation timestamp or
a claim that measurement was complete from that date onward. Versioned published
collection begins after the release is published. Blocked, opted-out,
unrecorded and failed collections cannot be reconstructed.

Historic fields are sanitized at read time: only allowlisted public paths,
bounded campaign tags and safe external domains are reported. A historic source
classification without supporting retained tags/referrer is not treated as
evidence of a recognizable source. Missing evidence remains unknown.
No customer identity, session identifier, raw referrer URL, title, click ID,
user agent, precise location, conversion placeholder or commercial funnel
measurement is included in this report. New collection stores none of these
unnecessary fields.

Both browser and server honor DNT/GPC. Dashboard, auth, payment, invitation and
other capability routes are excluded. Raw query/fragment-bearing collector paths
are rejected; browser URLs containing sensitive capability parameters are not
tracked. Tags are bounded and reject URL, email, credential and long numeric
payloads. Referrers become domains before storage. Failed telemetry never blocks
navigation.

Missing optional tables/columns yield a specific unavailable-storage response.
Other request/database errors remain errors, not empty reports. At more than
200,000 rows per selected report the API rejects the range instead of sampling
or returning incomplete totals; use a smaller date range.

## Owner check after an approved publication — no queries needed

Do not repeat visits while collection is blocked. The repair is not live merely
because isolated tests pass, and this task does not approve publication, database
changes, or activation on any live target.

Before that check, an authorized engineer must obtain separate approval for the
selected database target and this telemetry-only operation. The non-secret
`WEBSITE_TELEMETRY_APPROVAL` must match the application's
`websiteTelemetryApprovalReference`: SHA-256 of
`website-pageviews:v1:` plus the startup connection URL serialized with username
and password removed. It is an approval reference, not a database credential.
Use the application's computed reference rather than manually copying or
printing connection URLs. Never put credentials in logs or approval requests.
The same code/target must be reviewed before setting that environment value;
do not copy approvals between targets. No value was set by this repair.

### Protected read-only target diagnostics

The report's expandable **Target diagnostics · read-only** section shows the
serving process's Published/Preview environment independently of the selected
report filter. It includes the application's computed non-secret approval
reference, whether the current approval matches, a process-local opaque target
reference, process start/check times, and safe storage/permission classifications.
No connection URLs, credentials, database names/hosts, identities or SQL errors
are returned. The reference is not itself authorization to activate collection.

The same information is available at
`GET /api/admin/website-analytics/collection`, under the existing authenticated
admin and `module:marketing` guards, with `private, no-store` caching. This
separate read remains available if missing storage prevents the report loading.
It accepts no target or environment override.

The inspection uses the **startup-selected telemetry target**, not the workspace
database, a separate replica service, or another feature's writer. It can run
without telemetry approval, but uses an explicitly READ ONLY transaction. It
selects zero rows to check required columns (including first-touch ordering ID),
checks SELECT/INSERT grants, and checks recovery status. It never attempts an
insert, READ WRITE, DDL, permission change, or setting change. Passing checks
does not prove full schema/default/trigger compatibility or successful writes;
only a committed fresh visit and matching report totals can establish recovery.
Storage problems retain their own diagnostic even while approval is missing.

Use the reference from the **Published serving process** to prepare a bounded
approval request. A preview reference is not evidence for the published target.
If diagnostics are absent on the live build, the target has not been confirmed
there. Preparing this diagnostic does not approve its publication, telemetry
activation, database changes, or fresh test visits.

The approval enables only the private page-view command; it cannot authorize
quote writes, sending, schema installation, or a migration cutover. A target
change invalidates it. Missing/incompatible schema or target permissions require
their own review, not automatic schema creation or a global write release.

1. Open the published site in a new tab with privacy blocking/DNT/GPC off.
   Visit `/?utm_source=owner-check&utm_medium=email&utm_campaign=website-check`.
2. In that same tab visit About, then `/QR`. Do not reuse an older tab's session.
3. Sign in separately as a Marketing-authorized administrator. Open Marketing →
   Analítica del sitio, select **Publicado**, today's UTC dates, and **Actualizar**.
4. Look for the `website-check` campaign and the public pages you visited.
   Internal navigation should retain `owner-check / email`. The `/QR` page must
   appear in pages, but is not a new acquisition for that already-started tab.
5. In a separate fresh tab, visit `/QR` directly. Refresh the report: that tab's
   acquisition should appear as QR. Sessions are not distinct people.
6. Workspace-preview visits belong only to **Vista previa**; historical traffic
   with unknown environment is shown only in **Heredado**.

This is a proposed post-publication check, not evidence of production collection.
Implementation verification uses synthetic isolated databases and browser
fixtures; it does not publish or inspect/mutate production data.

If the report shows **Collection unavailable**, stop repeating the visit check.
Have the engineer inspect its safe reason (target approval, storage, read-only,
permission, connection/deadline, or unclassified write failure). If it shows
**Unverified**, no commit has been confirmed by that server process. Only perform
the fresh-visit check once the target has been approved and inspected. A
**View committed by this server** status confirms a commit, not every visitor or
past traffic completeness. Check the matching campaign/page totals as evidence,
not an HTTP 200, an absence of browser errors, or a green readiness probe.

## Incident diagnosis and bounded repair

### Verified vs not yet verified

- Verified code failure: outside fresh-launch/test mode the general pool defaults
  to read-only transactions. The old collector used that pool, caught write
  failures, and returned HTTP 200 with `success:false`; the browser ignored it.
- Isolated reproduction uses the actual non-test pool construction branch with
  fresh-launch **off**, existing-platform **on**, and synthetic PostgreSQL data.
  The former write fails with PostgreSQL `25006`. The telemetry command commits
  while general telemetry INSERT and unrelated CREATE remain denied.
- Configured production environment inspection during diagnosis showed
  `CLERK_ACCOUNT_MODE=existing-platform`, shared `MIGRATION_MODE=true`, and no
  configured `FRESH_LAUNCH_MODE` override. These settings support the hypothesis;
  they do **not** prove the currently serving build's runtime transaction state,
  exact failure cause, schema, or completeness. No production SQL or write was run.
- No live recovery is claimed. Publication, target approval/configuration and
  fresh real-site verification remain separately approved steps. Unrecorded
  visits cannot be reconstructed.

### Persistence and diagnostics contract

The dedicated pool uses the startup-selected connection string, at most two
connections, a two-second connection wait and three-second statement deadline.
Its default remains read-only; only a private, validated page-view transaction
uses transaction-local READ WRITE, with a 1.5-second lock timeout. The command
revalidates inputs, hashes the session with its server-selected environment,
locks first-touch/session creation, and inserts only allowlisted telemetry
fields. It exposes no pool, ORM, arbitrary SQL callback, or ambient write scope.
It does not use account, pricing, commercial or quote writers.

Public aliases return 201 only after commit, 503 with the fixed
`COLLECTION_UNAVAILABLE` code for persistence failure, 400 for invalid paths,
and 200 with `excluded:true` for server privacy opt-outs. Browser-side privacy or
capability-route exclusions send no request. The browser checks status and JSON
success and keeps only a document-local categorical outcome. Its five-second
deadline never blocks navigation; it does not retry ambiguous failures and
therefore cannot silently duplicate a possibly committed view.

The Marketing-authorized report includes a read-only storage inspection and
current-process commit/failure metadata. It never includes database text,
visitor payloads or identities. Safe structured `website.collection_failed`
events contain only fixed reason classifications, limited to a repeated reason
once per minute per process. Report storage failures stay errors, not zero
reports. The status banner explicitly distinguishes current-process evidence,
unverified collection, unavailable collection, and another selected environment.
The last failure remains visible after recovery.

In autoscaling deployments the displayed status covers only the responding
process, not every instance; a restart loses that process's counters, but not
persisted page views. The report totals remain database-backed and environment
filtered. Current readiness is not historical completeness.

### Regression evidence

The registered `website-analytics` check includes
`server/websiteTelemetry.integration.test.ts`. Its child fixture validates its
isolated target before entering the real restored-mode pool branch. It proves
general write denial before and after approved collection, target mismatch
rejection, commit-based report totals, concurrent first-touch preservation,
both aliases, server opt-outs, invalid paths, environment isolation, missing
storage, and write-time read-only/permission failures. Real Chromium submissions
then verify committed rows, session acquisition across navigation/reload, and
nonblocking unavailable collection against that same isolated database.
Dashboard browser fixtures separately cover bilingual/mobile status, refresh,
empty/unverified and unavailable states, authorization-shaped errors, client
opt-outs and SPA tracking. These fixtures are not production visits.
