---
name: Provider transport evidence
description: Preserve safe transport evidence without mistaking elapsed time or provider credential rejection for session expiry.
---

Provider verification failures are availability failures unless returned session
evidence establishes invalidity. Provider HTTP 401/403 can reject backend
credentials; they do not prove the browser session expired. A roughly ten-second
duration does not establish a timeout.

**Why:** Historical account-access records identified the provider-session stage
but omitted the underlying error, so they could not establish the upstream
cause. The installed provider SDK replaced native fetch errors and discarded
their original transport cause.

**How to apply:** Keep unknown classifications explicit, retain safe original
status/code evidence, and distinguish synthetic reproductions from published
account recovery. Never print SDK messages or request objects.

Native HTTP diagnostics can run in an async context inherited from a reused
socket rather than the current request.

**Why:** A real SDK/local-upstream reset test did not associate the error with
the current read when attribution used only ambient async context.

**How to apply:** Associate transport requests with the bounded read when they
are created, then resolve errors through that association. Preserve concurrent
caller isolation; do not retain credential-bearing request contents.
