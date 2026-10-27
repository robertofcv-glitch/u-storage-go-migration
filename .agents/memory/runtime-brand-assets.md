---
name: Runtime brand asset preservation
description: Successful generated builds can hide missing source assets in checkpoints.
---

Verify that required runtime brand assets are tracked in the source tree, not
only present in generated build output.

**Why:** Legacy broad brand-directory ignores also matched nested runtime assets.
A successful build contained a reverse logo and QR truck image even when their
source files were absent from the checkpoint. Build success therefore did not
prove those images would survive a merge or fresh checkout.

**How to apply:** Preserve exact historical asset bytes and explicitly retain
required runtime files in Git. Check source presence, the actual asset URLs and
the final deletion list; do not regenerate brand artwork to repair tracking.
An unanchored brand directory rule also ignores the application's nested runtime
assets. Keep narrowly scoped runtime exceptions, including their parent
directories, rather than exposing unrelated ignored authoring and runtime trees.

For a clean baseline comparison, check runtime brand components and PDF fonts
before interpreting import or font-loading failures as behavior regressions.
An archive of tracked files alone can omit these legacy runtime prerequisites.
