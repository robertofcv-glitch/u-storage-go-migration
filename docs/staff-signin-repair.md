# Restore production account access

## What was approved

Add the missing `existing_staff_signup_exemptions` table and preserve the 12
existing staff accounts' signup-policy eligibility. This does not grant roles,
reset passwords, disable Clerk verification, or change migration/outbound mode.
The preserved exemption skips only the newly introduced staff password-onboarding
requirement, not provider verification, active-session checks or authorization.

The production schema was inspected read-only. The new account readiness check
requires this table, but the published database does not contain it. That makes
authenticated API requests return `ACCOUNT_SCHEMA_NOT_READY` before account
loading. Clerk credentials do not need to be replaced.

## Next-publish repair (explicitly approved, narrowly gated)

The owner approved this specific production repair and subsequently requested
that the application be fixed without another manual SQL loop. The repair can
run on startup on the next owner-initiated publish, but only when:

- `NODE_ENV=production` and `CLERK_ACCOUNT_MODE=existing-platform`;
- fresh-launch mode is off;
- `STAFF_SIGNIN_REPAIR_APPROVAL` equals the exact SHA-256 digest of the reviewed
  root SQL file, `6f79e5ff48a9fc34ced1148865ac1740412905cd856eb602bab7b6bbf41c2560`;
- the only missing account-schema prerequisite is the staff-policy table;
- the SQL file still matches that digest and its locked 12-account cohort guard
  matches the database exactly.

This is not an automatic general migration or an outbound-activation flag.
Development/test startup cannot run it. The normal migration mode remains on.
A mismatch fails closed with safe production diagnostics. Once the table exists,
startup never re-snapshots new staff. The reviewed SQL is also included in the
server build. It never changes roles, passwords or existing business rows.

The production approval setting alone does not publish code or execute this
repair in the running older build. The owner must republish. Verify
`auth.schema_repair` completion followed by `auth.schema_checked` ready and
`auth.setup` ready after that publish, then verify real signed-in access.

## Alternative: owner SQL-console execution

1. Open Replit's Database pane and select **Production**, then the SQL console.
2. Open `staff-signin-repair.sql` in the file editor, copy its **entire contents**,
   paste into the production console, and run as one statement. Do not split it.
3. Run the read-only verification below. It must report `12` and `true`.
4. With the updated code, retry after 30 seconds: a failed readiness check can
   recover without restarting the process. The older published build still needs
   republishing because it captured readiness at startup. Running the development
   workflow alone does not restart production.
5. Reload the published site and retry account access. Do not create a replacement
   account or reset passwords just to work around this database problem.

```sql
SELECT count(*) AS preserved_staff,
       md5(coalesce(string_agg(user_id, ',' ORDER BY user_id), ''))
         = 'dfb5583e4bc93a1b43f63a9ecb9995e0' AS approved_cohort_matches
FROM public.existing_staff_signup_exemptions;
```

The repair is a single atomic PostgreSQL statement: any error rolls back the
table and its rows. It stops if the reviewed staff cohort changed, rather than
exempting additional accounts. It uses short lock/statement timeouts and does not
rewrite existing users, memberships or roles. A second execution makes no changes
if the table already exists: never resnapshot newly promoted staff.

If the guard fails, leave production unchanged and request a fresh read-only
review. If execution says the table exists but verification differs, do not
delete/recreate it. Stop for review. A SQL-console click alone is not proof of
success; verify the returned database result.

## Scope and remaining evidence

This repairs the sign-in prerequisite only. It does not apply unrelated quote,
payment or Toku migrations, authorize payment/refund operations, or publish the
app. The agent prepared and tested the repair, not executed it in production.
Real signed-in production access still needs verification after owner execution
or the approved startup repair on republishing.

## Safe troubleshooting

Production auth logs use authored, allowlisted fields:

- `auth.setup`: account mode and ready/not-ready result.
- `auth.schema_checked`: missing table/constraint component or per-table missing
  column count. No row values or arbitrary SQL are logged.
- `auth.schema_repair`: started/completed/failed/blocked, with safe error codes.
- `auth.access_blocked`: schema, provider session, verification, staff signup or
  account-review reason with the generated request reference and response status.
- `auth.identity_failed`: failed stage, bounded nested PostgreSQL error code or
  provider HTTP status, never provider bodies or thrown messages.
- `auth.identity_connected`: account bridge reached ready state for the identity
  endpoint; the existing HTTP log separately records its final response.

The error screen displays the server-generated support reference. Match it to
the `requestId` in production logs. Passwords, keys, email addresses, subjects,
cookies, bearer tokens, raw errors, SQL parameters and request bodies remain
excluded. Schema refreshes while blocked are throttled to once per 30 seconds,
with one shared in-flight check; readiness retries never run schema repairs.
