---
name: Native AI activation
description: Avoid confusing missing native AI activation controls with connector availability or account restrictions.
---

Do not treat an empty connector-catalog search as proof that Replit-managed AI
Integrations are unavailable or that the user must contact support.

**Why:** Replit documents an Agent-triggered native approval flow. Connector
discovery returned no providers here, but that did not explain why the native
approval dialog was absent. Repeated requests to approve a nonexistent dialog
and categorical support instructions did not resolve activation.

**How to apply:** Separate runtime configuration status from provisioning-tool
availability. Report missing controls as a limitation of the current session;
do not invent account, plan, or permission causes. Do not ask the user to repeat
their already-clear choice of Replit-managed Anthropic/OpenAI or supply personal keys.
