# QR holding page reference and verification

The permanent `/QR` page mirrors the existing reference at
`https://u-storage-go.com.mx/QR`. It remains a coming-soon page with only a
telephone action, not a quotation entry point.

## Artwork

- Source: `https://u-storage-go.com.mx/brand/truck-cartoon.png`.
- Local runtime asset: `client/public/brand/qr-truck-cartoon.webp`.
- Original dimensions retained: 1600 × 1121, with transparency.
- Converted using Sharp lossless WebP (effort 6), without resizing, compositing,
  regenerating or modifying QR modules. This reduces the artwork from about
  446 KiB to 372 KiB.
- The optimized artwork's QR decodes to `https://u-storage-go.com.mx/QR`.
  The browser check independently verifies this from the checked-in asset.
- The reverse SVG logo is also checked in. No production artwork is fetched
  at runtime.

The Spanish and English messaging was read directly from the reference.
The shared i18n instance still controls language selection; this page does
not introduce a separate persistence mechanism.

## Checks

With the normal guarded launch workflow running:

```sh
node scripts/check-qr-landing.mjs
npm run check
npm run build
```

The browser check covers direct load and refresh for `/QR`, `/QR/`, `/qr`,
`/qr/`, `/Qr`, `/qR/`, both languages, the shared telephone destination,
loaded local images, focus styling, touch targets, no horizontal overflow,
and the absence of navigation/quotation/WhatsApp actions. It records Spanish
and English screenshots at 1280, 390 and 320 pixels under
`generated-artifacts/qr-landing/`.

### Task workspace limitation

On 2026-10-21 this task workspace did not contain the private prepared/rehearsed
launch dataset. The normal `npm run dev:launch` command correctly refused
to start, without falling back to the restored source database.

For the presentation checks only, the existing workflow temporarily ran
`npm run dev:client`, and the browser check ran with:

```sh
TEST_FRONTEND_ONLY=1 node scripts/check-qr-landing.mjs
```

This mode intercepts only the browser's unrelated pageview telemetry write,
because the frontend-only server has no API. It separately reports any hosted
Clerk development-network console failures; it does not mock authentication,
page content or routing. The successful final run had no such provider errors.
Backend-backed telemetry and signed-in behavior are not verified by this mode.
The original guarded launch workflow configuration was restored after checking.

Type checking, production build and all three viewport checks passed.
The build retains existing large-chunk and server CommonJS/import.meta warnings.
Reference and result screenshots remain in the ignored generated-artifacts
directory. No publication, database changes or outbound activation were performed.
