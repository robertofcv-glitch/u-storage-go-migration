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

The owner approved preparing protected, read-only target diagnostics, not
telemetry activation or publication.

**Why:** Published logs established missing approval, but safe deployment metadata
did not expose the running server's computed target approval reference. A
workspace or separately managed database inspection could not establish that
reference for the serving process.

**How to apply:** Obtain target evidence from the Published serving process
before requesting target-specific activation approval. Preparing or merging
diagnostics must not be treated as approval to enable collection.

Tie fallback diagnostics to the latest report attempt, not merely to whether
the report is currently failing.

**Why:** Consecutive report failures can leave a separate diagnostic read enabled
without re-running it, so an earlier passing storage check can appear beside a
new storage failure.

**How to apply:** Refresh independent evidence after each new failed report
attempt and display its inspection timestamp; never interpret cached readiness
as proof that the current failure has cleared.

Treat repeated real-site zero results as a collection incident, not a reason to
ask the owner to repeat the same visit check. Keep telemetry activation
target-specific and separate from publication, fresh-launch activation and
general application write authority.

**Why:** The owner repeated the published-site visit/refresh check without
recorded traffic; writable synthetic fixtures did not establish that the
existing-platform read-only configuration could persist views.

**How to apply:** Reproduce real pool behavior in isolation and verify committed
rows against report totals. Separate configured production settings from actual
runtime evidence. Do not claim live recovery without approved fresh real visits.
