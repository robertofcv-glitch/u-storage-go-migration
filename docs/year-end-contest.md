# Reto de Cierre de Año — Commercial Overview

The public-to-staff leaderboard is `/admin/dashboard/commercial-overview?tab=reto`.
Superadmin tools live separately at
`/admin/dashboard/commercial-overview?tab=reto-configuracion`.
Resumen keeps its original report and access. Analytics is unchanged.

## Ranking and photos

The tab always reads the live ranking. **Tomar foto** captures a consistent,
current database observation and auto-names it in America/Mexico_City.
There is no backdated capture, reconstruction, scheduled job or Monday automation.
Ranking movement compares live positions against the latest non-deleted photo.
Each saved photo retains the movement it had against the previous photo.

The three ranking views are Sucursales, Call center and Individual (Top
referidores). Individual recognition counts each competing person once across
their approved memberships, sorts by points then leads sent, and has no
eligibility rule or prize by default. Its optional prize is stored in branch
contest settings; it does not alter the team-contest prizes. Managers and
nonparticipants do not compete. Each person's own competition dates apply.

Rankings use a single ascending list. Positive-point ranks one through three
have larger gold, silver and bronze rows. Tied participants each have their own
row with the same rank and color, without nested scrolling. With no points the
list shows encouragement and no medal highlighting. Personal guidance, progress
toward eligibility and movement use the same live standings, not separate scores.
Excel includes **Ranking individual**.

New photos freeze the individual aggregates too. For an old photo, individual
recognition is derived only when its complete frozen membership and safe lead
details reconcile with its saved team totals. Otherwise it is explicitly
unavailable. No historical photo or quote is rewritten or refreshed from live
data to fill a gap.

An administrator can open, rename, export, or remove a photo from the list.
Removing a photo hides it: frozen evidence and email logs remain retained.
Renaming or marking a final result never changes its standings.
Only a photo taken after its saved competition end dates can be the final result.

## Scoring

Generator credit reuses the Commercial Overview submission projection:
immutable assisted creator, otherwise the earliest verified staff submission.
Missing submission evidence is not replaced with quote creation time.
An undated legacy lead can still qualify through a recorded Programada entry;
it cannot claim first-registration priority in a duplicate-contact collision.
Current stage uses the same administrative work-queue placement as Sales.
Programada dates come from recorded status history, including repeat entries.

Points use Programada/Realizada plus inventory and the configured submission
or Programada window. This is a contest-specific rule, **not verified payment**.
Existing finance rules and Resumen's commercial/verified metrics are unchanged.
Lost, cancelled and reopened records cannot earn points; submitted inventory
leads remain in the conversion denominator unless duplicated or excluded.

Phone/email matching is server-only, normalized, first-registration-wins across
the submitted cohort. Neither contact value enters snapshots, API responses,
email bodies or spreadsheets. A legitimately repeated customer is nevertheless
deduplicated for this contest, unlike the ordinary Commercial Overview report.
One approved participant in two branches can contribute to both branch rankings;
the combined team goal always counts each qualifying move once.

Call center dates fall back to branch dates while pending. Pending minimums do
not produce an eligible winner. The combined goals are edited with branch settings.
Unmatched accounts and unresolved branch assignments remain visible. Named
roster exceptions override generic email-based branch inference.

## Authority and delivery

Viewing requires the existing quotes module and Sales Overview section access.
Contest management now requires the current selected `super_admin` role with
its authoritative explicit wildcard policy. Retained participant-registry admin
rows no longer grant management authority; no roster or role data was rewritten.
The separate **Configuración del reto** tab contains setup, settings, roster,
lead exclusions, snapshots, email tools and Excel exports. The **Reto** tab shows
only live standings, goal progress and the viewer's own permitted lead details.
Every administrative route, including snapshot downloads/reads and recipient
lists, enforces the superadmin restriction. The ordinary live response omits
snapshot metadata, staff recipient lists and administrative details. Service
commands recheck current role authority; another superadmin assignment never
overrides a selected ordinary role, and impersonation cannot access configuration.

Routine background identity checks retain the current configuration and unsaved
drafts; real identity failures or role/session changes still retire access.
Roster management separates unassigned registered staff (including staff who
have not generated a lead) from existing assignments. Pending personal roster
entries are assigned in place, and existing accounts can be moved using named
official branch choices instead of raw keys. Unmatched emails remain separate:
they cannot be assigned until an active staff account exists. Transfers replace
the selected assignment; a second branch still requires the owner's explicit
exception and reason. Saved ranking photos are never rewritten.
No existing Resumen, quote-management or Analytics permission was changed.
Contestants receive only their current branch's or their own safe lead details.

**Tomar foto y enviar al equipo** captures a photo and opens an email preview.
It does not send. The admin can inspect each exact personalized email at desktop
or phone width, edit the shared subject/intro and regenerate its persisted
preview. Inspecting another recipient or width does not alter the content.

**Enviar prueba** sends the selected recipient's real frozen message with a
`[PRUEBA]` subject, only to the administrator's verified active account email by
default, or to explicitly entered test addresses. It strips all team To/CC/BCC
destinations, including the call-center manager. Tests have separate log entries
and distinct delivery operations; they never mark a team email as sent.

Team sending requires a successful provider-accepted test for that actor, photo,
competition and exact content revision, plus a non-expired actor-bound preview.
Reopening identical content can reuse that persisted approval. Changed subject,
intro, template or recipient content requires another test. Failed or uncertain
tests cannot create approval; unresolved tests cannot be blindly resent by
generating a new preview. Provider acceptance is not proof of inbox delivery:
the operator should inspect their received test before proceeding.

**Enviar al equipo** opens a separate confirmation listing the email count and
every actual To/CC address. Only **Confirmar y enviar** dispatches it. Recipients,
CC, subject and content are fixed by the persisted preview, with server-side
confirmation and test checks before any provider call. Active staff recipients,
the contest admin's authority and the photo are rechecked. The three call-center
agents receive the manager CC only on actual team delivery.
Delivery uses the approved platform Gmail sender and its existing pauses,
controlled-recipient restrictions and durable acceptance protection.
Unknown delivery outcomes are retained for review, never blindly retried.
The copy-email option works without provider readiness.

The individual recognition, email-test metadata and optional prize reuse JSON
fields in the five approved contest tables. These improvements require **no
additional production schema change**, create no real photo automatically and
never send a real email as part of development or tests.

## Release boundary

### Generic staff updates and ranking presentation

The leaderboard uses full-width ordered rows instead of medal cards. Each tied
participant remains individually named with the same rank and medal background.
Saved-photo views reuse the same ranking presentation, including all three views,
medal rows, actual lead/move/point totals and the scoring explanation. Personalized
and generic email templates also use ordered, medal-colored rows with separate
entries for ties, explicit totals and the full scoring explanation. Rendering an
older photo does not rewrite its saved scores, membership or observation time.

In configuration, photo history opens by default. **Eliminar** opens an in-app
confirmation; cancellation makes no request and a failed deletion stays open for
retry. A successful deletion removes the photo from active lists/selections and
invalidates its email preview, but retains sent-email evidence and quotes. Server
authorization and deleted-photo send/export guards remain mandatory.

**Mensaje para el equipo** is the editable, shared contextual email message
(up to 1,500 characters). It appears before the ranking in personalized and
generic messages, with line breaks preserved and HTML escaped. Subject/message
edits invalidate preview/test approval; a fresh preview, successful test and
explicit recipient confirmation are still required. Previously sent emails are
never rewritten by these presentation changes.

Email drafts start with a fuller editable Spanish introduction explaining shared
goal progress and branch standings. Branch updates can include a separate generic
summary for active staff without a clear branch, active staff accounts at
`@u-storagelogistics.com`, and identified Jackie and Alfonso Cuétara accounts at
`@ustorage.com.mx`. Explicit call-center accounts (including the manager) are
excluded from this generic audience. Missing named accounts produce a visible
warning rather than invented addresses. The generic audience is not a roster
change and grants no contest points or permissions.

Contest admins can review/select these recipients separately, including a
generic-only mailing. Generic emails show aggregate branch leaders, goal,
prizes and dates—not an invented personal position—and carry no CC. An account
receiving a generic summary is not also sent a personalized branch email.
The exact combined audience/content is persisted in the preview, covered by the
required successful test, and listed in final confirmation. Account/role/email
and generic eligibility are revalidated before dispatch. No extra schema is
required. Production account matching and inbox delivery still require the
owner's signed-in review; development verification sends no real mail.

Only these five new tables are added: contests, contest_participants,
contest_lead_overrides, contest_snapshots, contest_email_log. No quote, inventory,
user, role or existing commercial record is backfilled or modified by this feature.

The SQL file is for development/isolated preview preparation, not automatic
production startup. **The owner approved the five-table production schema addition
on November 30, 2026.** Apply it only through Publish; publication and sending
remain manual actions. Do not ask the owner to run SQL.
After the approved schema release, the owner explicitly initializes the contest,
checks unmatched accounts and pending settings, then takes the first real photo.
No real snapshot or email is created automatically.

Relevant checks: contest calculation/delivery unit tests, contest integration and
browser tests, existing lead-generator browser regression, support inbox database
regression, plus `npm run check`. None are added to the Run-button group.
