---
name: Partner vehicle size-fit policy
description: How oversized-item fit applies to partner capacity, intake and allocation; what blocks vs warns, and what is never re-judged.
---
A known misfit (no selected vehicle with confirmed sizes carries an item) blocks partner capacity matches and new vehicle selections. Unconfirmed truck sizes ("medidas sin confirmar") are a warning only. Already-saved validations, roster confirmation and dispatch proposals are never re-judged by size.

**Why:** the task required unknown sizes to be "not a pass or a fail" and no retroactive change to existing assignments. There is no override path, so a misfit is a hard block on new selections only.

**How to apply:** do not add the size check to allocation hash keys or confirm/dispatch paths. Partner capacity is vehicle-only by default (staffing is opt-in), so tests of staffed capacity must pass the staffing opt-in explicitly.
