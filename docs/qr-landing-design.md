# QR landing page reference and verification

The permanent `/QR` page offers the public quotation journey and the existing
telephone, WhatsApp and email destinations. Its reverse logo links to Home at
`/` in the same tab, with a localized accessible home-link name and visible
keyboard focus. Artwork, contact labels and layout remain unchanged.

## Visitor-controlled contact drafts

Both display languages use these Spanish drafts. Links open editable drafts,
where supported by the visitor's apps; they do not send anything, request extra
personal data or claim delivery.

- WhatsApp recipient: `+52 55 4485 5947` (`https://wa.me/525544855947`).
- WhatsApp text: “¡Hola, equipo U-Storage Go! 👋 Escaneé su QR y aquí estoy: listo para moverme, pero no para cargar el sofá 😅 ¿Me ayudan con mi mudanza?”
- Email recipient: `hola@u-storage.com.mx`.
- Email subject: “Del QR a mi próxima mudanza 🚚 | U-Storage Go”.
- Email body:

```text
¡Hola, equipo U-Storage Go!

Escaneé su QR y vine a dar el primer paso… porque el sofá no se va a mover solo 😅

Me gustaría que me ayudaran a organizar mi mudanza. ¿Por dónde empezamos?

¡Gracias!
```

Each field is encoded once using `encodeURIComponent`. Email line endings are
CRLF per RFC 6068, including an empty line between paragraphs. WhatsApp retains
`target="_blank"` and `rel="noopener noreferrer"`. Telephone remains
`tel:8009660000`, separate from the WhatsApp recipient; quotation remains `/quote`.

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
`/qr/`, `/Qr`, `/qR/`, both languages, exact decoded Spanish drafts and recipients,
emoji/accent/punctuation round-trips, CRLF paragraph breaks, external-link
protections, telephone and quotation links, action order, local artwork and its
printed QR, metadata, focus styling, touch targets, reduced motion and enlarged
text without horizontal overflow. It clicks the logo and activates it with Enter,
verifying that Home actually renders in the same tab and language is preserved
on return. It never activates the telephone, WhatsApp or email links.
It records Spanish and English screenshots at 1280, 390 and 320 pixels under
`generated-artifacts/qr-landing/`.

### Verification evidence

On 2026-11-04, the browser check passed all three viewports against the running
guarded `npm run dev:launch` preview, without frontend-only mode or authentication
mocks. Type checking and the production build passed. The build retains existing
large-chunk and server CommonJS/import.meta warnings. A full-page 390px preview
was also visually checked. Screenshots remain in the ignored generated-artifacts
directory. No publication, database changes or outbound activation were performed.

### Owner spot-check after a separately approved release

On a phone with WhatsApp and a configured mail app:

1. Scan the printed QR or open `/QR`. Tap WhatsApp and confirm the conversation
   is addressed to `+52 55 4485 5947`, with the complete Spanish text above,
   including 👋 and 😅. Edit a word to confirm editability, then discard/back out
   without sending.
2. Tap email. Confirm `hola@u-storage.com.mx`, the exact subject (including 🚚),
   and all four body paragraphs with blank lines. Edit, then discard without
   sending.
3. Switch the page to English and repeat: the labels change, the drafts stay
   Spanish. Tap the logo and confirm Home opens in the same tab.

Preview automation verified the rendered link contents and browser navigation,
not native app launch/composition. App installation, browser handoff and mail-app
configuration can affect device behavior; no native-device result is claimed.
