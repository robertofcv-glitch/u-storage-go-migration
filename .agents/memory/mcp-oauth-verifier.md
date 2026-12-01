---
name: MCP OAuth verifier ownership
description: Avoid breaking the maintained MCP SDK's locally validated authorization-code flow.
---

Keep PKCE validation ownership explicit when implementing the SDK OAuth provider.
The SDK's token handler normally verifies S256 itself and intentionally passes
an undefined verifier into the provider's code-exchange method afterward.
Do not interpret that omission as a failed PKCE check, and do not enable the
skip-local-validation flag unless another authoritative component validates PKCE.

**Why:** The provider interface allows a verifier argument but the actual token
handler only passes it when local validation was skipped. Requiring it after
successful SDK validation makes every valid exchange fail.

**How to apply:** Verify the installed SDK handler when upgrading, keep
code consumption, client/redirect/audience checks atomic in the provider, and test
wrong-verifier and successful exchange through the real HTTP token endpoint.
