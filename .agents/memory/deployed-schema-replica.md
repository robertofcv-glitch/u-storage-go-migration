---
name: Deployed schema replica checks
description: Why fixtures cannot reproduce a deployed "relation does not exist" read failure, how to prove the relation, and how reads should treat optional evidence stores.
---
Isolated fixtures create every table the ORM schema declares, so they stay green when a deployed database lacks a declared table. Do not assume the published or the main development database contains every declared table; check the intended target.

**Why:** a staff list failed in production because one unguarded read of an absent optional evidence table ran for every row, while every fixture suite passed.

**How to apply:**
- Prove the failing relation rather than guessing: compare declared table names with the target using a read-only catalogue check, then load a schema-only dump of the development database into a throwaway local cluster and run the real read there before and after the fix. No data is copied and nothing is written to a shared database.
- Before recommending Publish as a schema repair, confirm development itself has the table; Publish only carries what development has.
- Reads that accompany a core record must probe optional evidence stores and report them as unavailable, distinct from empty history. Core tables still fail loudly, and probes never authorize commands.
- Regression tests for this class must remove the absent tables from the fixture explicitly.

Optional runtime projections must not mean optional columns are omitted from the
managed schema source of truth.

**Why:** Detailed acquisition evidence was intentionally excluded from base
SELECT/INSERT projections for compatibility, but that also left it absent from
the schema used to prepare releases. A green current-schema fixture did not
prove the managed development or production column existed.

**How to apply:** Keep managed DDL declarations and runtime-safe projections
separate without duplicating base table definitions. Compare generated schema
output for unintended losses, and test both a missing optional column and the
prepared shape. Custom guard installation remains a separately approved release.
