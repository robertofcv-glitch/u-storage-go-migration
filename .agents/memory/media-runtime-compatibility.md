---
name: Media runtime compatibility
description: Startup and dependency pitfalls discovered when testing real inventory file samples.
---

Load the PDF engine only for PDF requests, not eagerly during server initialization.

**Why:** Eager PDF loading prevented the compiled production server from reporting
readiness; lazy loading restored startup while PDF extraction tests still passed.

**How to apply:** Preserve lazy initialization when changing document processing
and verify compiled startup, not just the development server.

Preserve XML security pins rather than downgrading them to restore Word parsing.

**Why:** Even an updated Word parser omitted the XML MIME argument required by the
security-pinned XML dependency. A bounded OpenXML reader with an explicit MIME type
resolved the incompatibility without weakening the dependency pin.

**How to apply:** Test a real synthetic DOCX when changing XML/Word dependencies.

Use explicit full-range pixel formatting for JPEG video frames in this runtime.

**Why:** FFmpeg rejected limited-range MJPEG output after scaling otherwise valid
video. Very late seeks can also return no frame in low-frame-rate clips.

**How to apply:** Preserve full-range JPEG conversion and sample timestamps inside
the playable clip, including clips longer than the first 30 seconds.
