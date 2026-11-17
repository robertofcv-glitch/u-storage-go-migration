---
name: Catalog dimension source marker
description: How suggested vs admin item/truck dimensions are protected across republishes and seeds.
---
Suggested category/truck dimensions fill a row only while its dimensions source marker is empty; any real admin edit (including clearing) marks it admin, and unchanged re-saves keep "suggested".

**Why:** owner never runs SQL and republishes repeatedly; values an admin entered or deliberately cleared must never be overwritten or refilled.

**How to apply:** any new seed/import/migration that touches dimensions must check the marker first; door sizes stay unsuggested to avoid over-restricting. Startup-installed columns must also be installed on managed dev so Publish diffs stay clean.
