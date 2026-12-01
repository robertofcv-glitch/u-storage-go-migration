# Reto de Cierre de Año — Commercial Overview

The only UI destination is `/admin/dashboard/commercial-overview?tab=reto`.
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

Podiums group tied positive scorers in their shared medal position. The compact
list contains everyone not already on the podium. With no points the podium
shows encouragement rather than invented winners. Personal guidance, progress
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
Contest management is a separate explicit grant in the new participant registry,
initialized only by the active superadmin for the operator and the unique active
David Balderas account. It does not grant quote management or Analytics access.
All command routes enforce that authority; impersonation cannot mutate contests.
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
