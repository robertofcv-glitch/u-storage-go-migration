# City-local dates and scheduling

## Authority and storage contract

| Value | Authority | Entry / persistence / presentation |
| --- | --- | --- |
| Requested move days, preferred/blocked days | Calendar days at origin, **not appointments** | `YYYY-MM-DD` text/arrays. Intake calendar uses an explicitly selected configured origin city for “today” and past-day limits. Never convert these strings through the viewer's zone. Staff must independently review the appointment's cities. |
| Historical `quotes.moveDate` | Requested-day compatibility field, not booking evidence | Midnight-UTC values are a legacy date-only carrier. Preserve the lexical UTC day. Other historical timestamps without calendar evidence need review, not conversion to an agreed pickup. |
| Agreed pickup/start | Explicitly reviewed configured **origin city** | Save origin/destination IDs in review preparation; validate route/timing and recalculate review after city changes. Server resolves local `YYYY-MM-DDTHH:mm`, validates any supplied ISO instant against it, checks origin IANA zone and customer date constraints, and freezes the instant and city/zone context in the offer snapshot. |
| Agreed delivery | Configured **destination city**, only if independently agreed and actually supported | The current offer/service model has **one agreed start**, not a separate delivery appointment. New snapshots explicitly record `deliveryAppointment: null`. Display destination zone and “no agreed delivery appointment.” Never transform duration, route ETA, fleet reservation end or free-text agreed hours into a delivery commitment. |
| Operating intervals / recurring weekdays | Resource/company's **explicit operating zone** | Convert absolute job/reservation instants into that zone for coverage and overlap. Resource weekdays remain resource weekdays. Existing company defaults belong to this resource configuration, not to the job city. Display both endpoint dates for overnight/multi-day intervals. |
| Financial deadlines / payment effective times | Frozen offer's origin contractual zone | Local form entry resolves in that zone; transport is explicit offset-bearing ISO. Never parse a financial `datetime-local` with `new Date(localString)`. Existing expiries and elapsed-hour policies are unchanged. Expired means `now >= expiry`. |
| Document expiry / schedule effective dates | Calendar dates in their existing document/resource context | Keep existing string date fields and weekday ordinals; no midnight-instant migration. |
| Verified rental start | Storage provider's calendar commitment | Preserve verified date-only/midnight-UTC compatibility values without reapplying today's request window. Unresolved non-calendar provider evidence is not guessed into a local appointment. Manual rental hints use an explicitly selected configured branch city for the existing 14-day limit. Rental start is not a pickup/delivery appointment. |
| Audit/history and provider events | Absolute instants | UTC-labeled exports/history are allowed. Explicitly labeled device-local *report occurrence evidence* remains an audit input, not a rescheduling command; it uses strict gap/repeat validation and an occurrence choice. User/device preferences cannot override contractual appointments. |
| Durations / timeouts | Absolute elapsed time | Millisecond/hour arithmetic. Local date arithmetic is only for calendar-day boundaries/ranges, never a substitute for elapsed time. |

No language, browser preference, current offset, headquarters address or external geolocation supplies city authority. City IDs are a staff-reviewed selection because quote addresses do not currently have an authoritative configured-city relationship. This implementation does not invent one from matching text or an external API.

## Resolution, review, and compatibility

* City configuration writes validate IANA identifiers both at the administrative API and storage boundary. Active cities must have an active country and a valid configured zone to create an appointment. Missing/invalid settings give an actionable Settings → Cities review message. Public scheduling options expose only city identity/name/zone, not customer data.
* New local clocks are round-tripped against the zone's valid candidate instants. Gaps are rejected. Repeated hours require `earlier` or `later`; inputs include that choice. An explicit ISO instant is supported for existing API clients as an already-disambiguated absolute instant, but is never allowed to contradict a supplied local clock or city zone.
* Appointment context is additive JSON in existing preparation, offer and service snapshots: origin/destination city identity and IANA zone, chosen local clock/disambiguation, frozen financial zone, and the absence of a delivery appointment. No database column conversion or historical backfill is required.
* New city-reviewed evidence uses fingerprint version 3. Legacy frozen versions retain their original fingerprint shape. Changing reviewed city identities invalidates new route/timing/pricing review; merely changing city configuration cannot rewrite an immutable offer.
* A frozen explicit instant plus its valid frozen zone remains authoritative even if today's city settings change. Old offers/services without usable evidence show review states/alerts. Conflicting copied service versus frozen offer evidence requires review. Do not infer a repair, move reservations, overwrite PDFs, resend mail or silently adopt current configuration for an old agreement.
* Date-only strings are not passed through instant formatters. Legacy timestamp-shaped date carriers remain a documented compatibility boundary, not a license to treat a requested day as an appointment.

### Timestamp audit

The existing schema mixes PostgreSQL `timestamp` and `timestamp with time zone`.
The installed Drizzle PostgreSQL date mapper serializes Dates with `toISOString()`;
for no-zone timestamp strings it appends `+0000` when reading. Its node-postgres
session requests raw timestamp strings before applying that mapper. Thus verified
ORM-managed legacy instant fields use UTC-naive storage with UTC-instant application
semantics, while newer timestamptz fields represent absolute instants directly.
Changing the PostgreSQL session/browser zone is not permission to reinterpret
either. Raw `pg`/external SQL writes must independently honor this convention.

`shared/timestampContract.test.ts` checks both mapper paths under multiple process
zones and the requested-day text representation. This is **not** a claim that
every historical external writer followed the convention. No production data was
queried, rewritten or declared safe.

## Path inventory

| Create/edit/read/render path | Context and treatment |
| --- | --- |
| QuoteWizard / MoveDatePreferences; public scheduling city options | Calendar days only; explicit origin-local today; raw dates in save/reload payloads. No pickup/delivery promised at intake. |
| MudanzaReserva / verified reservation exchange | Calendar rental start; explicit branch-local manual window; preserve accepted provider calendar evidence. Existing provider instants and claims remain untouched. |
| Assisted sales / AdminCommercialLifecycle / NuevaIntake / quote review | Requested availability is calendar text; intake suitability requires configured origin context and otherwise reports unknown. City selection must be saved/reviewed before a new final offer. |
| FinalQuoteReview → finalOfferRouter → finalOffers | Origin/destination setup, strict local resolution, server city ownership validation, immutable ISO+zone snapshot, same-zone label deduplication. |
| Customer lists / overview / quote detail / moves | Requested days until frozen offer evidence exists; agreed pickup uses frozen origin context. Assignment intervals are explicitly not delivery appointments. Overview creation history is labeled UTC. |
| AdminQuotes / AdminQuoteDetails / QuotesManagement / commercial/service detail | Requested days are not appointments; frozen start/expiry rendered explicitly. Current service headers, scope, lists, boards and date filters use the same effective operational appointment and city zone. Frozen quotation dates remain separately labeled references. |
| Partner MoverQuotes / PartnerAssignments / OperationalJobs / PartnerJobsWorkspace | Invitation requested days stay dates; agreed/operating intervals use explicit frozen service context or labeled resource context. Missing zones need review. Both endpoint dates are shown. |
| PartnerFleetManager / PartnerOperationsAgenda / AdminDispatchConsole | Resource operating zone remains authoritative; strict local clocks with repeat choices; calendar-day iteration is independent of viewer zone. Reservation intervals and staffing authority are unchanged. |
| vehicleAvailability / personnel / dispatchService / paidServiceReservations | Existing absolute overlap/coverage semantics retained; shared local boundaries reject ambiguous/nonexistent clocks. No slot-count or fit-policy changes. |
| serviceOperations / serviceExecution | Saved working appointment wins, then the legacy working-price schedule, then accepted-offer fields with service snapshot fallback. A later quote edit or updated-at timestamp is never appointment authority. Missing historical city/time stays unknown; unavailable working storage is distinct from no saved override. Historical omissions or frozen/current differences do not produce appointment alerts or alert-filter matches. Invalid current schedules still block readiness. No backfill, acknowledgment or frozen-evidence rewrite. |
| OfferFinanceWorkspace / SentQuoteFollowup / quoteFinance / quoteAdditionalCharges | Frozen origin zone on financial forms/readouts; explicit ISO transport; no browser-local parsing; no payment/deadline policy changes. |
| finalOfferPdf / pdfService / final-offer email / paid-service confirmation / invitation mail | Newly generated output uses the same frozen pickup/expiry context or explicitly requested calendar day. Estimate creation/validity audit labels and invitation deadlines are explicitly UTC. Immutable sent bytes and durable intents are not regenerated/replayed. |
| quoteOperationsExport | ISO UTC audit fields plus lexical availability/preferred/blocked days; legacy requested move-day carrier retained as a calendar export, not an appointment. |
| useTimezone / useTimezoneDetection | Generic preference/resource helpers remain available, but are not authority for contractual city appointments. City appointment paths use explicit no-fallback helpers instead. |

## Verification and release boundaries

Deterministic tests cover Mexico City, Cancún, Hermosillo, Mazatlán, Tijuana and
Matamoros winter/summer offsets; UTC/local midnight; Tijuana DST gaps/repeats;
30-hour cross-zone intervals; calendar-date and timestamp mapper round-trips;
server city/clock mismatches; immutable frozen context after configuration changes;
and real Chromium ES/EN renders and edits viewed from UTC, Tokyo and Los Angeles.
The browser fixture mounts the actual final-review form, shared customer/admin
appointment renderer, partner interval renderer and origin calendar with the real
stylesheet. It verifies unchanged serialized instants/date-only values and the
rendered origin-local “today” cell.

Relevant isolated offer, finance, ancillary, service, reservation, execution and
browser suites are used; test transports/identities are synthetic and no restored
database or live delivery/payment channel is activated. See the verification
record for exact commands/results and any unrelated broader-suite failures.

Real signed-in customer, Commercial, admin and Mover sessions were not exercised
against live data. A preview screenshot cannot verify signed-in routes. Before an
approved rollout, owners must review production city configuration and ambiguous
historical evidence, then verify representative real accounts. This task does not
authorize production configuration/data changes, publication, historical repair,
outbound activation, resend/replay, or relaxing any launch/write safeguard.
