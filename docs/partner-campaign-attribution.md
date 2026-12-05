# Partner campaign attribution

## Measurement contract

All generated and externally supplied accepted UTM links share the same
first-party capture boundary. Values are trimmed with the same bounded allowlist
in browsers and on the server; original spelling/case is preserved in evidence.
Only link-matching signatures are lowercased. All five UTM dimensions survive:
source, medium, campaign, content and term. Source remains the supplied campaign
source (for example `u-storage.com.mx`); channel is independent. No full referrer,
click ID, contact detail, URL query payload, private note or device fingerprint is
retained as attribution. Referrers retain only a bounded host.

The session is scoped to a browser tab and expires after 30 minutes without
activity. Navigation, quote capture, pointer and keyboard activity refresh its
activity time. The session's complete first arrival is immutable. Last arrival
advances on a genuine tagged/referral/QR arrival, not internal navigation, reload,
history restoration, or an ordinary authentication return. Missing storage means
document-local continuity only; reload continuity cannot be promised in that
case. DNT or GPC excludes capture. No identifier is stored in a cookie.

The prior 30-day commercial acquisition history remains separate; it does not
supply a missing session. No historical row is backfilled or reinterpreted as a
complete session. The new raw session UUID is hashed by the server using the
existing website environment namespace. Page views and quote evidence use that
same hash. Raw client session IDs never appear in the campaign report.

Public draft creation and submission snapshot optional session evidence with
their existing database transaction. A savepoint keeps optional measurement
failure from aborting a legitimate business outcome. Public retries reuse the
existing quote; finalization freezes attribution. Existing acquisition guards,
quote ownership, role permissions, payment and booking controls remain in force.
Assisted/manual-admin records are marked `assisted`, not assigned an operator's
browser campaign. Linked services/bookings inherit their submitted quote's
frozen evidence through the existing quote association; no second campaign
writer or payment-derived conversion counter is introduced.

If an open draft resumes in a new session, the current outcome session advances
while its original draft-session evidence is retained separately. An expired
draft session must not be falsely presented as the later submission session.

## Library and matching

An external registration requires a name, partner, placement and approved full
destination URL. The approved origin is `https://u-storage-go.com.mx`. Destinations
use the same public destination allowlist as generated links. The exact supplied
URL is stored unchanged; normalized tag columns are used only for comparison.
Query keys other than the five UTM dimensions, repeated keys, fragments,
credentials, contact-like tags and unknown destinations are rejected.

Matching uses the normalized public destination plus **all five** UTM dimensions.
Private name, partner, placement and notes never enter generated URLs or public
measurement. Registration is serialized by signature and backed by a unique
index for new signatures. Identical registrations are retry-safe; competing
placements with the same public signature return an explicit conflict. Use a
different public `utm_content` for a distinct placement. Legacy ambiguous
signatures are not guessed or automatically merged.

Four approved U-Storage URLs are retained in the library preparation data and
have explicit Marketing registration actions:

| Placement | Origin | Exact destination |
| --- | --- | --- |
| Reservation confirmation page | External | `https://u-storage-go.com.mx/?utm_source=u-storage.com.mx&utm_medium=referral&utm_campaign=reserva&utm_content=gracias` |
| Reservation confirmation email | External | `https://u-storage-go.com.mx/?utm_source=u-storage.com.mx&utm_medium=email&utm_campaign=reserva&utm_content=correo_confirmacion` |
| Parent Mudanzas page | Generated | `https://u-storage-go.com.mx/?utm_source=u-storage.com.mx&utm_medium=referral&utm_campaign=reserva&utm_content=mudanzas` |
| Parent Servicios menu | Generated | `https://u-storage-go.com.mx/?utm_source=u-storage.com.mx&utm_medium=referral&utm_campaign=reserva&utm_content=menu_servicios` |

These are destination URLs, **not** evidence of SCR forwarding. Actual upstream
SCR URLs have not been supplied. Do not claim redirect coverage from a direct
destination test, modify the parent's site, or change the redirect system.
The owner explicitly approved deferring upstream SCR verification from this
implementation. Direct-destination checks do not establish end-to-end partner
coverage; forwarding remains a separate follow-up requiring the real URLs.

## Report semantics

The Marketing-only library report is separate from the existing UTC website
analytics report. Choose first touch or last touch explicitly; never add them.
The cohort contains sessions whose original start falls between 00:00 on the
selected first date and 00:00 on the day after the last date in
`America/Mexico_City`. Dates from 2023 onward use Mexico City's UTC−06 offset
(the city no longer observes DST). Ranges are limited to 366 inclusive dates.
Outcomes are cumulative for that arrival cohort as of report time, not only
outcomes occurring on the arrival date.

- **Recorded visits:** recorded page views attributed to that link, not clicks on
  the parent's page and not unique people.
- **Recorded sessions:** distinct recorded sessions attributed to a link under
  the chosen model. In last-touch mode, each event uses the last qualifying
  arrival known at that event; a multi-campaign session can appear once under
  more than one link. Do not sum per-link sessions as a global visitor total.
- **Submitted quote requests:** unique submitted quotes, never drafts/autosaves.
  A submission keeps the first/last snapshot committed at submission; a later
  website arrival cannot retrospectively change it.
- **Commercial bookings:** those submitted quotes currently classified
  Cerrada – Programada or Cerrada – Realizada by the existing commercial
  conversion definition, once per quote. These are not claims of verified
  payment, revenue, or independently verified physical performance.
- **Quote conversion:** distinct submitted-quote sessions divided by recorded
  attributed sessions of the same link and touch model, times 100.
- **Booking conversion:** distinct booked sessions divided by those same
  recorded sessions, times 100.
- **Contact clicks:** privacy-safe WhatsApp/phone/email link actions, stored
  separately from page views. They prove neither conversations nor sales.

Repeated requests and multiple quotes in one session cannot inflate conversion
rates above 100%. Outcomes without a measured denominator can still have a
quote count, but not an invented conversion. A missing denominator is unavailable,
not a zero-percent result. Legacy quotes, excluded/unavailable/assisted evidence
and unmatched sessions are disclosed as coverage limitations. Historical
content/session joins cannot be reconstructed reliably; normalized reporting
does not mutate historical evidence.

## Release boundary

The source of managed DDL is `shared/managedSchema.ts`. Its table factories share
the same base definitions with runtime rows, adding only optional measurement
columns. Runtime base SELECT/INSERT/RETURNING does not name optional columns:
an unprepared schema must not take down public quoting or ordinary website
analytics. The new library/report returns unavailable until its prerequisites
are present. `0087` and additive `0095` document the development schema changes.
No startup DDL, provider activation, outbound switch change, record deletion or
production data write is authorized here.

The audit found the campaign library, `quotes.acquisition`, and acquisition
guard absent from managed development and production. Managed tables/columns
follow the supported development-schema/release process. Publish does **not**
carry functions or triggers. The existing historical `0068` fixture installer
uses replacement DDL and must **not** be used to repair an unreviewed live guard.
`migrations/reviewed/quote_acquisition_guard.sql` is a separately reviewable
preparation: it requires the column first, refuses a different function
fingerprint or trigger shape, never overwrites drift, and has no startup hook.
It has not been authorized for production installation.

Before release:

1. Review the additive managed schema diff, retain existing records and take no
   overwrite-data path.
2. Separately approve the target-specific unsupported guard installation and
   verify its exact fingerprint and immutability behavior.
3. Confirm the four library registrations in the intended environment; dev
   registrations are not evidence of production registrations.
4. Supply the actual upstream SCR redirect URLs; verify their forwarding of the
   full approved destinations and tags without altering that system.
5. Obtain separate approval for a labeled production smoke check: open each
   approved arrival, browse, submit one designated synthetic request and inspect
   its attribution. No booking/payment/outbound action is part of that smoke
   approval unless explicitly included. Report the sample as synthetic rather
   than claiming campaign performance.

Production remains unchanged until the separately approved release.

## Verification commands and preparation evidence

- `npm run test:partner-campaign-attribution` runs only the affected browser,
  API, database, normalization, outcome and clean-launch tests, on fresh synthetic
  databases with outbound access blocked.
- `npm run check` runs type checking and the platform dropdown audit.
- `node --import tsx scripts/prepare-partner-campaign-preview.ts` explicitly
  prepares only the existing marker-verified loopback rehearsal and saves the four
  approved links there. It ignores `DATABASE_URL`, refuses a mismatched marker,
  installs no unsupported guard, and is not a startup/deployment hook.

The additive managed development columns and four development registrations were
prepared during implementation. The isolated local rehearsal was prepared too.
Development setup records use explicit preparation provenance, not an invented
staff identity. No production rows, providers or guards were changed.
