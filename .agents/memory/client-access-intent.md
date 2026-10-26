---
name: Client access intent
description: Product rationale for lightweight client access rather than profile-oriented onboarding.
---

The user expects client usage to be mostly one-off moves rather than building a profile, and wants to explore quick verification-code access alongside optional Google sign-in.

**Why:** The user said this will be “mostly a one off more than building a profile.”

**How to apply:** Favor move-focused access and minimal required onboarding when discussing client authentication. Email, SMS, and WhatsApp were alternatives to investigate, not an approved provider change or permission to weaken admin and partner authentication.

The owner chose managed Clerk email-code access after quote submission, with
optional Google, no required client password or profile setup, rather than a
custom account-free quote session.

**Why:** The owner selected “Clerk email code (recommended)” after being told that
verification creates or reuses a persistent identity.

**How to apply:** Allow submission before authentication. Describe later access
as a minimal persistent account, not “no account.” Preserve existing staff and
partner authentication; shared tenant signup changes require explicit review.

Lightweight access is only for clients. Partners and admins need full Clerk
account creation and sign-up.

**Why:** The user explicitly limited the optional-password approval to clients
and said partners and admins need full Clerk account creation and sign-up.

**How to apply:** Do not treat that approval as permission to relax shared
staff signup requirements. Distinguish the client-facing verification experience
from Clerk's persistent identity.

New partner and admin accounts must have a password plus full onboarding.
Existing staff accounts and sign-in methods must remain unchanged.

**Why:** The user selected “Password plus full onboarding” when asked what full
staff signup must require.

**How to apply:** Enforce this requirement on the server using provider evidence,
not UI routing or browser metadata. Client email verification must not implicitly
grant staff privileges.

Guests must be able to make another legitimate quote in the same session without
logging in. Protect quoting and metered AI from scraping/bot overuse, and offer
call/contact assistance when usage limits are reached.

**Why:** The user explicitly requested repeat guest quotes with abuse protection
and a human-contact option once limits are reached.

**How to apply:** Separate starting a fresh quote from resetting abuse allowances.
Preserve existing submissions and verified access. Any specific numerical limits
are implementation proposals, not an owner-confirmed permanent product rule.
