---
name: Read schema cache safety
description: Preserve immediate authoritative repair visibility when reducing repeated read-only schema probes.
---

Keep schema-probe caching separate from write authority. A successful fresh
inspection must supersede cached unavailability immediately, including pending
older probes; do not let a cache hide a verified schema repair.

**Why:** Delayed unavailable results can incorrectly classify historical
commercial evidence even after an authoritative inspection confirms repair.
Uncached negative results and exceptions also allow repeated reads to amplify
catalog work during partial schema availability.

**How to apply:** Bound negative/error caching to a short read-only cooldown,
deduplicate concurrent probes, retain original failure semantics, and test both
immediate repair visibility and retired-probe races. Do not infer an aggregate
latency improvement from query reduction alone.
