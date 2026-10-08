---
name: Anthropic key scope
description: Direct Claude setup requires a workspace-scoped Anthropic key.
---

Request a workspace-scoped Anthropic API key for direct Claude setup.

**Why:** The Anthropic creation dialog offers organization scope, whose requests require an additional workspace header. Earlier keys failed with HTTP 400/401; after a workspace-scoped replacement, independent Claude checks and synthetic JSON generation succeeded.

**How to apply:** When troubleshooting setup, check the selected key scope before changing models or adding retries. Keep keys in Secrets and never request screenshots containing generated keys. Organization-scope support would need an explicit workspace configuration design.
