---
name: Fresh launch policy
description: Existing-platform authentication repair versus separately approved clean-data launch.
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

For a quotes-only fresh start, prepare a backup before permanent removal and
preserve accounts, platform configuration, sample inventories and inventory
catalog items used to calculate inventories. The current production quotes are
test quotes; the user is preparing to go live.

**Why:** The user selected backed-up permanent quote removal rather than
archiving, then emphasized keeping sample inventories and catalog items:
“what i want to delete are the qutes”; “the current data is all test data of test uqotes.”

**How to apply:** Treat quote cleanup separately from full clean-launch import.
Preparation approval is not deletion approval; review the exact dependent
records and obtain explicit authorization before production execution.
Quote-specific entered inventory is distinct from the reusable sample inventories
and catalog; never interpret this cleanup as permission to remove the latter.
