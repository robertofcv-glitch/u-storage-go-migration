---
name: Safeguard readiness evidence
description: Separate guard installation from evidence-schema readiness and preserve installed wrappers in local rehearsals.
---

Passing a destructive-action guard fingerprint is not proof that the action can
inspect all mandatory financial/execution dependencies. Inspect those structures
separately on the actual target; absent evidence storage must never mean empty
evidence.

**Why:** Production passed correction, cleanup, role and history contracts while
mandatory evidence tables were absent. Fresh exported-schema fixtures hid that
rollout gap, and an older inspection incorrectly suggested reinstalling guards.

**How to apply:** Recheck current target catalogs before recommending a release
or installation. Prepare missing declared structures in managed development;
production schema remains owned by Publish. Guard installation and any later
irreversible per-record confirmation require separate authority.

An installed or partially installed contract must freeze historical fixture
guard replay, even when its fingerprint already fails.

**Why:** The isolated launch rehearsal replayed predecessor migrations after a
correction marker existed, replacing wrapped function bodies and invalidating
the installed contract. Readiness-only replay gating would worsen drift.

**How to apply:** Preserve installation evidence and refuse unexplained drift;
do not reset markers or automatically reapply older guard bodies. Local preview
readiness is independent of both managed development and production.

Readiness must be checked after startup has completed, not only before Publish.
Any approved change to a fingerprinted cleanup registry must preserve its
readiness contract atomically, without accepting unrelated changes.

**Why:** A startup installer added a retained binary-inventory relationship after
cleanup installation. The relationship was retention-only, but its changed
function fingerprint correctly kept deletion blocked.

**How to apply:** Inspect every startup writer of a fingerprinted function when
a contract passes before publication but fails afterward. Do not bypass the
check or replay the old installation package to make it pass.
