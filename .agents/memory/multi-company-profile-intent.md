---
name: Multi-company profiles and picker intent
description: Mover membership enables Socio; accounts can join multiple client and Mover companies with separate dashboard selectors.
---

An account linked to a Mover company should have the Socio profile activated. Keep client companies and Mover companies distinct in the database. One account can be linked to more than one client company or Mover company.

**Why:** The user explicitly requested membership-based Socio activation and multiple company relationships.

**How to apply:** Treat eligible active memberships as profile-access evidence without granting platform administrator authority or creating another business. Keep per-company access distinct.

Provide a second company picker in the Mover management dashboard, separate from profile selection. On the client side, the picker toggles between Personal and linked client companies.

**Why:** The user explicitly selected the Mover management dashboard when asked whether “admin dashboard” meant Mover management or internal U-Storage administration.

**How to apply:** Reuse existing picker/context foundations; do not add the requested company picker to internal administration or mix client and operational company scopes.

Show these company pickers only when the user has an option to toggle, on both Mover and client dashboards.

**Why:** The user explicitly required conditional visibility for both dashboards.

**How to apply:** Require at least two eligible contexts: two Mover companies, or Personal plus at least one client company. Personal alone or a single Mover company has no interactive company picker.

Membership-derived Socio eligibility must remain distinct from an independently
granted onboarding/profile capability.

**Why:** Persisting a global grant merely because a relationship exists would
leave access behind after the last eligible membership disappears; deleting a
global grant on removal could instead destroy separately authorized onboarding.

**How to apply:** Derive relationship-backed profile access from current eligible
memberships, preserving explicit grants and explicit account/profile suspensions.

Company selection must be captured by each request, not treated as mutable
session-wide authority.

**Why:** Multiple tabs share a session. Changing one tab's company must never
redirect a late editor write or document navigation into another business.

**How to apply:** Keep explicit request scope authoritative and validate it
against live per-company membership. Session selection is compatibility state,
not permission to silently retarget a request or recover an invalid deep link.
