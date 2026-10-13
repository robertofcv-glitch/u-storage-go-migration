---
name: Clerk fixture boundaries
description: Keep synthetic Clerk tests isolated without mistaking them for real provider verification.
---
Use explicit test-only provider boundaries and keep Vite test caches separate
from the running preview.

**Why:** The Clerk SDK requires a branded auth handler and caches its client only
with configured credentials. A credential-free runner can silently mock a different
client instance; shared Vite caches can invalidate the preview's optimized modules.
These caused misleading auth/browser failures rather than application failures.

**How to apply:** Synthetic fixtures may use non-working synthetic SDK configuration,
never inherited real credentials. Prefer the installed SDK's current contract
over guessing its internals, isolate test optimizer output, and do not claim
mocked signup/revocation checks prove hosted verification or email recovery.
