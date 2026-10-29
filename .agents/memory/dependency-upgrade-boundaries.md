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

Partial-update validation must preserve omission even when the create schema
has defaults.

**Why:** Zod's partial wrapper can still apply inner defaults; a metadata-only
document catalogue edit then reset required/review classification and other
unsupplied settings.

**How to apply:** Strip parsed defaults for keys not supplied by the caller,
or use a no-default update schema. Test omitted fields as well as explicit
changes after validation-library upgrades.
