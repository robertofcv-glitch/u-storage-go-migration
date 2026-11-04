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
