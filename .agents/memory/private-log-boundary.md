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
