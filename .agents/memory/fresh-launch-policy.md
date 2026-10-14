---
name: Fresh launch policy
description: Approved scope for a new launch without historical customers, quotes or partner operations.
---

Prepare the clean launch in a separate workspace with its own empty database; do not replace this project's existing production data, clean the restored workspace database or change the original live site. Include reusable catalog, inventory, pricing, content and platform configuration, but exclude old users, quotes, customer history and queued operations.

**Why:** The user wants the published app to start “from scratch” and explicitly selected a separate clean workspace rather than replacing the current deployment's data after backup. This supersedes the earlier intention to copy historical customer records into the destination production database.

**How to apply:** Review a complete keep/exclude/transform manifest, including mixed tables and non-database storage. Keep source backups intact and require separate approval for production initialization, publishing, outbound activation and domain cutover.

Remove partner companies, fleets, crews and schedules from the launch dataset. Keep generic truck types and other reusable setup.

**Why:** The user explicitly chose to start partner onboarding from scratch.

**How to apply:** Do not retain an old partner account or company merely to satisfy references in otherwise preserved configuration.

Use managed Clerk authentication for fresh accounts and a provider-verified, designated initial super-admin identity.

**Why:** The user chose managed Clerk rather than further developing the legacy email/password system.

**How to apply:** Historical accounts must not enter the fresh production identity store. Read the task plan for the designated bootstrap identity; do not infer it from legacy seed accounts or grant admin access to the first arbitrary visitor.

The designated initial operator needs partner, admin and super-admin access in
development and on the first verified production sign-in.

**Why:** The user explicitly requested all three kinds of access for that operator.

**How to apply:** Use the exact designated address in the operator runbook, not a
remembered address. This access request does not authorize restoring historical
partner operations or bypassing partner business approval/onboarding.
