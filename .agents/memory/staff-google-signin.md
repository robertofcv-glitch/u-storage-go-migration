---
name: Staff Google sign-in
description: Owner-approved Google credentials for staff without an extra password or required profile-settings detour.
---

Accept verified Google sign-in for staff without requiring a separate password.
Keep staff onboarding, approval and role authorization independent from that
credential check. Do not route a qualifying Google user to the generic Clerk
profile page as a required sign-in step.

**Why:** The owner explicitly selected “Accept Google sign-in for staff” after
the app blocked a Google-registered staff account on its separate-password rule.

**How to apply:** Use backend provider evidence tied to the mapped identity and
verified primary email. Google identity verification must match that address;
browser metadata or an email-code-only account cannot establish eligibility.
Preserve existing staff exemptions and password-based access. This changes the
application's staff credential gate, not tenant-wide password signup settings,
bootstrap grants, staff approval, or partner operating permissions.
