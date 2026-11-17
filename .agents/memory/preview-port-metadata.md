---
name: Preview port metadata
description: Keeping workflow port metadata consistent with validated application port mappings.
---

Align the existing application workflow's webview output and port 5000 before
restoring its validated port mappings.

**Why:** A correct TOML replacement alone can be overwritten by stale workflow
port metadata, routing the public preview to a non-HTTP development port.

**How to apply:** Reconfigure the existing workflow, not a duplicate. Restore
the approved mappings through validated replacement, then check both the file
and the proxied preview response. Preserve unrelated original port mappings.
