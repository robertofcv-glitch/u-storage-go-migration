---
name: Client access intent
description: Product rationale for lightweight client access rather than profile-oriented onboarding.
---

The user expects client usage to be mostly one-off moves rather than building a profile, and wants to explore quick verification-code access alongside optional Google sign-in.

Clients should be able to submit a quote first and optionally verify to return later. The user selected Clerk email codes with optional Google, with a minimal identity behind the scenes and no required password or profile setup; do not build the custom account-free OTP alternative.

**Why:** The user said this will be “mostly a one off more than building a profile.”

**How to apply:** Favor move-focused access and minimal required onboarding using the selected Clerk email-code and optional Google approach. SMS and WhatsApp were alternatives to investigate, not an approved provider change or permission to weaken admin and partner authentication.
