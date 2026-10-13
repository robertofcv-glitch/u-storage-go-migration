# U-Storage Go — fresh launch preparation

The new launch uses **setup data and new Clerk accounts only**. It does not
migrate historical customers or partners. The restored workspace database,
original website/domain, encrypted backups and external provider records remain
intact. No publication, production import, outbound activation or cutover is approved.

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

`npm run dev` is retained only as a source inspection path: nonlaunch application
connections are read-only, sign-in cannot create local accounts, startup seeding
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
