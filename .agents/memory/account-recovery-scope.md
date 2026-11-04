---
name: Account recovery scope
description: Recovery and code access must cover customer, Mover and administrator entry points without altering authority.
---

Password recovery and code sign-in apply to customers, Movers and administrators
through their respective login sections.

**Why:** The user explicitly required all three audiences, not a customer-only flow.

**How to apply:** Reuse the managed authentication flow, preserve the intended
workspace/invitation/quote destination, and derive permissions from the verified
account. Recovery and passwordless access never grant a new role or bypass MFA.
