---
name: SQL helper production parity
description: Test fixtures install SQL functions that the live database may lack; Publish never installs functions or triggers.
---

Do not make a request path depend unconditionally on a SQL function or trigger
that only a migration file installs. The isolated test fixture installs the
current role-authority helper on every run, but the live database did not have
it, so superadmin quote deletion and every staff save on the general pool
failed in production with SQLSTATE 42883 while every test passed. The owner
asked to restore saves; the route's current-role check now authorizes alone
when the helper is absent (as before the helper existed).

**Why:** Publish diffs tables/columns only; functions, triggers and procedures
are never installed by it, and startup DDL is limited to separately approved
cases. A green fixture run therefore says nothing about live function presence.

**How to apply:** Check installation (to_regprocedure) and keep an equivalent
application-level check under row locks, or add an approved installer. Add a
test that renames the helper away to reproduce the live database. Unlisted
SQLSTATEs used to be dropped from logs; they are now logged as codes, so check
the code field first when a 503 appears.

Schema-export fixtures can also conceal an unapplied additive table rollout.
Do not infer that a restored development target has every table merely because
an authenticated integration test passes.

**Why:** Fully provisioned fixtures and the restored application's schema can
differ even when both use the same schema source.

**How to apply:** Inspect only schema capabilities on the intended target,
reproduce the missing capability in isolation, and use the reviewed development
migration path. Keep production rollout and startup DDL separately bounded.

Task-local preparation is not proof of main-development preparation after merge.

**Why:** A task reported applying an additive contact migration, but both main
development and production still lacked it; Publish correctly offered no diff
until main development was prepared.

**How to apply:** Verify main-development schema readiness before recommending
Publish as the repair. A merged migration file alone cannot establish parity.
