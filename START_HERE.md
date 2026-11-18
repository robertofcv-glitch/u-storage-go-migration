# U-Storage Go — fresh launch preparation

The new launch uses **setup data and new Clerk accounts only**. It does not
migrate historical customers or partners. The restored workspace database,
original website/domain, encrypted backups and external provider records remain
intact. No publication, production import, outbound activation or cutover is approved.

## Live platform saving (existing platform)

The live platform is the only production system; the original site is retired.
Its main database connection **saves normally**. Who can change what is decided
by app roles, permissions, ownership checks, audit history and the database
guards on sent offers and payment evidence — not by forcing the connection
read-only. `FRESH_LAUNCH_MODE` stays off in production and
`CLERK_ACCOUNT_MODE=existing-platform` stays on.

**Outgoing services are live** (since 2026-11-06). Migration mode is no longer
set for the published site, so email, payments and messaging are not blocked
platform-wide. Each service still needs its own setup and approvals, and anything
queued before the switch was marked retired (kept, never sent). See
[Live outgoing services](#live-outgoing-services-owner-check) below.

Startup still does not seed, reimport or run migrations. Background workers
(CRM outbox, Toku, collection expiry, pre-quote notifications, worker runs) still
need their own approval settings.

The separate quote, account, city-pricing, blog-removal and page-view writers
are unchanged and keep working.

For Marketing campaign links, see the [approved schema rollout and
no-query browser check](docs/website-analytics.md#campaign-library-rollout-and-no-query-smoke-check).

### Owner check after republishing (no queries)

Republish, sign in as an administrator and try, in the browser:

1. **Branches:** activate a complete official branch, then deactivate it.
2. **Settings/catalog:** change a setting (for example website settings or a
   catalog item) and save; reload to confirm it stuck.
3. **Blog:** create a post, edit it, publish it, open it on the public blog a
   few times and confirm its view count goes up.
4. **Fleet/dispatch:** edit a vehicle or a dispatch detail and save.
5. **Partner documents:** upload or review a partner document.
6. **Operations checklist:** tick a checklist item on a service.
7. Confirm what already worked still works: saving and submitting a quote,
   assisted drafts and discard, sign-in, city pricing, blog removal, add-on
   links, website page views, commercial stage changes and the support inbox.
8. Sign in as a staff member *without* the relevant permission and confirm the
   same actions are still refused.

If a save shows "the database is temporarily not accepting changes", that is a
genuine database outage, not a platform setting; retry later.

### Vehicle availability: after merge and an owner-approved republish

No queries or live schedule changes were performed for this repair. The reported
disabled **Guardar patrón** is consistent with the required preview being absent;
the screenshot and available fleet-read logs do not prove a failed database write.
Isolated authorized fixtures reproduced the weekday, one-block **08:00–17:00**
pattern and exercised preview → save → fleet reload → effective calendar. Confirmed
defects were missing persistent preview guidance/errors, accepting late previews
after editing/switching resources, and replacing unsaved edits on revision refresh.
Preview also accepted past start dates that saving correctly rejected; both now
reject them.

Once this change is merged and the owner approves republishing:

1. Sign in as authorized Mover staff, open **Flotilla → Disponibilidad**, and
   select **EV-001** in the correct company. Inspect first; do not change a live
   schedule until the company, vehicle, effective date and values are approved.
2. With an approved test vehicle/pattern, choose **Normalmente disponible**,
   Monday–Friday, one block and **17:00** closing. Choose the approved effective
   date (today or later in the displayed company timezone).
3. Before preview, **Guardar patrón** must be disabled with a visible instruction
   to select **Previsualizar cambios**. Preview, review the before/after scope
   and commitments, then save only if no commitments block it.
4. Confirm the saved message, disappearance of **sin guardar**, and the calendar
   moving to the effective date. Reload and confirm the same vehicle, weekdays,
   closing time and start date. Earlier dates must not open from the new pattern;
   retained dated exceptions and reservations still take priority.
5. Edit a value after preview: save must disable until another preview. If a
   request fails, the error must remain beside the actions and edits must remain.
   A stale revision requires a fresh preview, not cancelling commitments or
   re-entering the draft. For permission/setup errors, follow the displayed
   authorization/technical guidance; saving the company profile is not a database
   repair.

The isolated API/browser checks are not evidence from a published EV-001 session.
This checklist is the remaining published-site confirmation; it needs no queries.

## Live outgoing services (owner check)

No queries needed:

1. **Republish** the site.
2. Sign in as an administrator and open **System → Communication settings**
   (`/admin/dashboard/communication-settings`). The service status card lists
   Email (Gmail), automatic notifications, WhatsApp, Payments (Stripe),
   Payments (Toku), CRM (Salesforce) and Audio, each as **Ready**, **Needs setup** or
   **Turned off**, with a plain reason. There is no "migration mode" banner.
3. Open the **Support inbox** (`/admin/dashboard/inbox`), start a **new email**
   to your own address and send it.
4. Confirm it arrives in your mailbox. If the inbox says sending needs setup,
   the status card explains which step (mailbox verification or release) is missing.

Expected "Needs setup" until you configure them: WhatsApp (Twilio), Salesforce,
Toku, and Stripe if the saved profile's keys fail the read-only check or are
sandbox keys. Those actions refuse with a clear message; nothing is charged or sent.

## Start here

- [Operator runbook](docs/fresh-launch-runbook.md): separate approval gates,
  initialization, production checks and rollback.
- [Data policy](docs/fresh-launch-data-policy.md): exhaustive allowlist and mixed-data transformations.
- [Current readiness](docs/publish-readiness.md): evidence and unavailable checks.
- [Current blockers](docs/release-blockers-2026-10-12.md).

## Development

`Start application` runs `npm run dev:launch`. It opens a separate, persistent
loopback PostgreSQL rehearsal database. It never points the app at the restored
source and never reseeds an existing preview database. Outbound protections stay
on. Missing preparation/rehearsal evidence stops startup rather than falling back.

Preparation files are private and ignored under `.migration-private/fresh-launch/`.
They are not shipped with a deployment or committed. Use:

```sh
npm run launch:inventory
npm run launch:assets
npm run launch:prepare
npm run launch:rehearse
```

Asset review records a preparation-only approval for the exact manifest digest.
An unknown table, unexplained required historical owner, changed manifest,
unreviewed/missing image or failed backup verification blocks preparation.
The rehearsal restores the authenticated backup into a disposable local database,
checks all recorded archive counts, then separately creates/imports the clean
setup. Neither database is the restored workspace database.

`npm run dev` is retained only as a source inspection path: startup seeding
is retired and post-merge setup does not migrate the source. Never set
`FRESH_LAUNCH_MODE=true` on the source to bypass isolation.

## Authentication

`/sign-in` and `/sign-up` use Replit-managed Clerk. Email must be provider-verified
before local account provisioning. No historical users are imported; legacy
password/OAuth/cookie login endpoints return 410. Local roles and company
permissions remain separate from Clerk. The designated verified address in the
operator runbook can claim the initial admin grant once, transactionally.

Development and production Clerk accounts are separate. Native production keys
and proxy settings are managed by Replit, not copied by an operator.

## Preserved source material

`.migration/manifest.json` describes the authenticated encrypted source archives.
Existing decryption/restore instructions and historical comparisons remain in
`docs/migration-data-evidence.md` and related migration documents **as historical
source-preservation evidence only**. Their customer-history copy/final-sync
procedures are superseded. Never rerun a source restore or wholesale development
data copy as part of this launch.
