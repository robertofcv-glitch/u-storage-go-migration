---
name: PostgreSQL permission array encoding
description: Explicit SQL array construction and authenticated-context sender regression requirements.
---

Do not interpolate a JavaScript array directly into a Drizzle SQL template and
append `::text[]`. Construct a parameterized `ARRAY[...]::text[]` (or use an
actual driver-bound array).

**Why:** Drizzle expands the interpolated array as a SQL list. Multiple
permissions become a record cast, which PostgreSQL rejects before dispatch.
Sender tests without the authenticated request context never exercised this
permission lease, while the separate invitation capability still worked.

**How to apply:** Exercise shared sending with installed authority helpers and
the real actor/selected-role/permission context. Cover one and multiple
permissions, plus denial and live revocation; a transport-only success is not
proof that authenticated dispatch can start.
