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

Credential-free anonymous compiled fixtures still need nonworking synthetic
Clerk configuration; never remove authentication to make startup checks pass.

**Why:** Native middleware validates configuration before sign-in. A provider
migration can also make a legacy discovery-request assertion reject correct
no-network startup.

**How to apply:** Keep the real middleware and synthetic-only credentials in
fixtures, and update network expectations when changing providers. No old-provider
request is not an error when that provider has intentionally been removed.
