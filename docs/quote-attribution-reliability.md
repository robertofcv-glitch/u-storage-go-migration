# Reliable quote attribution

## Current contract

- New public quotes retain a first arrival and latest qualifying referral. Each
  touch contains all supplied, accepted UTMs, safe landing path, referring host
  and arrival epoch timestamp. Latest falls back to first for reporting when no
  qualifying referral exists; direct/unknown is not invented as a campaign.
- Tags preserve sanitized case and spelling, including `t1-a-ola1`. Inferred
  `classification` and `channel` are independent of the five explicit UTM fields.
  Matching existing campaign-library signatures remains case-insensitive.
- Route capture covers public content, reservation, quote access, presentation,
  onboarding and fixed public sign-in/account entry pages. Dashboard routes and
  opaque payment/invitation/authentication capability paths are deliberately
  excluded; queries, fragments and capabilities are never saved as landing paths.
  General website page-view measurement still excludes authentication/account
  screens; the expanded arrival allowlist does not broaden that measurement.
- A new qualifying arrival can update the latest referral of a new tracked draft.
  First stays immutable; direct and ordinary internal navigation do not replace a
  qualifying referral. Final submission refreshes both touch and session evidence
  and freezes them transactionally.
- Existing records without detailed acquisition stay unrecorded, including old
  drafts resumed after the rollout. Flat historical attribution is retained, not
  reinterpreted as a verified touch or rewritten. No historical backfill is run.
- Staff-assisted/manual capture remains separate. The operator's browser UTMs do
  not enter assisted wizard saves. DNT/GPC and bounded tag sanitization remain.
- Optional measurement never authorizes extra business actions or changes prices,
  customer identity, ownership, staff credit, year-end contest rules or messaging.

## Storage and release

Managed schema source already declares the nullable JSONB fields. Development
preparation uses `migrations/0102_quote_attribution_storage.sql`; it only adds
`quotes.acquisition`, `quotes.campaign_evidence` and
`marketing_page_views.campaign_evidence`, without defaults or data updates.
Development received these columns and the existing reviewed acquisition guard.
The loopback preview launcher will apply the same preparation only after its
existing target and dataset-marker checks succeed.

**Production has not been changed or published as part of this work.**
Production access through the database tool is read-only. At the owner's
publication, review the managed development-to-production schema diff for these
additions; do not choose any data-overwrite option or unrelated destructive diff.

Publish does not carry PostgreSQL functions/triggers. The existing
`migrations/reviewed/quote_acquisition_guard.sql` therefore still needs a
separately controlled installation on the approved production target by an
operator with write authority, after columns exist. It is transactional,
repeat-safe and refuses drift. There is no production startup/request/build
migration or installer added by this change. Without that guard, detailed
capture remains unavailable, not silently acknowledged as stored.

The Commercial overview attribution panel exposes capture readiness, in addition
to historical coverage. Do not claim complete production tracking until the
columns AND exact enabled guard have been verified and an approved labeled
arrival-to-submission check has succeeded.

The existing campaign library/report additionally relies on its existing
managed tables and `0095_campaign_attribution.sql` declarations; do not assume a
development campaign registration is a production registration.

## Reversibility

- An unused installation can be removed with the reviewed
  `migrations/reviewed/quote_attribution_rollback.sql`.
- Rollback refuses changed guards or any non-null attribution/session evidence.
  No `CASCADE` or customer-record deletion is used.
- Once new evidence exists, roll back application code while retaining nullable
  columns and their guard. This reverses the feature without destroying history.
  Removing populated evidence would require a separate destructive-data decision.

## Staff experience

- Commercial overview has an independent **Marketing attribution** view with an
  inclusive Mexico City date range and first/latest model selector.
- Counts use verified submission dates, not record creation or click timestamps.
  Undated submitted records are disclosed separately. Drafts are excluded.
- Each combination shows source, medium, campaign, content, inference, evidence
  type, capture type, submitted quotes and current closed-success quotes.
  Closed-success means Cerrada–Programada plus Cerrada–Realizada, once per quote;
  it is not a verified-payment or employee-credit metric.
- Historical flat-only evidence is not treated as proven explicit campaign tags.
- Quotes list offers exact-value campaign/content filters and columns. Export
  requests retain those two filters.
- Analysis CSV v3 includes spreadsheet-friendly first/latest touch UTMs, path,
  referrer host, arrival UTC timestamp, classification and channel, alongside the
  existing JSON evidence and historical flat columns.

## Validation

`npm run test:quote-attribution-reliability` runs only related attribution,
submission, reporting, export and controlled browser suites on disposable data.
It covers home and non-home arrivals, A-to-B resumed drafts, direct returns,
untagged U-Storage referrals, assisted exclusion, intact campaign content,
immutability, no historical backfill, privacy controls and migration reversal.
`npm run test:marketing-attribution-report` covers the report database service
and isolated panel interactions. Also run `npm run check`.

Controlled browser/database checks are not claims of production traffic or
upstream redirect forwarding. No customer communications are sent by these tests.
The preview starts after its local PostgreSQL runtime was restored; an anonymous
preview screenshot loaded the public site. The full signed-in administration
page was not visually verified. The report panel passed controlled browser
interaction tests instead.
