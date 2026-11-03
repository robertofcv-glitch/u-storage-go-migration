---
name: PostgreSQL fixture encoding
description: Unicode identity invariants require UTF-8 fixtures rather than initdb's no-locale encoding default.
---

Use UTF-8 database encoding when exercising Unicode identity normalization;
do not assume a no-locale PostgreSQL fixture uses the application's encoding.

**Why:** A no-locale fixture defaulted to SQL_ASCII and rejected Unicode SQL
escape literals before the tests could run, falsely resembling a schema error.
Plain ASCII test inputs would also miss nonbreaking/control-whitespace cases.

**How to apply:** Check fixture encoding when adding Unicode SQL expressions.
Do not convert, recreate or delete an existing application dataset merely to
make a test pass; keep disposable fixture initialization separate.
