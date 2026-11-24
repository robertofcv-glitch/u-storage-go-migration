---
name: Authorization recovery evidence
description: Distinguish manual recovery from independent live-policy recovery in browser tests.
---

Test explicit access retry separately from automatic live-policy refresh.
Reaching an allowed page after clicking Retry does not alone prove the manual
action caused recovery.

**Why:** A real policy stream can refresh identity and retire the recovery screen
while browser automation waits for its entrance animation. This can both mask
an untested retry and make a working button appear unavailable.

**How to apply:** Keep live-policy tests on the real stream. In a separate
manual-retry case, hold only that automatic test transport constant, verify the
explicit action, and retain the real identity hook, route guard and backend
authorization. Never disable automatic recovery in application code for a test.
