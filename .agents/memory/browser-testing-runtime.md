---
name: Browser testing runtime
description: Testing callback and local Chromium availability can differ in this workspace.
---

Do not assume the specialized testing callback or Playwright's downloaded browser is available. Check local Chromium before installing another browser.

**Why:** The runtime rejected the testing subagent kind, and Playwright's default headless-shell and full-browser cache paths were both absent. A system Chromium executable was available instead.

**How to apply:** If the specialized tester is unavailable, use local Playwright with an executable path obtained from `command -v chromium`. Keep production-backup data untouched by intercepting browser-only persistence requests.

For isolated checks of real app components, obtain React/ReactDOM/query dependency
URLs from Vite-transformed source, including their version query strings.
ReactDOM's dynamic module may expose its API through the default export.

**Why:** Guessed optimized dependency URLs failed to load, and a named-only
ReactDOM import lacked `createRoot`; using the source URLs and actual export shape
let the inventory upload browser checks run successfully.
