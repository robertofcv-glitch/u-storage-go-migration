# Inventory media-file readiness

Reviewed 2026-10-07. Tests used synthetic/non-personal samples and did not create
customer accounts or quotes. Outbound migration safeguards remain enabled.

## Verdict

File handling was reviewed, repaired, and tested. **Live AI understanding is not
verified:** neither managed Anthropic nor managed OpenAI is configured.
AI-dependent uploads now return explicit HTTP 503 configuration errors rather than
claiming success with an empty inventory.

| Input | Verified locally or through the app | Still needs a live provider |
| --- | --- | --- |
| CSV / Excel | Real HTTP imports preserved quantities; browser CSV import passed | No provider required |
| Photos | PNG decoding, orientation/resize/JPEG conversion, invalid-byte rejection, Claude image-request contract | Real item identification and OpenAI vision fallback |
| Voice-note files | WAV, Ogg/Opus, WebM voice and AAC converted to supported MP3; corrupt-file rejection and cleanup | OpenAI `gpt-4o-transcribe`, then inventory extraction |
| Videos | Real MP4 sampled across the clip, including beyond 30 seconds; duplicate merging and failed-frame rejection | Real per-frame vision analysis |
| Text PDFs | Text extraction works with the installed parser; empty-page markers are not mistaken for inventory | Inventory interpretation |
| Word / plain text | Synthetic DOCX body text and TXT extraction passed | Inventory interpretation |

## Changes and safety behavior

- Client/server share supported extensions and file limits: images/documents 10 MB,
  audio/video 25 MB. Oversized uploads return 413.
- WebM is classified by MIME type so a video isn't automatically treated as audio.
- Added a dedicated **Voice note** attachment choice, including Opus/FLAC/WEBA.
- Browser recordings retain their actual MIME type; MP4 recordings use `.m4a`
  instead of being mislabeled WebM. Microphone streams are stopped on cleanup.
- Audio is converted to mono MP3 without truncating speech. Managed OpenAI requires
  both its API key and base URL; no personal key or direct-provider fallback is used.
- Videos sample at most ten visual frames across the clip. Any failed/refused or
  malformed AI frame aborts the inventory result instead of returning partial success.
- Media commands use no shell, bounded runtimes, and safe error messages. Temporary
  audio/video directories are removed on success and failure.
- Image uploads are decoded before use and normalized to bounded JPEGs. Animated
  images use the first frame. HEIC decoding depends on available codecs; unsupported
  HEIC inputs require export to JPEG/PNG.
- PDF parsing uses the installed parser's supported interface and releases workers.
  The PDF runtime is loaded only for PDF uploads; eager loading prevented compiled
  server readiness in the startup check.
- Word body extraction uses bounded OpenXML ZIP/XML parsing with an explicit XML
  MIME type. The XML security pin was retained rather than downgraded to satisfy
  the older Word parser's incompatible interface.
- Model/JSON failures are no longer swallowed into a successful empty inventory.
  Raw model responses are not printed by the upload parsing error paths.

## Known limitations

- No live photo perception, video perception, speech recognition, document-to-item
  interpretation, or live fallback was tested. Managed provider approval is required.
- Video audio tracks are not transcribed by the video path. Upload a voice note
  separately if spoken instructions are needed.
- Scanned PDFs require OCR/page-image processing; currently the API explains that
  photos of the pages should be uploaded instead when no selectable text exists.
- Text passed to inventory interpretation is limited to 8,000 characters. Longer
  text is rejected explicitly, not silently truncated; use smaller files or CSV/Excel.
- Physical microphone permissions and actual Safari/device recording remain
  unverified. MIME selection/cleanup was reviewed and the voice upload UI was tested.
- Word extraction covers body paragraphs/tables, not embedded images or every
  ancillary document part. Other video containers and real HEIC examples need
  representative sample checks.
- This was an isolated browser check of the actual inventory component, not a
  complete signed-in quote journey or a published-environment verification.

## Verification

- 13 focused media-processing tests passed.
- 17 existing provider/response-contract tests passed using controlled transports.
- 12 real HTTP upload checks passed: successful CSV/XLSX imports, missing/unsupported
  files, explicit missing-AI errors, and oversized image/video rejection.
- Browser checks passed for actual CSV upload, quantities, voice-note control,
  missing-provider error display, inventory preservation on failure, and mobile width.
  Browser-only analytics writes were intercepted; quote/account creation was not used.
- Build passed. Compiled production startup passed on a temporary port with
  `MIGRATION_MODE=true`; the temporary process was stopped.
- The most recent completed full type check reported 82 existing errors and none
  in the new media service/shared helper or inventory component. A later full check
  timed out before producing diagnostics; the project-wide type gate remains unresolved.
