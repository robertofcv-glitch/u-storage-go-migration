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
