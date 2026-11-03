# Account email uniqueness and David Balderas review

## Evidence and limits

The affected pair is **not identified**. No account repair is authorized by this
change.

- Deployment metadata identifies the published target as `https://u-storage-go.com.mx`
  (also `https://u-storage-go-V2.replit.app`), with a successful current build.
  This does **not** identify the screenshot's serving version or database.
- The production read-only query was refused because this task session has no
  authenticated production-database access. No production account, provider
  mapping, prospect, role, index or commercial-history evidence was obtained.
- A bounded read-only lookup in the workspace development database, matching
  full/first/last names for David Balderas and account/prospect emails containing
  “balderas”, returned no rows. That search cannot substitute for the unknown
  exact screenshot email. A read-only catalog inspection found only the primary
  key and raw, case-sensitive `users_email_unique` index. The ordinary
  `lower(trim(email))` collision census found zero groups in that database.
- The normal application preview is a separately prepared loopback dataset, not
  proof of production contents. A separate bounded **read-only** lookup of that
  serving loopback dataset also found zero David/Balderas candidates; its only
  account-email index is raw `users_email_unique`. Its encoding is SQL_ASCII, so
  the reviewed UTF-8 schema migration must **not** be installed there without
  separately preparing a compatible target. The production query failure was
  not bypassed using another connection or provider credentials.

Consequently both local IDs, exact stored/displayed emails, provider subjects,
prospect states, role grants, memberships and linked history for David remain
unavailable. The client-only record must **not** be assumed to be a duplicate
account or disposable prospect. A registered staff account and a null-account-
email review contact are a possible legitimate pair, not a diagnosis.

## Safe correction recommendation for the reported pair

**Current recommendation: preserve both records and all access/history.**
Do not choose a canonical record based on its displayed name/email, its role
count, or the fact that one is client-only.

An authorized operator must first verify the exact serving target/version,
obtain the two local IDs from the directory, and collect a read-only evidence
packet in a private operator channel:

1. For each ID: raw email (including byte/whitespace differences), displayed
   trimmed email, normalized key, active status, password-presence flag (never
   the password), and legacy user type.
2. `auth_identities`: provider subject, local ID and initial verified email.
   Confirm the corresponding active identity in the correct provider tenant
   read-only. An intake email is not provider evidence.
3. `client_prospects`: source, state, intake email/phone and claim timestamp.
   Missing lifecycle metadata is unknown/review, not proof of claimability.
4. Active and inactive `user_roles`, `admin_permissions`, initial-admin claims,
   company ownership, canonical/compatibility memberships, Mover ownership,
   personnel member/account bindings, invitations and access requests.
5. All direct foreign-key references to either user (inventory query below),
   plus soft references such as activity actor/entity IDs, quote creator,
   assisted employee, lead customer, owner-at-send/confirmation, prospect links,
   payments/financial attribution and deletion ledgers. Quote contact fields
   remain descriptive; they must not authorize transferring quote ownership.

Only then:

- **One mapped account plus an independent review contact:** keep login and all
  roles on the mapped ID; retain the contact and quote association as review.
  The directory labels distinguish them without a merge.
- **One mapped account plus another actual account-email collision:** preserve
  the mapped identity and every grant/relationship. Prepare an explicit,
  target-specific proposal listing both IDs, before/after relationship counts,
  login impact, financial/commercial impact and any proposed email correction.
  Obtain owner approval for the exact changes before executing anything.
- **Two provider-bound accounts, ambiguous mapping or privileged history on
  either ID:** stop for identity/security review. No automatic relinking,
  rewriting, role transfer or deletion is safe.

No SQL repair, provider mutation, email rewrite, historical reassignment,
deletion, outbound message or publication was executed here.

## Read-only operator queries

Use only an authorized connection to the confirmed serving target, preferably a
read-only transaction with a short statement timeout. Do not paste result rows
into Git or public logs. Bind `$1` to the two confirmed local IDs (`text[]`).

```sql
SELECT u.id, u.email AS stored_account_email,
       encode(convert_to(u.email, 'UTF8'), 'hex') AS stored_email_utf8_hex,
       u.full_name, u.first_name, u.last_name, u.user_type, u.is_active,
       (u.password IS NOT NULL) AS has_password,
       a.subject, a.initial_verified_email,
       p.source, p.state, p.email AS intake_email, p.claimed_at
FROM users u
LEFT JOIN auth_identities a ON a.user_id = u.id
LEFT JOIN client_prospects p ON p.user_id = u.id
WHERE u.id = ANY($1::text[])
ORDER BY u.id;

SELECT indexname, indexdef FROM pg_indexes
WHERE schemaname = 'public' AND tablename = 'users';

SELECT ns.nspname AS source_schema, rel.relname AS source_table,
       c.conname, pg_get_constraintdef(c.oid) AS relationship
FROM pg_constraint c
JOIN pg_class rel ON rel.oid = c.conrelid
JOIN pg_namespace ns ON ns.oid = rel.relnamespace
WHERE c.contype = 'f' AND c.confrelid = 'public.users'::regclass
ORDER BY ns.nspname, rel.relname, c.conname;
```

Check table/column availability before querying optional metadata. Inventory
every discovered reference read-only for the two IDs, including composite FKs;
do not turn this catalog query into a generic write/merge tool.

For the exact normalized collision census, use the whitespace set in
`shared/accountEmail.ts` / the reviewed migration (not plain SQL `trim`, which
only removes spaces by default). Return normalized key and **all** local IDs,
never a single arbitrary “winner”.

## Write-path audit and safeguards

- New/edited account addresses support printable ASCII after surrounding
  whitespace removal. Internationalized contact metadata is retained for review,
  not converted to a new account email. Unsupported account writes receive
  `ACCOUNT_EMAIL_UNSUPPORTED` / HTTP 400; a new provider binding requiring such
  an address receives identity review, while existing subject-bound sign-ins
  remain usable without rewriting historical account emails.
- Database lowercase comparison explicitly uses C collation. This is necessary
  because JavaScript Unicode lowercase and database-locale lowercase differ
  (including accented letters and Turkish I). The supported-character CHECK and
  index together enforce the same account policy across database locales.
- Unsupported historical account emails are included in application collision
  checks and directory diagnostics using JavaScript normalization. For example,
  the Kelvin sign can lowercase to ASCII k; it must not disappear from review.
- `storage.createUser`, `updateUser`, `upsertUser` and the generic database
  browser's user insert/update share normalized collision checks and a common
  transactional email lock. They never resolve a conflict by returning or
  linking the other account. Clear conflicts carry HTTP 409 /
  `ACCOUNT_EMAIL_CONFLICT`.
- Clerk provisioning and prospect capture share that lock and normalization.
  Clerk retains provider-subject authority, its existing narrow unclaimed-
  prospect claim rules and its review-required refusal for historical
  collisions. Index conflicts during provisioning become link-review
  responses, not silent linking.
- The regular admin account editor still refuses sign-in email changes and
  requires the verified provider flow. Retired password/signup routes remain
  retired. Seeding remains disabled by existing migration controls.
- Role-management services update grants on the selected local ID; they do not
  create another user when client and staff functions coexist.
- Direct SQL/ORM writes are protected by the expression unique index once the
  separately approved schema rollout is installed. The index covers inactive
  accounts too, permits multiple null emails, and never rewrites stored values.
- Directory identity states derive from local provider mapping and explicit
  prospect lifecycle evidence. Each ID remains visible with its own roles and
  relationships. Intake contact email is labeled separately, never substituted
  for an account email. Legacy normalized collisions are flagged for review.
- Missing optional prospect metadata is not an authentication prerequisite.

## Schema rollout boundary

`migrations/0074_account_email_uniqueness.sql` is a **prepared** transactional
schema migration, not a startup/deploy hook. It locks writes during its
collision preflight and index installation, refuses unsupported historical
account addresses or any normalized collision without modifying data, and
fails/rolls back if CHECK/index creation fails.
It expects a UTF-8 PostgreSQL database. The ORM schema contains the same index
expression so fresh schemas/exported fixtures retain the invariant.

No restored source or production migration was applied. Production schema
application/publication needs separate approval through the project's reviewed
release process. Do not resolve a refused installation by deleting rows,
dropping raw uniqueness or normalizing historical emails in place. Existing
collisions must be individually reviewed first. Until index rollout, cooperating
application writers serialize; arbitrary old/direct SQL writers are **not**
claimed to have database-enforced normalized uniqueness.

## Regression packet

Run with the credential-free, disposable PostgreSQL runner:

```sh
node scripts/run-isolated-tests.mjs \
  server/accountEmail.integration.test.ts server/clerkIdentity.test.ts \
  server/clientProspects.integration.test.ts \
  server/organizationManagement.integration.test.ts \
  server/accountIdentity.integration.test.ts
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs \
  server/organizationManagement.browser.test.ts \
  server/accountIdentity.browser.test.ts server/clientProspects.browser.test.ts
npm run check
```

Historical-ambiguity fixtures deliberately remove only their synthetic index
to model pre-rollout data. Dedicated tests cover the installed database index,
Unicode/control whitespace, simultaneous inserts/edits, app-only serialization
before rollout, migration refusal and retry, multi-role display, staff-contact
intake, safe claiming, directory labels and sign-ins without prospect metadata.
Provider behavior is synthetic/local; tests do not send real email, call Clerk
or change production.
