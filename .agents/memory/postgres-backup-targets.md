---
name: PostgreSQL backup target verification
description: Connection-string handling differs between Node pg and libpq backup tools
---

Do not infer that a backup tool reached the same target merely because Node pg
connected successfully. For libpq tools, supply a connection string through the
explicit database argument rather than assuming a URI in PGDATABASE is expanded.
Keep the invocation and captured errors private; never print credentials.

**Why:** A Node pg connection succeeded while pg_dump using a URI only through
PGDATABASE failed with connection/password errors. The explicit database argument
worked. This was not a missing privilege or PostgreSQL version mismatch.

**How to apply:** Before a bounded development schema preparation, match a safe
database/schema fingerprint to the authorized target, verify the private backup
contains the intended table data, then proceed. Never retry a failed backup as
a schema write or substitute a different environment.
