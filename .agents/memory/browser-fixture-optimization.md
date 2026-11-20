---
name: Isolated browser dependency loading
description: Why custom Vite fixtures should expose their real entry to dependency discovery.
---

Give a custom isolated Vite harness its actual fixture entry for dependency
optimization rather than relying on a closed, manually maintained include list.

**Why:** A transitive CommonJS shim was served directly and lacked the named
export expected by an ESM consumer. The page failed before rendering any
preparation controls, despite the production component being valid. Merely
adding the shim to the closed list did not repair that fixture's module graph.

**How to apply:** When an otherwise blank synthetic page reports a missing named
export, inspect browser errors before changing product code. Let Vite discover
the actual fixture graph; keep its cache isolated and preserve assertions of
permissions, evidence and mutations.
