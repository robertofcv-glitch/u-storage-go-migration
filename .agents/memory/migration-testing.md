---
name: Safe migration testing
description: Why the imported site's development setup must stay isolated from live operations.
---

Keep the destination in safe migration-testing mode until a coordinated production cutover is explicitly approved. Restoring a snapshot and starting Preview does not authorize reconnecting outbound services or moving the live domain.

**Why:** The original site can continue receiving records after the export, and restored configuration can contain live service credentials. Running both sites' workers or outbound services can duplicate messages and processing.

**How to apply:** Preserve the original site, require final synchronization and role/service checks before cutover, and leave the deployment safety gate in place during setup. Follow the existing migration runbook rather than treating the restored snapshot as current production data.
