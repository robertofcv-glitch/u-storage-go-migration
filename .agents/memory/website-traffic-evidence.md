---
name: Website traffic evidence
description: Product boundaries between website measurement, commercial attribution and published-site evidence.
---

Keep website sessions and their acquisition independent of the quote's longer
commercial attribution history. Sessions are not unique people. A report must
not imply conversions, revenue attribution or missing historic traffic from
page-view evidence.

**Why:** The approved website analytics scope explicitly excludes commercial
funnel changes, fabricated history and new third-party analytics activation.
Longer-lived quote attribution is not evidence of the current visit's source.

**How to apply:** Preserve quote attribution and frozen commercial evidence.
Keep unknown historical source/environment details explicit. Synthetic browser
or preview traffic cannot establish that published-site collection works;
production confirmation remains a separate approved post-publication check.

Website page-view collection uses a plain switch: on by default, off only with
WEBSITE_TELEMETRY_DISABLED=true. The owner explicitly retired the database-address
fingerprint approval (WEBSITE_TELEMETRY_APPROVAL) for page views only.

**Why:** Every fingerprint attempt ended in "approval required", and a hosting
database move would silently stop collection. The owner found it fragile.

**How to apply:** Do not reintroduce target-specific approval for page views or
ask the owner for fingerprint/query steps; the owner check is republish, visit
u-storage-go.com.mx, see "recording". Keep the page-view writer as the only
read-only exception (validated inserts only); quote/other read-only protection
and their target-specific approvals are unchanged.

Tie fallback diagnostics to the latest report attempt, not merely to whether
the report is currently failing.

**Why:** Consecutive report failures can leave a separate diagnostic read enabled
without re-running it, so an earlier passing storage check can appear beside a
new storage failure.

**How to apply:** Refresh independent evidence after each new failed report
attempt and display its inspection timestamp; never interpret cached readiness
as proof that the current failure has cleared.

Treat repeated real-site zero results as a collection incident, not a reason to
ask the owner to repeat the same visit check. Keep telemetry separate from
publication, fresh-launch activation and general application write authority.

**Why:** The owner repeated the published-site visit/refresh check without
recorded traffic; writable synthetic fixtures did not establish that the
existing-platform read-only configuration could persist views.

**How to apply:** Reproduce real pool behavior in isolation and verify committed
rows against report totals. Separate configured production settings from actual
runtime evidence.
