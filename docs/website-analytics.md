# Website analytics

**Partner attribution update:** See [Partner campaign attribution](partner-campaign-attribution.md)
for the shared tab/30-minute session boundary, complete UTM dimensions, optional
quote evidence and the separate Mexico City campaign-cohort report. That document
supersedes the earlier independent-session and missing-content capture descriptions
below; the existing website report retains its UTC boundaries and aggregate contract.

Marketing → **Analítica del sitio / Website analytics** lives at
`/admin/dashboard/website-analytics`. It requires `module:marketing`. The read
endpoint `/api/admin/website-analytics` is intentionally outside the general
Analytics prefix; it does not grant general Analytics, quote funnel, revenue or
other reports. Existing `/api/admin/analytics/marketing` remains Analytics-only.

## Campaign links

**Marketing → Campaign links / Enlaces de campaña** creates links for the
published site (`https://u-storage-go.com.mx`), even from preview. Website
analytics links to the generator from its **Campaigns** section. Use the same
campaign name across channels; choose a source and medium for each (for example,
`newsletter` / `email` and `instagram` / `social`). A placement label becomes
public `utm_content`. The site report groups views by source, medium and
campaign—not by placement or saved link. Private usage notes are stored
separately and are not sent to analytics or included in links.

The current `module:marketing` grants library read, create and note-edit access.
Public tags and the original URL are immutable through the library; to change
them, create a new link. Generating or copying alone does not save anything.

### Campaign library rollout and no-query smoke check

`migrations/0087_marketing_campaign_links.sql` is additive, with no backfill.
It is included in the reviewed development schema process and in the
marker-verified local rehearsal; application startup does not install it.
Prepare the intended development schema through the reviewed rollout process,
then review a Publish schema diff for the new table and index only for this
feature. Production schema changes and publishing require separate approval.
If the table is absent or a request fails, the library reports unavailability
instead of appearing empty; generating and copying remain available.

After the approved rollout, with approved synthetic values only:

1. As Marketing staff, open **Website analytics → Campaigns → Open campaign links**.
   Choose **Home** and **Email newsletter**. Enter an approved unique campaign
   label and `main-button` as the optional placement. Generate and copy; confirm
   the URL has the published domain and only the expected UTM values.
2. Enter an approved synthetic note, save, and reload. As a second Marketing
   user, find the link by note, edit the note, and copy the link again. The URL
   must be identical and must not contain the note.
3. Open the link in a fresh browser session that allows collection. In Website
   analytics select **Published**, include today's UTC date, and refresh. Look
   for the expected source, medium and campaign in the Campaigns table. Neither
   the note nor placement should appear as a reporting dimension.
4. With a staff role without Marketing, confirm the sidebar entry is hidden and
   the direct campaign page is denied. No owner-run SQL is needed.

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

## On/off switch

Page-view collection is **on by default**. The only thing that stops it is the
explicit off switch `WEBSITE_TELEMETRY_DISABLED=true` (also accepted: `1`,
`yes`, `on`). Remove the setting, or set it to anything else, to turn collection
back on. A restart/republish applies the change.

The owner replaced the earlier fingerprint approval (`WEBSITE_TELEMETRY_APPROVAL`,
a hash of the database address) with this switch, for website page views only.
That old setting is now ignored: leaving it in place has no effect and does no
harm, and collection keeps working if the hosting database address changes.
Read-only protection for quotes and all other application data is unchanged.

## Owner check — no queries, no fingerprint steps

1. Republish.
2. Visit https://u-storage-go.com.mx (with privacy blocking/DNT/GPC off) and
   open a page or two, for example About and `/QR`.
3. Sign in as a Marketing-authorized administrator and open Marketing →
   Analítica del sitio. Select **Publicado** and press **Actualizar**.
4. The collection status changes to **Registrando visitas / Recording visits**
   and your visits appear in the totals and pages.

If the status shows **Apagado / Switched off**, `WEBSITE_TELEMETRY_DISABLED` is
set to true. If it shows **No se pueden guardar visitas / Visits cannot be
saved**, the status line and diagnostics say why in plain words (missing table,
read-only database, no permission, connection problem or unclassified failure).
**Encendido · esperando la primera visita / On · waiting for the first visit**
means that server has not saved a visit since it started.

Workspace-preview visits belong only to **Vista previa**; historical traffic
with unknown environment is shown only in **Heredado**. Sessions are not people.

### Collection diagnostics

The report's expandable **Diagnóstico de recopilación / Collection diagnostics**
section shows, in plain Spanish/English:

- whether visit recording is on or switched off;
- the serving process's Published/Preview environment (independent of the
  selected report filter);
- whether storage checks passed, or why they failed;
- the last saved visit time;
- the last failure and when it happened.

No connection URLs, credentials, database names/hosts, identities or SQL errors
are returned. The same information is available at
`GET /api/admin/website-analytics/collection`, under the existing authenticated
admin and `module:marketing` guards, with `private, no-store` caching. This
separate read remains available if missing storage prevents the report loading.
It accepts no target or environment override.

The storage check uses the startup-selected database in an explicitly READ ONLY
transaction. It selects zero rows to check required columns (including the
first-touch ordering ID), checks SELECT/INSERT grants, and checks recovery
status. It never inserts, uses READ WRITE, DDL, permission or setting changes.
Passing checks do not prove a write; a saved visit does. Missing/incompatible
schema or permissions are reported, never fixed by automatic schema creation or
a global write release.

### Own domains

`u-storage-go.com.mx`, `www.u-storage-go.com.mx` and `u-storage-go-V2.replit.app`
(plus the serving host) are recognized as the site itself, so moving between
them is never counted as an outside referral. The legacy `rukumove.com` entries
were removed from this list; historical rows that cite it are shown as they are.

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
- Unrecorded visits cannot be reconstructed. The owner check above is the
  live confirmation after republishing.

### Persistence and diagnostics contract

The page-view writer is the only exception to the read-only database, and only
while the switch is on. The dedicated pool uses the startup-selected connection string, at most two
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
warnings contain only fixed reason classifications (`storage-unavailable`,
`read-only`, `permission-denied`, `connection-unavailable`, `write-failed`),
limited to a repeated reason once per minute per process. Switching collection
off is not a failure: it is not logged and does not replace the last failure. Report storage failures stay errors, not zero
reports. The status banner explicitly distinguishes recording, on but waiting for the
first visit, switched off, unable to save, and another selected environment.
The last failure remains visible after recovery.

In autoscaling deployments the displayed status covers only the responding
process, not every instance; a restart loses that process's counters, but not
persisted page views. The report totals remain database-backed and environment
filtered. Current readiness is not historical completeness.

### Regression evidence

The registered `website-analytics` check includes
`server/websiteTelemetry.integration.test.ts`. Its child fixture validates its
isolated target before entering the real restored-mode (read-only) pool branch.
It proves: collection saves with no approval setting; the off switch stops
saving and reports "disabled"; a leftover `WEBSITE_TELEMETRY_APPROVAL` value
changes nothing; and the main application connection still rejects other
writes before and after collection. It also covers commit-based report totals,
concurrent first-touch preservation, both aliases, server opt-outs, invalid
paths, environment isolation, missing storage, and write-time read-only and
permission failures. Real Chromium submissions then verify committed rows,
session acquisition across navigation/reload, and nonblocking switched-off
collection against that same isolated database. Dashboard browser fixtures
separately cover the bilingual/mobile status and diagnostics, refresh,
waiting/switched-off/unable-to-save states, authorization-shaped errors, client
opt-outs and SPA tracking. These fixtures are not production visits.
