# Restore the public quote builder

> **Current rollout:** The later prospect-capture dependency gap is covered by
> [the prospect compatibility checklist](quote-saving-prospect-rollout.md).
> The bounded legacy startup payload described below does **not** install those
> dependencies and must not be expanded to do so. A ready preview is not evidence
> that the managed development or production database has the same schema.

## Evidence and approved scope

The owner approved preparing this repair after production contact-step saves
returned HTTP 503. Read-only inspection found eight missing `quotes` columns and
no guest-submission or quote-access rate-limit tables. The existing account
repair has completed; it does not cover this separate quote schema.

The application pool intentionally remains read-only during migration. Fixing
schema alone would therefore leave quote creation and submission blocked.

## Next owner-initiated publish

`QUOTE_SAVING_REPAIR_APPROVAL` in **production** must equal the SHA-256 digest of
the reviewed `quote-saving-repair.sql`:

`6e9e617729d64ab8acbc978fecd743de427b4e9e593face103a020b4b54988b5`

With `CLERK_ACCOUNT_MODE=existing-platform` and fresh-launch mode off, startup:

1. Inspects all ORM-required quote columns and the two submission/access tables.
2. Refuses unrecognized missing base columns or partially defined support tables.
3. In production only, checks the exact SQL digest and executes the additive
   repair as one atomic statement, with short lock/statement timeouts.
4. Rechecks readiness before enabling request-scoped quote writes.

Development startup cannot apply this production repair. The SQL is copied into
the server build. No manual SQL-console action is required for this path.

## What changes, and what does not

- Adds eight compatibility columns and the two previously absent support tables.
- Does not classify historical commercial stages or modify quote statuses,
  ownership, contact information, inventory or amounts. Existing version values
  remain unchanged; the new commercial version defaults to zero.
- Does not apply the rest of the commercial, final-offer, finance or Toku
  migrations, replace triggers, delete data, send anything, or charge anyone.
- Keeps `MIGRATION_MODE` and all existing outbound/worker guards unchanged.
- Keeps the general database connection read-only.
- Only public draft saving, quote estimation, submission/linking and quote
  access preparation/claim POST requests can use the dedicated quote writer.
  Authentication, ownership, session-proof, eligibility and migration checks
  still run. Administrative and financial endpoints get no new write access.
- A completed/disconnected response revokes the scope, including for detached
  tasks inheriting that request's async context.

Removing the approval flag and restarting/re-publishing disables this scoped
write permission. It does not remove the new schema or delete any saved data.

Retained assisted-draft discard has a separate, exact-route write scope and
independent operation approval. It is intentionally **not** part of the
quote-saving matcher: neither this repair's approval nor its schema activation
authorizes discard or installs its guards. Conversely, discard approval cannot
enable quote creation, edit, resume, finalize, payments, workers or other admin
writes. See [assisted-draft discard](assisted-draft-discard.md) for read-only
inspection, the two narrow manually approved migrations, and operation activation.

## Verification and diagnostics

Expected startup logs: `quote.schema_repair` started/completed when needed,
then `quote.schema_checked` ready. An already-repaired schema only logs ready.
Unknown drift or missing approval fails closed.

`quote.persistence_failed` distinguishes readiness, draft locking/lookup/save,
submission and claiming. Logs include generated request references and bounded
database error codes, never customer fields, session secrets, SQL parameters or
provider payloads. Save errors display the request reference in the form and
keep entered contact information available for retry.

Isolated tests simulate production schema drift and a genuinely read-only
general pool; check preservation, approval gating, idempotency, contact saving,
guest submission/receipt and blocked unrelated writes. They do not write to
production or the restored development dataset.

After the owner publishes, check the startup logs and perform a real guest and
signed-in quote journey. Test-provider fixtures are not evidence that real
Clerk inbox verification or signed-in production UI has been verified.
