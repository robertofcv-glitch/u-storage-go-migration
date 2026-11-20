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
