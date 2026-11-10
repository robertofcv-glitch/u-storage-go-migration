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

Resource deep links should restore their saved selection only after the new
scope's directory proves ownership; resetting drafts must not permanently erase
that legitimate URL selection.

**Why:** Both fleet and personnel journeys have lost valid deep-link targets
when a scope-reset effect ran before asynchronous directory data arrived.
Keeping the raw URL ID in a form instead would carry unverified foreign IDs.

**How to apply:** Keep draft retirement on context changes, then restore only
validated selections from current-scope results. Verify fresh deep links, reload
and company switching against the persisted resource, not merely the URL text.
