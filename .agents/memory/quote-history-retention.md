---
name: Quote history retention
description: Eligible quote cleanup keeps activity/status history; owner-approved automatic startup install; no managed FK to the identity table; dev/prod schema parity for Publish.
---

Ordinary creation/submission/activity/status evidence is not a financial
commitment and must not become a blanket cleanup hold. Keep those history rows
and their original quote identity; a deleted root's ID must never be reusable
and new events must not attach to it.

**Why:** The owner requires preservation, not trigger bypasses, and chose
automatic installation that keeps history over manual approved rollouts.

**How to apply:**
- The safeguard installs itself at startup when missing. Do not reintroduce a
  manual-approval gate for it.
- History quote_id is a trigger-guarded soft reference. Never add a managed FK
  from history to the identity table: Publish validates dev→prod schema diffs
  before the new app runs, and an FK to a not-yet-populated table blocks Publish.
- Publish copies schema from the managed development database, not from the
  local launch preview the workflow uses. Any startup-installed table must also
  exist in managed development, or a later Publish proposes dropping it.
  The workspace app runs against the launch preview, so its startup install
  never touches managed dev. Parity was found missing (2026-11-06: Publish
  proposed dropping the table and re-adding FKs, which failed on retained
  orphan history). Restore it by running the same startup installer once
  against managed dev DATABASE_URL, then compare dev/prod catalogs read-only.
- Still: claim live recovery only after the owner republishes and an eligible
  deletion succeeds. Never use the incident quote as a diagnostic deletion.
