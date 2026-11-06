---
name: Quote history retention
description: Eligible permanent cleanup retains ordinary activity/status in place; schema rollout must preserve original identities and precede published recovery claims.
---

Ordinary creation/submission/activity/status evidence is not itself a financial
commitment and must not become a blanket permanent-cleanup hold. Preserve those
history rows and their original quote identity; deleting a root must never make
its ID reusable or allow new events to attach to the retained deleted identity.

**Why:** The cleanup planner's owned-history deletes contradicted commercial
append-only triggers. Merely skipping child DELETEs still conflicts with the
old root foreign keys/cascade. The owner explicitly requires preservation, not
trigger bypasses or another generic hold.

**How to apply:** Keep root eligibility separate from ordinary history. Stage
identity coverage and custom insert/immutability guards before retargeting
managed foreign keys. Publish does not populate identity rows or propagate
custom guard objects. Rehearse old, intermediate and final schemas; obtain
separate target-specific installation approval and actual owner-confirmed
published cleanup before saying the live issue is fixed. Do not use the
incident quote as a diagnostic deletion.
