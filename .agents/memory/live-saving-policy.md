---
name: Live saving policy
description: Owner decision that the live platform's general DB connection saves normally; roles govern changes; migration mode is outbound-only.
---

The existing platform is the only production system (the original site is a
retired relic). Its general database connection saves normally. Roles,
permissions, ownership checks, audit history and offer/payment database guards
control who can change what — not a forced read-only connection.

**Why:** The owner explicitly decided this (Nov 2026) after read-only mode kept
blocking ordinary admin work (branches, settings, blog, fleet, documents,
checklists) and every feature needed its own writer exception. This supersedes
earlier memory rules to "keep the general connection read-only" and "never
relax migration safeguards".

**How to apply:** Keep `FRESH_LAUNCH_MODE` off and existing-platform account mode
on; do not enable fresh launch to get writes. `MIGRATION_MODE` still pauses
outgoing email/WhatsApp/payments/CRM/workers — lifting it is separately approved.
Startup must still not seed, reimport or migrate. Keep genuine 25006 error
mappings so real database outages are explained. Owner verifies by republishing
and clicking through the START_HERE checklist, never by queries.
