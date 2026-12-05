# Quote origin tagging

## Optional rollout and retained-schema compatibility

Basic quote viewing, assisted metrics, capture, resume and submission do **not**
require `quotes.acquisition`. The base ORM intentionally excludes this staged
column. Migration `0068_quote_acquisition.sql` remains its explicit schema and
immutable-evidence authority; this repair does not execute it on any managed
target or add build/startup/request DDL.

Reads extract this field through whole-row JSON and report
`acquisitionAvailable=false` when the column is absent. This means **unavailable
detailed evidence**, not recorded-null history. Existing bounded flat origin
fields remain visible separately. An installed column reports true even when
null; existing detailed evidence stays visible even if write guards are absent.
Read availability is never permission to write.

Protected metadata persistence requires the JSONB column and the enabled,
unconditional, row-level BEFORE UPDATE OF acquisition trigger connected to the
reviewed PL/pgSQL function body. Column-only, disabled/missing, wrong-event or
same-named no-op guards fail this capability check. Unexpected catalog/query
errors propagate; they are not interpreted as absent metadata. There is no
capability cache, so a retry can observe a separately approved completed rollout.

Before full readiness, a new public capture retains the bounded flat projection;
later autosaves/submission preserve that existing legacy attribution and do not
acknowledge detailed history as saved. Once fully installed, public drafts retain
their immutable first arrival, advance only a coherent newer latest referral,
and write final submitted metadata in the same transaction **before** setting
the quote nonpartial. Submission must explicitly read/write this optional
metadata, not spread it into a base ORM UPDATE that cannot persist it.
Existing drafts without a saved detailed first arrival remain unrecorded: a
later return is not retrospectively promoted into their original arrival.

Do not use broad schema push/reconciliation to remove an already-installed
optional column or assume an ORM diff installs its SQL guard. Any complete
rollout needs separate target-specific approval and preservation of existing
evidence. See `docs/quote-loading-release-handoff.md` for verification boundaries.

## What is recorded

This is bounded first-party, browser-supplied evidence, not an advertising-platform
integration. No pixels, click-ID storage, fingerprinting, cross-device matching,
conversion uploads or revenue allocation are added.

- **First arrival:** the first eligible public arrival in a fixed 30-day browser
  window, including an honestly labeled direct/unknown arrival.
- **Latest acquisition referral:** the latest tagged arrival, external referrer or
  QR entry in that window. Each touch is complete; missing campaign fields remain
  missing. Internal navigation, autosaves, sign-in and direct returns do not
  replace a referral. A new partial campaign never borrows tags from an old one.
- The window expires from first arrival, not from each autosave. Clearing browser
  data loses this evidence. Another device/browser cannot recover it. If storage
  is denied, capture and quote sessions can continue in memory but cannot promise
  persistence across reloads. DNT/GPC opt-out disables acquisition capture.
- On a quote, first arrival is immutable once attached. Only a strictly newer
  qualifying referral may advance latest while it is a draft; submission freezes
  both. Saved quote evidence is not deleted when its browser window expires.
  A repeat quote can reuse still-valid browser evidence, not the previous quote.

## Classification and precedence

QR route (`/QR`, case/slash insensitive), QR identifiers/placement tags or
`utm_medium=qr` classify as `source=qr`, `channel=qr`. Explicit UTM values are
retained alongside it. Otherwise explicit source tags take precedence over host
inference. Google click-marker presence (`gclid`, `gbraid`, `wbraid`) can indicate
paid Google; the raw identifier is discarded, never persisted or forwarded.
`fbclid` is **not** paid evidence.

Known sources: `google`, `bing`, `duckduckgo`, `instagram`, `facebook`, `linkedin`,
`tiktok`, `youtube`, `pinterest`, `x`, `other_social` (Reddit, Snapchat, Threads,
WhatsApp and Telegram). Other explicit sources use `tagged_other`;
other external hosts use `referral`; absent evidence uses `direct_unknown`.
Original explicit `utm_source` is still shown separately.

Channels: `organic_search`, `paid_search`, `organic_social`, `paid_social`,
`referral`, `qr`, `tagged`, `direct_unknown`.
Positive paid mediums are `cpc`, `ppc`, `paid`, `paid_search`, `paid_social`,
`display`, `cpm`. A Google/Instagram referrer alone is organic inference, **not**
verified ad performance. The staff panel distinguishes tags, host inference,
QR route/tags and direct/unknown. These labels describe evidence, not certainty.
Referrer stripping, browser policies and in-app browsers can make origin unknown.

## Consistent reporting

The primary source is **latest qualifying referral, otherwise first arrival**.
For newly tracked quotes the existing flat source/medium/campaign/content/term/
landing/referrer columns are replaced as one projection of that touch. Source
filters, funnel rows/exports and legacy source aggregations therefore agree.
Original sanitized UTM spelling and case remain in the snapshot and flat
explicit-tag columns. Inferred values are never written into UTM columns for
new captures; the touch's separate `classification` and `channel` describe app
inference. Missing fields become null, never leftover campaign values.
Historical quotes keep their existing flat source fallback (`unknown` when
absent); mixed legacy fields are never reconstructed as verified touch history.
The panel labels missing history “No registrado / Not recorded.”

Acquisition does not change capture mode, partner identity, ownership, assisted
creator, employee credit or submission-date cohort/financial semantics.
The funnel exposes only the source projection, not touch details or browsing
data. Detailed evidence stays in the existing authorized lead-origin panel.
Assisted authoring never copies the operator's personal browser acquisition.

## Naming and copyable links

For the approved published site, use **Marketing → Campaign links** to
generate a URL and store a private usage note. See the
[campaign links guide](website-analytics.md#campaign-links). The examples
below also document tags outside the generator's scope.

Replace `https://example.com` below with the **approved public origin**. These are
templates, not a claim about this project's published domain. Use lowercase
snake_case, stable campaign names (`product_city_period`), placement/content
names without names, phone numbers, emails, credentials or other personal data.
UTM values are limited to 120 characters (letters, numbers, spaces, `.`, `_`,
`-`); QR IDs/placements to 80. Unsupported/unsafe values are dropped.

**Google ads**

```text
https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=mudanza_cdmx_2026q4&utm_content=search_brand&utm_term=brand_group
```

`utm_term` is a supplied marketing label; it does not prove the person's actual
search terms. Google auto-tag click markers are discarded after classification.

**Organic Instagram bio**

```text
https://example.com/?utm_source=instagram&utm_medium=social&utm_campaign=profile_always_on&utm_content=bio
```

**Organic Instagram story**

```text
https://example.com/?utm_source=instagram&utm_medium=social&utm_campaign=mudanza_cdmx_2026q4&utm_content=story_october
```

**Paid Instagram campaign**

```text
https://example.com/?utm_source=instagram&utm_medium=paid_social&utm_campaign=mudanza_cdmx_2026q4&utm_content=story_video_a
```

**External referral**

```text
https://example.com/?utm_source=local_directory&utm_medium=referral&utm_campaign=directory_2026&utm_content=listing
```

An untagged external link can retain only its referring host if the browser
provides it; marketing-team tagging is needed for campaign/placement detail.

**Distinct QR placements**

```text
https://example.com/QR?utm_source=branch&utm_medium=qr&utm_campaign=branch_launch&qr_id=branch_001&qr_placement=front_door
https://example.com/QR?utm_source=branch&utm_medium=qr&utm_campaign=branch_launch&qr_id=branch_001&qr_placement=reception_counter
```

The already-printed generic `/QR` works unchanged and needs no tags to record a
QR-route entry. It cannot identify an individual physical placement or prove a
physical scan: people can share/type/open the same URL. Distinct placement
reporting requires distinct explicitly tagged destination URLs on future
materials; this work does not replace printed codes or open quoting from QR.
The holding page remains Próximamente / Coming soon with `800 966 0000` and
no quotation navigation.

## Trusted embedding

The widget accepts `ruku-embed:params` only from `window.parent`, at exactly its
own origin (demo) or `https://u-storage.com.mx` / `https://www.u-storage.com.mx`.
Sibling frames, lookalike domains and opaque/null origins are rejected. Adding
another host requires deliberate review, not trusting a supplied referrer.

Forward only UTM tags, optional `qr_id` / `qr_placement`, `landingPage` (an
allowlisted public **path only**), `referringHost` (host only), and optionally
`googleClick: true` for Google click-marker presence. Never forward all query
parameters, raw click identifiers, reservation codes or authentication tokens.
An untagged iframe waits for the trusted handshake before taking its first
snapshot. Without a handshake, starting a quote falls back to the iframe's
available browser evidence; it cannot invent the host visitor's prior referrer.
Partner identity remains independent and preserves existing U-Storage behavior.

## Data boundary and rollout

Only allowlisted public paths and referring hosts are stored. Queries,
fragments, URL credentials, raw ad click identifiers and arbitrary payload
properties are stripped. Authentication, invitations, payments, private
dashboards, account management and unknown paths are excluded.
Attribution is optional: malformed/missing evidence cannot reject quote intake.
No attribution payloads are logged.

`migrations/0068_quote_acquisition.sql` adds nullable JSON evidence and guards
first-touch/submitted immutability. It has **no backfill**. Review and apply it
only to a separately approved target; this task does not apply production DDL,
publish, activate quoting, send messages or change launch guards. ORM export
alone does not install the trigger. Isolated integration tests explicitly apply
the migration and exercise the guards.
