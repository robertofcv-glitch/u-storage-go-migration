---
name: Clara recovery policy
description: When metered inventory recovery is justified and how recovered mutations must stay coherent.
---

Treat empty additions as a valid conversational result. Recovery needs evidence of a concrete missing addition, not furniture keywords or generic completion words. Apply a recovered reply as one whole transaction; never combine its message or additions with stale removals.

**Why:** Synthetic live conversations had correct inventories but misleading addition-failure warnings on duplicate confirmations, removals, clarification and negative quantity rejection. Keyword-only recovery caused unnecessary metered requests. Mixing recovered prose with original mutations can also contradict the final inventory.

**How to apply:** For future Clara changes, verify both inventory outcomes and actual provider transport call counts with controlled responses. Valid no-change replies should use one request. Failed recovery must not retain an ungrounded success claim; reply-quality failures must count separately from—and fail alongside—quantity checks.
