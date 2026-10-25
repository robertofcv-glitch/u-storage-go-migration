---
name: Dependency upgrade boundaries
description: Preserve real compatibility and validation protections when clearing dependency advisories.
---

Do not restore legacy Zod imports to work around migration errors, or weaken
customer-ownership/staffing guards to make an old journey fixture pass during
dependency maintenance.

**Why:** A package-version audit cannot establish which validation API is used,
and a successful paid booking does not authorize a prospect to acknowledge
terms or prove that an unstaffed vehicle is ready. These are separate product
boundaries, not dependency compatibility concessions.

**How to apply:** Migrate the actual callers and resolver types; use realistic
document, workbook and compiled-server checks. Keep unrelated fixture failures
explicit. See `docs/dependency-security.md` for compatibility rationale.
