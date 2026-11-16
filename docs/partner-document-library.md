# Partner document library: verification and rollout

Personnel files also support [service-first credential review](service-first-allocation.md).
Approving a shared file is not permission to perform Conductor/Auxiliar de carga:
Operations makes a separate retained individual/company/function decision. Empty
requirements and waived files do not supply implicit approval. Private-safekeeping
files remain excluded from Operations review, credential projections and downloads.

The [unified supply validation packet](mover-supply-verification.md) connects
document review/waivers to lifecycle, resources, sourcing and retained work.
Its target checklist preserves document preparation as a separate approval.

## Policy

### Unified onboarding review and requirement waivers

The Mover profile's Documents section and the library's Onboarding tab share a
live checklist for company, active-vehicle and active-personnel requirements.
It includes company-profile completion, responsible company contact (not an
invented assigned reviewer), outstanding items and the next action. The
cross-Mover submission queue filters by stable company/resource identity,
lifecycle, requirement, review state, scope and expiry. An exact-document URL
retains those filters; returning removes only the exact-document selection.
Internal files and metadata never enter the reviewer checklist or queue.

Reviewers can approve, reject or request changes to a current submitted version.
Rejection and changes requested require a reason. A request for changes is a
retained decision on that version; uploading a renewal creates a new submission,
not a second editable decision on old evidence. No decision activates a company,
changes capacity, mails a request or cancels existing commitments.

Reviewed migration `0070_mover_document_review.sql` extends the existing waiver
ledger after `0069_mover_lifecycle.sql`. It is **not installed automatically** or
approved for real data by this task. It provisions no external document storage.
Without the document columns/storage prerequisite the checklist reports
technical unavailability, not failed onboarding. Without the waiver columns and
retention/scope guards, waiver administration is unavailable; approved document
evidence can still satisfy requirements.

Only a current, non-impersonating superadmin can configure waiver policy, grant,
revoke or inspect the retained waiver audit. Authority is checked against live,
locked user/role/permission rows. Ordinary reviewers can see an effective
exception's state/dates but receive no waiver actor/reason history. Both the new
document endpoint and the legacy operations endpoint enforce the same contract.
There are no blanket/company-wide exemptions for vehicle or personnel types.

Policy is versioned per requirement as unknown, allowed or forbidden; absent
policy is unknown, never allowed. A grant requires the current allowed policy
version, explicit company/resource scope, mandatory reason and effective time,
with optional expiry. It snapshots the requirement revision. Renewals, expiry,
revocation, policy changes and catalogue edits are evaluated on each read.
Catalogue edits conservatively invalidate previous requirement snapshots, even
when an edit appears administrative; a new reasoned decision is required.
Historical grants lacking policy/revision evidence remain inspectable/revocable
but do not silently acquire current applicability. Immutable events retain
actor, policy version, dates and reason; expected-version checks serialize
concurrent commands. A recorded grant remains revocable after expiry, archival
or a policy change. A waiver is never an approved file or legal-compliance claim.

API surfaces:
- `GET /api/admin/mover-onboarding`
- `GET /api/admin/movers/:id/onboarding`
- `GET|POST /api/admin/movers/:id/document-waivers`
- `PUT /api/admin/document-types/:id/waiver-policy`
- Existing document catalogue/upload/file/history/review endpoints remain in use.

Personnel targets extend the same library and stable crew identities; they do
not create a second upload store. Follow migration `0027` with
`0060_operational_personnel.sql`. Company managers can open personnel documents;
broad fleet/calendar readers cannot. The three optional personnel examples
remain editable/private by default. Expiry is informational for dispatch. See
`docs/operational-personnel.md` for allocation, privacy and release boundaries.

- U-Storage, not the partner, defines document requirements and classification.
  New catalogue types are either required with U-Storage review, or non-required
  internal records. The staff classification control sets both flags together;
  the API rejects contradictory combinations. Uploads take their handling/status
  from the server-side catalogue, never partner-supplied classification fields.
  Optional starter examples begin as internal until U-Storage marks them required.
  Copying an internal file can only fulfill an active, matching U-Storage
  requirement, with explicit confirmation and the internal original retained.
  Existing legacy review records retain their visibility and audit history;
  this change does not silently relabel already-shared files as internal.
- `/mover/dashboard/documents`: company members with `company:read` can read the
  active company's records; only `company:manage` (owner/admin) can upload, copy
  or delete. Pending/document-review companies retain onboarding access.
- `/admin/dashboard/partner-documents`: Operations → Documentos de socios /
  Partner documents, Catálogo / Catalogue and Revisiones / Reviews. Explicit
  `module:companies` authority is required. Quotes/Settings/Users alone do not
  grant access. Existing custom roles are unchanged; superadmin wildcard works.
- Private safekeeping is visible only to authorized members of the owning company,
  not administrators, even through old mover-detail/file/history/review routes.
  This is application access control, **not end-to-end encryption**: database and
  infrastructure operators still have infrastructure-level access. No public links.
- Uploads freeze company/vehicle target and visibility. Used catalogue types cannot
  change scope or handling mode: create a new type instead. Explicitly confirmed
  private-copy submission creates a separate review version and retains the original.
- Each upload is a distinct immutable version. Only a current pending/submitted
  shared version may receive its initial review. The exact version, actor, note and
  time are retained. Rejection requires a reason. Renewal does not carry approval.
  Shared versions/reviews cannot be deleted through this workflow. Private deletion
  purges all private versions for that company/type/vehicle, including their bytes
  and events; any separately submitted shared copy remains.
- Expiry is an ISO calendar date, compared against today's UTC date: a date before
  today is expired; today through today + 30 days is expiring. Review status remains
  historical truth, separate from validity. Required progress includes active
  required review types for the company and each active vehicle, excludes
  private/optional/archived/inactive types, and requires a current unexpired approval
  with a date when the type requires expiry. No partner approval/dispatch gating.
- Optional, idempotent starter examples are installed only by an authorized explicit
  action. They are editable, jurisdiction-dependent and not a complete legal checklist.
  No e.firma, keys, passwords or bank credentials are suggested.

## Migration and release prerequisites

`migrations/0027_partner_document_library.sql` is additive and retryable:
legacy company-review bytes, decisions, reviewer IDs, notes and timestamps remain
unchanged. If legacy duplicates exist, only the latest upload becomes current
(upload time, then ID); all earlier rows remain accessible. Migration adds target
checks, immutable version fields, one-current-version uniqueness, review retention,
append-only evidence, and protection against moving a documented vehicle between
companies. Upload/review operations serialize on the company row; catalogue mode
changes serialize on the same type lock used by uploads.

The ordinary ORM export does **not** install these database guards. On an approved
target, apply the reviewed SQL and verify the unique index and triggers before
accepting uploads. No general source/production auto-migration is added. Only the
existing marker-verified loopback launch preview runs it on restart. Restored data,
production schema, outbound guards and publication remain untouched.

Fresh launch keeps `document_types` as reusable configuration. `partner_documents`,
`partner_document_events` and `document_type_events` are excluded: files, identifying
metadata and historical actors must not enter setup-only exports. Rehearse a new
reviewed dataset/manifest after schema changes; do not reuse old production setup
approval digests or copy preview users into production.

Release approval must include a read-only target schema check, normal reviewed
backup/restore procedures, an additive migration on the explicitly approved target,
then signed-in owner/viewer/operations sessions to verify protected UI and file
access. A successful synthetic provider fixture is not proof of real Clerk sessions.

## Storage and retention limits

This bounded iteration retains authenticated PostgreSQL-backed base64 storage.
Decoded bytes are derived and checked server-side, max **10 MiB** per version;
only PDF/JPEG/PNG with matching signatures, declared MIME and filename extension
are accepted. The existing 15 MiB JSON ingress accommodates base64 expansion.
Lists, catalogue responses, upload responses, review responses and histories omit
file bytes. Downloads use authenticated ownership/module checks, no-store,
nosniff, a sandbox CSP and sanitized content disposition. Historical unknown MIME
is download-only rather than rendered as executable HTML.

Base64 adds about 33% storage overhead before PostgreSQL/WAL/backup overhead.
Renewals retain earlier shared bytes, so growth is unbounded by this workflow.
Metadata lists are not yet paginated; histories load per displayed version.
Downloads materialize one file in process memory; JSON uploads also materialize
the encoded payload. Plan database capacity, request concurrency, backups,
restore testing, shared-evidence retention/legal obligations and eventual cleanup
policy before large-scale use. There is no permanent backup guarantee, malware
scanning, OCR, external authenticity check, reminders or new storage provisioning.

## Reproducible evidence

```sh
npm run check
npm run build
node scripts/run-isolated-tests.mjs \
  shared/partnerDocuments.test.ts \
  server/services/partnerDocuments.db.test.ts \
  server/partnerDocuments.integration.test.ts \
  server/companyAuthorization.test.ts server/adminCapabilities.test.ts \
  server/adminAccess.integration.test.ts shared/adminPageAccess.test.ts
node --import tsx --test client/src/lib/workspaceCatalog.test.ts
node --import tsx --test server/partnerDocuments.browser.test.ts
npm run test:navigation
```

Database/API checks mint disposable local PostgreSQL databases with synthetic
companies, vehicles, roles and files, and controlled identity-provider responses.
They cover old-schema migration/retry, legacy evidence, forged ownership, private
list/file/history/review denial (including compatibility routes), company switching,
restricted roles, payload/signature/date limits, archival/mode safety, exact-version
approval, replacement races, private copy confirmation/purge and optional templates.
The component browser fixture mounts the actual partner/admin pages with synthetic
responses in Spanish/mobile and English/desktop, exercising expiry, renewal,
read-only roles, company retirement, recoverable failures, catalogue editing and
reason-required rejection. It also starts from an empty library and completes
first company and first uploads for two separate vehicles through the missing
requirements filter, then checks a newly configured type in a populated library.
Navigation checks use the compiled app and persistent shell.

The public preview screenshot cannot verify signed-in pages. No real company files,
real-session protected UI, production readiness, external verification or publication
is claimed.

Additional legacy-suite limitation: `server/launchJourneys.integration.test.ts`
has existing parse errors (duplicate `context` declaration and unmatched test
closure) in the unchanged baseline. Its broader commercial journey could not run;
it is not counted as passed document evidence.

`npm run test:navigation` verified every section link (5 client, 9 partner,
21 administrator, including Partner documents), plus desktop/collapsed/mobile
shell checks. The broader command subsequently failed in the existing ancillary
finance scenario waiting for `#addon-identity`; it is not reported as a fully
passing suite. Its cache-isolation tests passed. The new vehicle-list fixture
and shell-specific header visibility selector are included in this change.
