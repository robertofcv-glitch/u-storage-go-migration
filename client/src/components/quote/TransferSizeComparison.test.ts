import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TransferSizeComparison } from "./TransferSizeComparison";

test("small nonzero area differences do not render as zero or imply equality", () => {
  const html = renderToStaticMarkup(createElement(TransferSizeComparison, {
    isSpanish: false, originArea: 5, originHeight: null,
    destinationArea: 5.001, destinationHeight: null,
  }));
  assert.match(html, /5\.001 m²/);
  assert.match(html, /0\.001 m²/);
  assert.match(html, /Destination is larger/);
});

test("transfer comparison identifies floor-area relationship and leaves volume unknown without both heights", () => {
  const html = renderToStaticMarkup(createElement(TransferSizeComparison, {
    isSpanish: false,
    originArea: 18,
    originHeight: null,
    destinationArea: 22.5,
    destinationHeight: 2.4,
  }));
  assert.match(html, /Origin unit/);
  assert.match(html, /Destination unit/);
  assert.match(html, /Floor-area difference/);
  assert.match(html, /4\.5 m²/);
  assert.match(html, /Destination is larger/);
  assert.match(html, /Unknown/);
  assert.match(html, /data-testid="transfer-size-comparison"/);
});

test("transfer comparison treats equal areas as equal and keeps missing measurements explicit", () => {
  const html = renderToStaticMarkup(createElement(TransferSizeComparison, {
    isSpanish: true,
    originArea: 18,
    originHeight: 2,
    destinationArea: 18,
    destinationHeight: null,
  }));
  assert.match(html, /Áreas iguales/);
  assert.match(html, /0 m²/);
  assert.match(html, /Desconocido/);
});
