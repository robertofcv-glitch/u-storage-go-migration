---
name: Demo access policy
description: Keep iframe demonstration pages shareable but out of landing-page navigation.
---

Keep both `/iframe` and `/u-storage` available by direct link, but hide their links from the main landing page and public navigation. Preserve `/u-storage` as the host page containing the embedded iframe; do not replace it with a redirect to `/iframe`.

**Why:** The user wants to keep these pages so “we can play around with it and show it,” and explicitly confirmed both URLs should work independently rather than redirecting.

**How to apply:** Treat concealment as removing promotional desktop and mobile navigation, not deleting the demos or adding authentication. Preserve both direct-access demo pages and the underlying embed functionality.
