---
name: Fresh launch policy
description: Approved scope for a new launch without historical customers, quotes or partner operations.
---

Restore Clerk authentication on the existing production platform; do not require a separate workspace. Preserve existing data unless the user separately authorizes a reset or clean-data cutover. Earlier clean-launch preparation is separate from this authentication repair.

**Why:** The user corrected the separate-workspace approach: “just make the clerck authentification work with the produciton platfrom.” This supersedes the separate-workspace prerequisite, not the safeguards against unapproved data deletion.

**How to apply:** Distinguish in-place authentication readiness from clean-launch import readiness. Keep source backups intact and require explicit approval for schema/database changes, publishing, outbound activation and any later data/domain cutover.

Remove partner companies, fleets, crews and schedules from the launch dataset. Keep generic truck types and other reusable setup.

**Why:** The user explicitly chose to start partner onboarding from scratch.

**How to apply:** Do not retain an old partner account or company merely to satisfy references in otherwise preserved configuration.

Use managed Clerk authentication for fresh accounts and a provider-verified, designated initial super-admin identity.

**Why:** The user chose managed Clerk rather than further developing the legacy email/password system.

**How to apply:** A clean-launch identity store must exclude historical accounts. For in-place authentication repair, preserve historical records but never automatically inherit their privileges by email; use an explicitly reviewed trusted-provider binding policy. Do not infer the designated bootstrap identity from legacy seeds or grant admin access to the first arbitrary visitor.

The designated initial operator needs partner, admin and super-admin access in
development and on the first verified production sign-in.

**Why:** The user explicitly requested all three kinds of access for that operator.

**How to apply:** Use the exact designated address in the operator runbook, not a
remembered address. This access request does not authorize restoring historical
partner operations or bypassing partner business approval/onboarding.
