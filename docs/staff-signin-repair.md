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

## Owner execution

1. Open Replit's Database pane and select **Production**, then the SQL console.
2. Open `staff-signin-repair.sql` in the file editor, copy its **entire contents**,
   paste into the production console, and run as one statement. Do not split it.
3. Run the read-only verification below. It must report `12` and `true`.
4. Republish the current app so startup reruns its account-schema readiness check.
   Running the development workflow alone does not restart production.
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
and republishing.
