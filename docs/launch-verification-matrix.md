# Fresh-account verification supersedes legacy login evidence

The active evidence and remaining actual Clerk/production checks are recorded in
`publish-readiness.md` and `fresh-launch-runbook.md`. Current isolated journeys use
a controlled Clerk provider, real app role checks, synthetic DB records and actual
frontend pages. Earlier email/password evidence below is historical only; legacy
credentials, old-cookie authentication and customer-history copying are retired.

# Current release preparation — 2026-10-12

The current release decisions, schema dispositions, complete count-difference
inventory, provider/worker safeguards and separate approval gates are in
[`release-blockers-2026-10-12.md`](release-blockers-2026-10-12.md).
The fresh read-only report is
[`../reports/release-blockers/migration.json`](../reports/release-blockers/migration.json).
The five original schema findings are accurately resolved in code using archived
schema evidence. Six **new additive schema requirements remain unapplied**; do
not interpret the earlier five-findings report below as current or call the
restored database ready.

## Historical October 8 journey evidence

### Fresh final verification — 2026-10-12

The final post-fix run passed **291 tests in 41 isolated files**, **34 compiled
staging checks**, **18 missing-policy-fixture checks**, and **13 verifier /
deployment-safety checks**. `npm run check` and `npm run build` passed. Every
write-based test used a new guarded synthetic database; transport network
guards prevented live provider calls. Desktop **1280px** and mobile **390px**
customer create/edit/reload/media/PDF/access, mover/restricted-admin paths and
customer-decision/dispatch/booking journeys passed. The standalone compiled
login screenshot rendered correctly; it does not verify a signed-in page or
actual published origin.

Repeatable commands:

```sh
npm run check
npm run build
npm test
npm run test:staging
npm test -- --fixture-profile=missing-platform-roles server/platformAdmin.test.ts
node --test scripts/migration-verifier.test.mjs scripts/staging-safety.test.mjs
```

Current evidence:
[`../reports/release-blockers/verification.json`](../reports/release-blockers/verification.json)
and [`../reports/staging-smoke/result.json`](../reports/staging-smoke/result.json).
Initial test attempts exposed an outdated private-logging dependency harness and
two new fixture setup issues; they were corrected before this final all-green run.
No failed attempt is substituted for final passing proof.

### Historical evidence below

# Launch journey verification

Release candidate checked on 2026-10-08. **Local verification is not approval to publish, copy data, activate providers or transfer a domain.**

## Isolation and scope

`npm test` starts a fresh loopback PostgreSQL cluster and a separate synthetic
database for each test file. Its private manifest and database run marker are
checked before imports. No restored records, backup contents or workspace
credentials are used for writing tests. Migration mode stays true.

The browser journey uses actual React pages, Express routes, bcrypt password
checks and PostgreSQL sessions. It signs in through the ordinary login form.
There is no test login route, shipping authentication bypass, replacement
customer password or impersonation. Only OIDC discovery metadata and upstream
Anthropic/Google responses are controlled inside the isolated test process;
OAuth sign-in itself is not certified. Browser requests to external hosts are
blocked. The isolated route harness does not claim coverage of the production
server's rate limits, CSRF, HTTPS cookies or proxy behavior.

## Matrix

Desktop: **1280 × 900**. Mobile: **390 × 900**. “HTTP” means authenticated browser
request-context calls, not a rendered-page interaction. Assertions fail normally;
none are skipped or marked as expected failures.

Final results:

- `npm run check`: passed with strict checking retained.
- `npm run build`: passed; existing large-chunk and CommonJS `import.meta`
  warnings remain.
- `npm test`: **36 files / 275 tests passed**, zero failures, skips or todos.
- Missing-platform-role fixture: **18 tests passed**, with absent policies
  failing closed instead of receiving legacy grants.
- Read-only migration-verifier unit suite: **9 tests passed**.
- Existing application workflow restarted and served port 5000 cleanly.
- Browser checks assert no uncaught page errors. Synthetic confirmation
  screenshots are saved at
  `reports/launch-verification/customer-confirmed-1280.png` and
  `reports/launch-verification/customer-confirmed-390.png`; the mobile image was
  visually inspected. These are signed-in isolated-fixture evidence, not
  screenshots of restored customer accounts.

| Role / capability | Local evidence | Published or externally approved check still needed |
| --- | --- | --- |
| Customer sign-in and role separation | Ordinary login form, real session; customer cannot open mover/admin pages | Existing customer credentials, OAuth, secure cookies and proxy redirects |
| New quote | Full signed-in wizard, image inventory, date choice, services, notes, review, submission and database reload at both widths | Live address/routing provider, partner embed and published-origin behavior |
| Routing failure recovery | One controlled 503 leaves wizard on inventory; retry uses actual estimate route and controlled Routes response | Provider latency, quotas and real address coverage |
| Branch eligibility | Authenticated HTTP draft create, inbound-to-outbound edit, reload; full eligibility suite covers disabled directions, forged classification, context locks and canonical addresses | Selective staged policy/catalog reconciliation; no wholesale reseeding |
| Inventory editing | Browser quantity edit survives reload; add/update/delete are denied in sent, awaiting-decision, accepted-pending-payment and terminal commercial stages, including legacy labels that normalize to them | Published browser behavior and support procedure for reopening a reviewed quote |
| Financial field tampering | Ordinary quote PATCH denies price response, proposal amount, collection state, workflow mode and stage changes by owner | No real payment or bank-transfer verification authorized |
| Quote PDF | Real Spanish/English PDF generation; saved document download matches database bytes; another customer is denied | Published browser download/preview, migrated supporting files and storage permissions |
| Image/document/video/CSV uploads | Actual authenticated HTTP upload handlers, local image/video processing and controlled Sonnet 5.5 responses; image, text-document and video attachments feed the submitted inventory in the browser at both widths | Live multimodal provider behavior, production upload size/timeout behavior |
| Broken media | Corrupt image returns explicit `INVALID_IMAGE` without a provider call; processing suite covers corrupt PDF/Word/audio/video and cleanup | Published edge proxy and long-running upload recovery |
| Audio | Config reports unavailable; UI explains this; route returns `TRANSCRIPTION_NOT_CONFIGURED` | Managed transcription connection and explicit service approval; no personal OpenAI key requested |
| Customer offer acceptance | Browser acceptance; stale/duplicate decisions denied; canonical accepted-pending-booking-payment state | Live delivery of a fresh offer is not authorized |
| Mover | Real mover login, protected jobs page; partner acceptance through rendered UI; reload | Existing partner accounts, cross-origin cookie behavior |
| Restricted admin | Operations role plus explicit quote-management permission; quote module works, database/role management denied, Stripe remains migration-paused | Staged custom/legacy role-policy review and actual staff sign-in |
| Dispatch and booking | Admin assignment HTTP, mover acceptance UI, tentative resource holds until explicitly waived synthetic booking collection; then confirmed holds and `closed_won` | Any real charge, refund, live waiver or external payment validation |
| Concurrency and recovery | Isolated dispatch/service suites cover overlapping vehicles/crews, duplicate decisions, collection rejection/expiry, release and reallocation | Published multi-process worker behavior and owner-approved expiry-worker activation |
| Communications | Controlled Gmail/Twilio/CRM transport suites cover acceptance/failure; feature metadata and migration guards keep copied operations unavailable | Gmail send, WhatsApp sender/templates, CRM reconciliation, payment ownership and approvals |
| Layout/runtime | Desktop/mobile protected pages; inventory controls remain reachable; no uncaught browser exceptions asserted | Wider device/browser/accessibility sampling; published environment |

## Defects repaired during verification

- Fixed the email privacy regression fixture to call the real narrow delivery
  helper with its controlled client. The provider rejection is exercised again;
  sensitive-data assertions were not weakened.
- Reserved dashboard space below content so floating chat/mobile navigation do
  not obscure inventory controls, and allowed inventory header actions to wrap
  on mobile.
- Matched server inventory locks to the existing canonical commercial stages.
  Normalize legacy commercial labels too, while retaining special legacy locks.
  Browser-request assertions cover add, edit and delete denials and unchanged
  inventories for canonical stages and historical equivalents at both widths.
- Bounded generic owner quote edits to ordinary details/preferences. Financial
  responses, workflow mode/stage and collection state must go through their
  existing audited business actions.
- Showed customer confirmation for canonical `closed_won`, not just legacy
  status names. Existing acceptance, booking-container creation, tentative
  holds, collection gate and post-win operational handoff were preserved.

## Commands

```sh
npm run check
npm run build
npm test
npm test -- server/launchJourneys.integration.test.ts
npm test -- --fixture-profile=missing-platform-roles server/platformAdmin.test.ts
node --import tsx scripts/verify-migration.ts \
  --environment development --snapshot launch-candidate-2026-10-08
```

The browser suite requires the project's PostgreSQL tools, system Chromium,
FFmpeg and installed dependencies. It fails if tools or isolation checks are
missing; it never falls back to the workspace database.

## Read-only staged-data verification

The aggregate report is
[`../reports/launch-verification/migration.json`](../reports/launch-verification/migration.json).
It ran with a repeatable-read, read-only transaction that was rolled back.
It reports **`blocked-structure`**, **5 structural failures**, **94 code tables**
and **13 count differences** against 95 historical baseline counts.

Findings requiring staging review:

- Missing declared membership uniqueness for `(company_id, user_id)`,
  `(company_id, invited_email)` and `invitation_token_hash` in both customer and
  partner membership tables. Partial-index semantics must be reviewed, not
  blindly replaced.
- Quote `service_mode` nullability and service activity `created_at` SQL-type
  differences.
- Count changes include companies, memberships, role policies, one quote,
  sessions and telemetry. No differences were deleted, normalized, restored or
  accepted as disposable test data.
- No checked relationship had an orphan, and no installed constraint was
  reported unvalidated.
- The historical count file and encrypted archive metadata were available.
  This check did not decrypt/re-authenticate the archive or compare row contents
  against the current original site. Counts alone cannot approve synchronization.

## Release decision

The downstream staging-preparation work must retain migration safety and resolve
the existing data/role/service checklist. A published environment is still
required to verify HTTPS sessions, original/domain aliases, external provider
configuration, migrated supporting files, production schema/data and proxy
limits. Live messages, charges, copied CRM backlog, final data synchronization
and domain cutover remain **unapproved and untested here**.
