---
name: Client access intent
description: Product rationale for lightweight client access rather than profile-oriented onboarding.
---

The user expects client usage to be mostly one-off moves rather than building a profile, and wants to explore quick verification-code access alongside optional Google sign-in.

They also want to explore letting clients submit a quote first, then optionally create an account or return to check the quote through verification. Whether verification creates a minimal Clerk identity or a quote-only guest session is not yet decided.

**Why:** The user said this will be “mostly a one off more than building a profile.”

**How to apply:** Favor move-focused access and minimal required onboarding when discussing client authentication. Email, SMS, and WhatsApp were alternatives to investigate, not an approved provider change or permission to weaken admin and partner authentication.
