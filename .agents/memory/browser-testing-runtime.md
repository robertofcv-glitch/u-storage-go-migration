---
name: Browser testing runtime
description: Testing callback and local Chromium availability can differ in this workspace.
---

Do not assume the specialized testing callback or Playwright's downloaded browser is available. Check local Chromium before installing another browser.

**Why:** The runtime rejected the testing subagent kind, and Playwright's default headless-shell and full-browser cache paths were both absent. A system Chromium executable was available instead.

**How to apply:** If the specialized tester is unavailable, use local Playwright with an executable path obtained from `command -v chromium`. Keep production-backup data untouched by intercepting browser-only persistence requests.
