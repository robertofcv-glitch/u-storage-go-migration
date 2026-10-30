# Quote capture layout evidence

## Scope

Assisted identification, route/details, inventory, storage/extras, review and
completion use compact staff presentation. Public quoting shares the responsive
composer, message wrapping, preset disclosure, catalog states and container-based
inventory/chat layout, but retains its own spacing. Quoting alone can switch the
existing public header to its existing mobile menu when enlarged text needs it.
No permissions, persistence contracts, commercial rules or Clara prompts changed.

## Reproduction and measurements

The supplied screenshot's single-line composer was reproduced with the real
dashboard shell and synthetic APIs. At a 1366×768 CSS viewport, English assisted
entry measured **227×48 px before → 452×80 px after**. At the 1093×614 approximation,
it measured **90.5×48 px → 715×80 px**, switching to a stacked layout instead of
retaining the fixed-percentage narrow chat.

The base transcript is **244 px before → 240 px after**, not a claim that the raw
transcript height increased everywhere. Useful conversation space improves because
presets no longer occupy it by default and the assisted overhead above the chat is
reduced. In the English 1366×768 example, the transcript's top moves from about
**814 px to 524 px** down the document, making **0 → 240 px** of conversation
visible in the first viewport. At 1920×1080 the measured transcript grows to **291 px**. On short screens
there is a 240 px transcript floor, internal history scrolling and page-scroll
fallback rather than clipping the composer. Users can expand all presets in a
bounded scrollable group.

The blank inventory region was a valid empty **Full List**: it displays selected
items, while room tabs expose category cards. It was not diagnosed as missing
catalog data. The picker now explains that state; catalog loading, configuration
empty, failure and retry are independently exercised. No catalog endpoints or
inventory mutation rules were removed.

## Verification matrix and boundaries

`server/quoteCaptureLayout.browser.test.ts` mounts real assisted/public pages,
including the dashboard sidebar, with synthetic authentication and API responses.
All non-fixture external HTTP requests are aborted.

- Spanish and English, assisted and public.
- 1366×768, 1280×720, 1920×1080, 1093×614, 911×512, 683×384,
  390×844 and 320×640 CSS viewports.
- Expanded/collapsed sidebar; separate 200% root-text enlargement at laptop width
  and at 683×384. Dashboard width transitions settle before reflow assertions.
- Multiline typing and Shift+Enter, keyboard focus, presets, typing/replies,
  failed-send text recovery, long/unbroken messages, attachment menu/CSV upload,
  synthetic microphone recording and older-history resize.
- Restored addresses, inventory category/preset mutations, storage measurements,
  notes, review, assisted completion, identity validation and catalog retry.

1093×614 and 911×512 approximate a 1366×768 screen at 125% and 150% browser zoom.
683×384 is a 200% reflow approximation. **These are not actual browser zoom or OS
scaling measurements.** Device pixel ratio was not substituted for zoom. Actual
browser-engine/physical assistive-input checks are separate follow-up work.

Regression checks include assisted fresh starts and recovery, public saving,
quote navigation/rejected-save recovery, assisted storage, ancillary capture,
mobile controls and the Sales workspace. The preview's public quote route was
also visually checked without signing in. Signed-in visual evidence comes from
synthetic identity fixtures, not a production customer session.

## Reproduce the evidence

Run `npm run test:quote-capture-layout` for the isolated checks. The layout suite
writes ignored screenshots and JSON measurements to
`generated-artifacts/quote-capture/`.

For a pre-change baseline, run the layout test directly with
`CAPTURE_LAYOUT_BASELINE=1`, `NODE_ENV=test` and optionally
`CAPTURE_LAYOUT_BASELINE_REVISION` set to the desired pre-change Git revision.
Without that revision, baseline mode reads `HEAD`; it must therefore be used
before merging the implementation. Baseline mode only captures original layout,
not the new-state assertions.

Run `node scripts/report-quote-capture.mjs` after capturing both versions to build
a self-contained `generated-artifacts/quote-capture/evidence.html` with paired
screenshots and the complete measurement table. Generated images/reports stay
out of Git. Existing browser suites with a default development websocket must
run sequentially without the preview occupying that port; the new layout
fixture binds its websocket to its own ephemeral HTTP server.
