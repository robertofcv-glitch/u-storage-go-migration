---
name: Isolated browser dependency loading
description: Why custom Vite fixtures should expose their real entry to dependency discovery.
---

Give a custom isolated Vite harness its actual fixture entry for dependency
optimization rather than relying on a closed, manually maintained include list.

**Why:** A closed dependency list can omit transitive CommonJS dependencies and
make an isolated fixture fail independently of the production component.

**How to apply:** Expose the fixture entry to dependency discovery and isolate its
cache. Preserve permission, evidence and mutation assertions when adjusting the
harness.

For isolated pages that replace the authenticated dashboard shell, use explicit
Vite resolver aliases for the fixture shell and sidebar dependencies rather than
relying only on a virtual-module pre-plugin.

**Why:** Dependency discovery can still traverse the real shell and its provider
dependencies even when a runtime virtual-module replacement appears correct,
leaving the fixture blank or timing out before the page controls render.

**How to apply:** Keep replacements test-only, use the same aliases during
dependency discovery and serving, and preserve separate tests of real endpoint
authorization. Never replace or bypass authentication in the running app.

Browser-evaluated stubs must not depend on Node-side transpiler helpers.

**Why:** A nested function in a Playwright evaluation was transformed to use
`__name`, which does not exist in the page, despite the application rendering
correctly.

**How to apply:** Keep such browser-only setup self-contained; a literal
JavaScript evaluation string avoids transferring the helper-dependent closure.
