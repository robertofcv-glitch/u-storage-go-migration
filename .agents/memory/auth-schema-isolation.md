---
name: Authentication schema isolation
description: Keep optional feature rollouts from becoming platform-wide login prerequisites.
---

Separate the schema needed to verify/load an account from feature-specific
metadata. Align readiness with actual account query and insert projections;
ignoring a field in the readiness check alone is not compatibility.

**Why:** A personnel-link field added for partner operations was absent in
production and blocked unrelated staff and clients before provider validation.
An unrestricted ORM selection/default insertion would still reference the
missing feature field even after weakening the readiness check.

**How to apply:** Keep required identity, role, status and company-security checks
strict. Block uninstalled features locally, without inventing bindings or
privileges. Preserve account identities and diagnose missing dependencies using
allowlisted schema metadata rather than raw SQL errors.

Apply the same isolation to cross-company consistency reports: optional team
linkage must not become a prerequisite for reading existing membership evidence.

**Why:** Broad compatibility-membership selection made an unrelated read-only
admin report fail when the separately approved team linkage rollout was absent.

**How to apply:** Project only evidence actually used by the report. Keep
required-evidence failures explicit, retain authorization checks, and test both
healthy parity and genuine discrepancies on a schema without optional metadata.
