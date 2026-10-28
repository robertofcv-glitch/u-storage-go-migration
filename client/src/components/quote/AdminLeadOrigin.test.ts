import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminLeadOrigin } from "./AdminLeadOrigin";

test("assisted origin shows the original staff identity without inventing campaign evidence", () => {
  for (const lang of ["es", "en"] as const) {
    const html = renderToStaticMarkup(createElement(AdminLeadOrigin, {
      lang, quote: { quoteOrigin: "assisted", creator: {
        fullName: "Original staff member", email: "original@example.test",
      }, acquisitionAvailable: false },
    }));
    assert.match(html, /data-testid="lead-channel"[^>]*>(Venta asistida|Assisted sale)</);
    assert.match(html, /Original staff member/);
    assert.match(html, /data-testid="lead-creator-email"[^>]*>original@example.test</);
    assert.doesNotMatch(html, /google|paid_search|utm_source/i);
    assert.match(html, lang === "es" ? /no disponible/ : /unavailable/);
  }
});

test("real marketing evidence stays distinct from assisted capture", () => {
  const html = renderToStaticMarkup(createElement(AdminLeadOrigin, {
    lang: "es", quote: { quoteOrigin: "assisted",
      creator: { fullName: "Original staff member" }, utmSource: "google", utmMedium: "cpc" },
  }));
  assert.match(html, /Fuente: google/);
  assert.match(html, /Medio: cpc/);
  assert.match(html, /Venta asistida/);
});
