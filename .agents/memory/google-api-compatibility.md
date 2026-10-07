---
name: Google API compatibility
description: External Google API restrictions that affect credential setup for the imported app.
---

Do not reintroduce a Distance Matrix Legacy dependency when configuring Google driving routes. Use Routes API for projects without Legacy access; merely adding a Places key does not establish routing permissions.

**Why:** Google's Distance Matrix API is Legacy and cannot be newly enabled for new Cloud projects. The supplied project's key worked for Places but Google explicitly denied its Legacy distance request; Routes worked with that key. This is an external service compatibility constraint, not a missing secret.

**How to apply:** Consult current official Google documentation when configuring APIs. Confirm both Places API (New) and the driving-distance API are usable, and distinguish backend-compatible key restrictions from browser-referrer restrictions. Keep the key server-side and do not replace real route results with successful-looking fixed distances.
