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

`MIGRATION_MODE=true` now only pauses **outgoing** services: email, WhatsApp,
payments (Stripe/Toku), CRM and background delivery workers. It does not block
saving. Turning it off is a separate, owner-approved step.

Startup still does not seed, reimport or run migrations. Background workers
(CRM outbox, Toku, collection expiry, pre-quote notifications, worker runs) stay
behind migration mode and their own approval settings.

The separate quote, account, city-pricing, blog-removal and page-view writers
are unchanged and keep working.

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
