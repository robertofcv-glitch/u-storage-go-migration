---
name: Workspace visible-width intent
description: User-corrected requirement for fluid dashboard workspaces instead of narrow right-offset pages.
---

Use the full visible workspace width remaining beside the sidebar, minus normal
padding. The workspace must expand when the sidebar collapses and resize with the
window. Do not treat a fixed-width centered or right-indented column as the
approved layout for this platform.

**Why:** The user rejected the Sales visual refresh as still too narrow and
offset to the right, clarified "full width of visible space," and explicitly
warned against using that rejected treatment for the rest of the workspaces.

**How to apply:** Establish actual rendered alignment with the viewport and
visible sidebar, not width relative to an already-offset parent. Keep ordinary
top/side gutters and readable content within the full-width page. Fix the Sales
layout first; this standing design constraint does not authorize unrelated
workspace changes.

The Sales correction applies to every section: Resumen comercial, Venta
asistida, Cotizaciones and Etapas de cotización, including the new summary
section rather than only the page shown in the screenshot.

**Why:** The user explicitly confirmed all Sales sections are included.

**How to apply:** Verify the actual available-width behavior on all four
destinations; a single corrected page is insufficient. Resumen comercial is
not an exception: check its rendered report containers as well as its outer
page, rather than assuming Sales route classification proves visual coverage.

Preserve this full-width treatment when later updates are merged into Ventas.

**Why:** The user reported losing the adjustment after an update and repeated
that it must apply to all sections of the Ventas workspace.

**How to apply:** Check a freshly loaded preview as well as isolated layout
tests after updates; do not assume an already-open preview received every
layout change.

For Cotizaciones, keep the page header and filters visible while working through
results. The list needs its own scrolling; Kanban needs horizontal stage
navigation and independent vertical scrolling in each column.

**Why:** The user explicitly requested this working layout rather than a page
whose controls disappear when browsing long quote lists.

**How to apply:** Preserve room for results rather than expanding repeated
introductory text. Keep controls reachable on phones, short windows and zoomed
layouts, where safe document scrolling may be necessary.

Overflow clipping alone does not prove a bounded board has no document scroll.
Absolutely positioned screen-reader labels can escape static scroll ancestors
when their containing block is the document.

**Why:** A board with correctly sized panels still created several screens of
blank page scrolling from accessibility labels in off-screen quote cards.

**How to apply:** Keep positioned descendants scoped to the relevant scrolling
region, without removing accessible labels or globally disabling page scrolling.
Browser regressions must attempt actual document scrolling, reach the last card
by keyboard, and use standards-mode HTML like the real application.

Keep smooth scrolling on explicit stage-navigation actions rather than as the
default behavior of a nested board scroller. Keyboard Home/End should jump
directly to the edge.

**Why:** Enlarged-text and resize checks exposed focus reveal competing with
horizontal smooth scrolling, and interrupted animated edge jumps could leave
the final stage off screen even though the target received focus.

**How to apply:** Verify focus geometry after resizing and navigation, not just
the active element or a positive scroll offset. Allow subpixel tolerance for
browser-rounded scroll extents, while still requiring the final stage's content
to be visible.

The owner rejected the reduced-height Cotizaciones results and repeated that
the top controls must be substantially compressed so list/Kanban reach the
bottom of the available page, not stop in a small panel.

**Why:** Screenshots showed excessive toolbar height and a table heading
floating among rows. Treat this as a working-data surface, not a stack of
introductory cards.

**How to apply:** Verify the real persistent dashboard shell, not just an
isolated child. Document-relative sticky offsets must not apply inside a
bounded table scroller; verify rendered header alignment after scrolling.
