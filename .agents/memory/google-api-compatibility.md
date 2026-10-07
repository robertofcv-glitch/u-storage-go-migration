---
name: Google API compatibility
description: External Google API restrictions that affect credential setup for the imported app.
---

Do not assume a fresh Google Cloud project can support the imported app's driving-distance service merely by adding a key. Prefer the original eligible project for minimal migration changes; otherwise plan and verify a Routes API replacement.

**Why:** Google's Distance Matrix API is Legacy and cannot be newly enabled for new Cloud projects. This is an external service constraint, not a missing app secret.

**How to apply:** Consult current official Google documentation when configuring APIs. Confirm both Places API (New) and the driving-distance API are usable, and distinguish backend-compatible key restrictions from browser-referrer restrictions. Keep the key server-side and do not replace real route results with successful-looking fixed distances.
