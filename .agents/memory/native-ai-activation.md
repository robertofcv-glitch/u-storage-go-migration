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

Before concluding that activation requires support, check whether the project is
in an organization whose native AI access is disabled.

**Why:** The full official AI Integrations guide documents an organization-settings
switch for Pro/Enterprise, disabled by default. Earlier narrow documentation-search
summaries described only the approval dialog and omitted this possible setup path.

**How to apply:** Verify personal versus organization workspace with the user;
do not assume their plan or permissions. For an applicable organization, direct
its admin to Organization settings → Replit AI Integrations and verify live
configuration afterward. Recheck current official documentation before relying
on plan-specific behavior.

This app is in an organization workspace.

**Why:** The user explicitly confirmed its workspace type.

**How to apply:** Include the organization's native AI access policy in activation
checks. Organization membership alone does not establish the plan, admin role,
or whether the access switch is currently enabled.

Workspace/provider permission switches do not establish app-level provisioning.

**Why:** The user's settings screenshot showed workspace access, OpenAI, and
Anthropic enabled, while the restarted application's real upload endpoint still
reported missing managed configuration.

**How to apply:** Check permissions and app credential presence separately.
Do not repeatedly tell the user to enable switches already shown as enabled.

Keep metered live diagnostic requests explicit and separate from ordinary
credential-readiness checks.

**Why:** Automatic dashboard polling would incur AI usage charges. Reinterpreting
readiness as live proof would also block ordinary upload processing until an admin
had run a diagnostic. A fallback response must not certify a different provider.

**How to apply:** Preserve readiness semantics for preflight, expose independent
live proof for the UI, expire that proof, and avoid provider calls from metadata
polling. Show unavailable/unknown rather than stale green after status errors.
