# Reto de Cierre de Año — Commercial Overview

The only UI destination is `/admin/dashboard/commercial-overview?tab=reto`.
Resumen keeps its original report and access. Analytics is unchanged.

## Ranking and photos

The tab always reads the live ranking. **Tomar foto** captures a consistent,
current database observation and auto-names it in America/Mexico_City.
There is no backdated capture, reconstruction, scheduled job or Monday automation.
Ranking movement compares live positions against the latest non-deleted photo.
Each saved photo retains the movement it had against the previous photo.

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
It does not send. Sending requires a separate explicit confirmation and a
non-expired, actor-bound persisted preview. Recipient, CC, subject and content
are fixed by that preview. The three call center agents receive the manager CC.
Delivery uses the approved platform Gmail sender and its existing pauses,
controlled-recipient restrictions and durable acceptance protection.
Unknown delivery outcomes are retained for review, never blindly retried.
The copy-email option works without provider readiness.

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
