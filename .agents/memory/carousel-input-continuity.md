---
name: Carousel input continuity
description: Cross-input and focus-offset behavior in transformed reference pickers.
---

Test touch, pointer and keyboard browsing in the same session, not only as
independent input modes.

**Why:** Embla can retain click suppression after a touch drag and consume the
next keyboard-generated activation. Browser-native focus scrolling can also
combine with its transformed track, leaving a focused card clipped despite a
correct carousel index. Both problems were invisible in isolated keyboard-only
checks.

**How to apply:** Keep a swipe → keyboard selection regression, fully revealed
focus geometry assertions after text enlargement and resizing, and a pointer
click on the partially visible next-card cue. Pointer focus must not reposition
the card before the press completes. Do not treat a changed scroll index alone
as proof that the focused measurements are visible.

Prefer native horizontal scrolling for the storage reference picker rather than
restoring a transformed track.

**Why:** Native scrolling avoids combining browser focus offsets with a separate
transform, retains ordinary button activation after swiping, and supports a
comparison-grid mode without a carousel lifecycle restart.

**How to apply:** Keep mode-change positioning synchronized with measured layout
and verify the selected card's actual bounds after collapsing. Preserve manual
measurements independently of viewport state.
