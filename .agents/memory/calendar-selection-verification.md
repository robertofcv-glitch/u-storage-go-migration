---
name: Calendar selection verification
description: A DayPicker control quirk that can make visible highlights disagree with application state.
---

Verify actual selected-day highlights, not just date summaries and confirmation text, whenever calendar selection handling changes.

**Why:** DayPicker treats its range as internally managed when no selection callback is supplied, even if a selected range is passed. A custom day-click handler can update application state correctly while the library paints a different range. Summary-only checks missed that mismatch.

**How to apply:** Keep range selection controlled through the library's selection callback when implementing custom range semantics. Assert rendered endpoints and selected-day counts after fresh selections, over-limit attempts, and reopening.
