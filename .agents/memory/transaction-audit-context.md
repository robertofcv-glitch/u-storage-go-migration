---
name: Transaction options and request audit context
description: Configure snapshot transaction characteristics before audit identity initialization queries.
---

Configure read-only/isolation options in the transaction's BEGIN command, not
with SET TRANSACTION inside its callback.

**Why:** Request audit identity initialization runs a SELECT immediately after
BEGIN. PostgreSQL rejects later isolation changes with SQLSTATE 25001 even
though that SELECT only sets transaction-local metadata. A standalone service
test without request context can therefore pass while authenticated reads fail.

**How to apply:** Use the database library's transaction options, preserve the
audit identity hook, and test affected readers under request audit context.
Verify actual transaction characteristics and pooled identity cleanup; retain
explicit unavailable responses when required evidence cannot be read.

Test repeated authorization failures beyond the pool's capacity and require
clean process shutdown, not only individual error responses.

**Why:** Rejecting from a database library's BEGIN interception can precede its
transaction cleanup boundary and leak clients. A few passing denial assertions
can conceal pool exhaustion on the next request.

**How to apply:** Keep audit authorization before business callbacks but inside
the library's cleanup boundary; include repeated denied commands in validation.
