---
name: Clerk reserved client access
description: Minimal passwordless client identities without weakening shared staff signup settings
---

Use Clerk's supported reserved, unverified email creation for the optional client
code-access route, followed by normal Clerk email-code sign-in. Do not mark the
address verified or assign local ownership before provider verification.

**Why:** Ordinary backend-created addresses are verified by default, while shared
password signup requirements must remain intact for new staff. Reserved addresses
were proven to remain unverified until actual code verification; this avoids
weakening tenant-wide signup settings or inventing passwords for clients.

**How to apply:** Explain that requesting a code creates a persistent minimal
Clerk identity, not account-free access. Preserve existing identities and require
the verified primary email plus the explicit new-submission claim boundary.
Check Development and Production provider settings separately; missing legacy
provider arrays are not proof that a configured social strategy is disabled.

The owner separately approved verified Google identities as sufficient staff
credentials without an additional password. Preserve tenant-wide password
signup configuration; do not confuse it with the application's staff credential
gate. See [Staff Google sign-in](staff-google-signin.md).
