---
name: Browser map recovery
description: Browser credentials are separate from server Places; stalled script retries need distinct request identities.
---

Keep browser-map credential approval separate from the working server Places
credential and assistant Maps connector. Never substitute the server key when
the browser key is absent.

**Why:** Browser bundle variables expose their values to visitors; working
server search does not establish browser authorization.

**How to apply:** Request the owner's separate HTTP-referrer-restricted key
through Secrets and distinguish synthetic recovery checks from real rendering.

Removing a timed-out script element does not necessarily cancel its request.
Retrying the same script URL can join that pending request and stall again.

**Why:** A held-network browser fixture reproduced this during map recovery.

**How to apply:** Give retried provider scripts distinct supported callback
identities, keep late callbacks inert, and test recovery with the original
request still pending rather than only testing immediate network rejection.
