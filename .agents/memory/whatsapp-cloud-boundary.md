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

The owner asked to prefer Replit-native connections and integrations where
they fit, instead of rebuilding equivalent capabilities. They showed the
WhatsApp Business connector enabled in Replit, which is not evidence that
the app receives signed callbacks or that the direct-runtime secrets exist.
**Why:** The existing inbox needs signed inbound and status callbacks plus
its own manual-reply authority. Connector enablement and app readiness are
separate evidence. **How to apply:** Verify those capabilities before changing
the approved direct transport; leave a merely enabled connector untouched.

Keep the bounded connection check diagnostic rather than making its
process-local cache a sending prerequisite. **Why:** Autoscaling can serve
the inbox on a different instance from the one that checked Meta.
**How to apply:** Authorize replies with the durable provider binding,
explicit switch, global hold, and trusted inbound window at dispatch.
