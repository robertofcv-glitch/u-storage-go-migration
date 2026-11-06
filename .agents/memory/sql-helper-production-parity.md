---
name: SQL helper production parity
description: Test fixtures install SQL functions that the live database may lack; Publish never installs functions or triggers.
---

Do not make a request path depend unconditionally on a SQL function or trigger
that only a migration file installs. The isolated test fixture installs the
current role-authority helper on every run, but the live database did not have
it, so superadmin quote deletion failed in production with SQLSTATE 42883
(HTTP 503) while every test passed.

**Why:** Publish diffs tables/columns only; functions, triggers and procedures
are never installed by it, and startup DDL is limited to separately approved
cases. A green fixture run therefore says nothing about live function presence.

**How to apply:** Check installation (to_regprocedure) and keep an equivalent
application-level check under row locks, or add an approved installer. Add a
test that renames the helper away to reproduce the live database. Unlisted
SQLSTATEs used to be dropped from logs; they are now logged as codes, so check
the code field first when a 503 appears.
