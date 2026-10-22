---
name: Dashboard navigation boundaries
description: Stable navigation must not become stale authorization or blanket form persistence.
---

Retain the dashboard shell for ordinary section/background updates, not as a
substitute for verified access. Account, impersonation and permission changes
must retire previous-context data and pending reads before rendering that context.
Company switches intentionally reset section-local forms; do not keep every page
mounted or persist unfinished customer forms as a navigation optimization.

**Why:** Fast transitions must not expose a previous company/account, hide a
revocation, bypass explicit identity recovery, or silently broaden launch safety
permissions. A page-cache optimization is not authorization evidence.

**How to apply:** Preserve the shell for routine navigation and language/badge
updates; scope/retire data separately at context changes. Test late responses and
actual DOM/focus retention, not only spinner speed or zero layout-shift scores.
