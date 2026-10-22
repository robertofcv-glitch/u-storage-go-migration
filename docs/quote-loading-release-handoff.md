# Quote-loading compatibility release handoff

## Evidence and limits

The supplied October 22, 2026 production evidence reports admin quote-list 503s
with PostgreSQL `42703`, plus two missing quote columns and blocked startup repair.
The reviewed model included `storage_existing_area_m2` and
`storage_existing_height_m` in every full quote selection and saving-readiness
inspection. Their own rollout documentation requires separate approval.
These are the strong two-column hypothesis, **not confirmed live identifiers**:
the read-only production metadata request in this workspace was denied because
production database access requires an authenticated user. No customer data or
connection credentials were read.

The exact mismatch was reproduced in disposable PostgreSQL by installing then
dropping only these two columns. Authenticated fixture admin lists, details,
draft creation/resume and ordinary edits succeed; capture readiness and the
scoped public capture/submission flow work without optional columns. Complete
schema tests retain real decimal persistence, validation, clearing, and assisted
finalization. Required-column failure and commercial evidence compatibility
remain separately tested. Reads do not change saved quote rows.

## Safe repair

Optional measurements are no longer part of base ORM SELECT, INSERT defaults,
RETURNING, or required-schema inspection. Explicit detail/resume metadata reads
check both columns; when unavailable they report availability false and omit
measurement values. Measurement persistence uses an explicit update inside the
existing quote transaction. Positive input with unavailable schema fails with
503 `STORAGE_MEASUREMENTS_UNAVAILABLE`, without saving the other edited fields.
Null resets do not require nonexistent columns. No blanket database exception
fallback is used.

This is a code-only compatibility repair, not storage-feature activation.
Do not run 0023, broad ORM pushes, commercial/finance migrations, data copies,
cleanup, or production restarts as part of it. In particular, do not let a broad
schema diff remove optional columns if already installed: the reviewed optional
migration remains their authority, outside the base ORM table.

Existing-platform account mode, migration mode, general read-only protection,
request-scoped quote writer, saving approval digest, ownership/role checks,
commercial evidence rules, payments and outbound restrictions are unchanged.
Missing measurement schema is not a new reason to authorize startup DDL.

## Checks requiring separate approval and real production evidence

No publish or production recovery is claimed. Before an approved release:

1. An authorized operator should inspect only `information_schema.columns` for
   `public.quotes`, checking the two optional identifiers above and any actual
   missing mandatory identifiers. Do not log SQL errors, connection strings,
   quote payloads, or customer values. A two-column count alone is insufficient
   to prove which columns are missing.
2. Review the code-only release against the existing-platform, read-only
   deployment; retain all current launch/migration/outbound/finance settings.
   Do not approve unrelated schema changes in any release diff.
3. After an explicitly approved publish, inspect authored startup events:
   `quote.schema_checked` should report `ready` with the existing saving approval
   and mandatory schema intact. Optional absence alone must not log a two-column
   required-schema repair block. Other mandatory gaps must still block.
4. With a real authorized admin session, verify `/api/admin/quotes` returns 200
   and existing quote rows, and open existing details. Verify customer links,
   inventory quantities, commercial stages, and explicit unavailable commercial
   evidence where applicable. Do not interpret missing evidence as sent or paid.
   Confirm forbidden/unauthenticated users still cannot read admin quotes.
5. Resume an assisted draft without changing it. Absent optional schema must be
   marked unavailable, not represented as saved measurements. With separately
   approved test edits, measurement attempts must fail explicitly and must not
   modify the draft; ordinary edits remain subject to existing write safeguards.
6. Only after a **separately approved saving check**, submit a designated test
   quote through the normal capture path and verify its inventory and contact
   association. Do not enable payment, outbound delivery or general writes.

Enabling persisted measurements remains the separate existing storage-rollout
work item. Isolated Clerk fixtures are not evidence of a real signed-in
production session.
