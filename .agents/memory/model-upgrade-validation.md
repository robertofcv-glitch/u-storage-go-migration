---
name: Model upgrade validation
description: Safely validate provider API compatibility before persisting an LLM upgrade.
---

Test an accessible replacement model with the application's existing request parameters before changing saved model selections. A model-list response establishes availability, not request compatibility.

**Why:** Anthropic listed Sonnet 5.5 for this key, but the first structured request with the legacy custom temperature received HTTP 400. Omitting the parameter allowed the request to succeed. Validating before the configuration write prevented persisting an untested replacement.

**How to apply:** For future model upgrades, use a small synthetic request with the saved parameters and required response shape, then test vision when the app depends on it. Preserve prompts and unrelated settings. Do not replace a working selection solely because documentation or a model listing includes the new ID.
