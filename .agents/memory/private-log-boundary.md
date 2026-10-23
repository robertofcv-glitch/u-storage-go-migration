---
name: Private log boundary
description: Why legacy logging is contained at the process boundary and how to keep diagnostics safe.
---

Keep application logs deny-by-default. Do not restore free-text legacy console
payloads just to make diagnostics more descriptive; add an explicitly safe
structured event instead. Database audit history is a separate surface and must
not be deleted or rewritten as part of console-log privacy work.

**Why:** Provider and database errors can contain credential headers, serialized
MIME content, customer values, or reset links in unpredictable fields and encodings.
Regex redaction cannot reliably protect these. The restored customer dataset and
its audit history must remain intact.

**How to apply:** Use authored event categories, route templates, generated
request correlation and allowlisted numeric/error metadata. Verify additions with
captured logs and synthetic values, without live providers or restored-data writes.

Production diagnostics must be sufficient to troubleshoot account-access
failures, not just record a generic error.

**Why:** The user explicitly asked to “ensure we are generating enough logs in
production to be able to troubleshoot well” after recurring access failures.

**How to apply:** Preserve specific readiness/repair outcomes, authored blocking
reasons, failed authentication stages, safe nested database/provider error
classifications, and support references that correlate the UI with server logs.
Improve structured coverage rather than lifting the private-data boundary.

Schema incident diagnosis should compare live read-only schema metadata with
authored query dependencies, not copy identifiers out of database error text.
Treat a successful current runtime check separately from an older incident;
do not invent historical root causes from a PostgreSQL error code or an
unrelated older missing column.

**Why:** An earlier quote-loading incident had only `42703` classifications,
while the available rehearsal runtime later read the retained records
successfully. Optional rollout gaps and stale runtime hypotheses could not
establish which query actually failed.

**How to apply:** Correlate authored stages with request IDs, allowlist emitted
schema identifiers, retain the original error when metadata inspection fails,
and state explicitly when a real signed-in reproduction is unavailable.
