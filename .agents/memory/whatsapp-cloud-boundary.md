---
name: WhatsApp Cloud connection scope
description: Owner chose direct Meta Cloud API for the existing inbox with a separately approved send switch.
---
Marketing connected the WhatsApp number directly to Meta Cloud API, not
Twilio. Keep Twilio available as a separate provider, not an automatic
fallback. Receiving and the read-only connection check must work without
turning on replies. Initially only explicit inbox text replies within
Meta's customer service window are in scope.

**Why:** The owner wants to prove the connection before expanding
functionality and has not agreed with Marketing how charges will be paid.

**How to apply:** Keep Meta sending off by default and require separate owner
approval for outbound activation, production schema changes and publication.
Do not backfill without separate approval. Use the owner-specified Replit
Secrets for Meta credentials; never put them in logs or application settings.
