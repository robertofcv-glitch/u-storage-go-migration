// Build a self-contained, synthetic-only evidence sheet from the layout test.
import { readFile, writeFile } from "node:fs/promises";
const root = "generated-artifacts/quote-capture";
const before = JSON.parse(await readFile(`${root}/before-measurements.json`, "utf8"));
const after = JSON.parse(await readFile(`${root}/after-measurements.json`, "utf8"));
const escape = text => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const image = async name => `data:image/png;base64,${(await readFile(`${root}/${name}.png`)).toString("base64")}`;
let comparisons = "";
for (const assisted of [true, false]) for (const language of ["en", "es"]) {
  const audience = assisted ? "assisted" : "public";
  const prior = before.find(row => row.assisted === assisted && row.language === language && row.label === "1366x768");
  const next = after.find(row => row.assisted === assisted && row.language === language && row.label === "1366x768");
  const visibleBefore = Math.max(0, Math.min(prior.transcript.height, prior.viewport.height - prior.transcript.y));
  const visibleAfter = Math.max(0, Math.min(next.transcript.height, next.viewport.height - next.transcript.y));
  comparisons += `<section><h2>${audience} · ${language} · 1366 × 768 CSS viewport</h2>
    <p>Editing area: <b>${Math.round(prior.input.width)} × ${Math.round(prior.input.height)} px</b> before →
    <b>${Math.round(next.input.width)} × ${Math.round(next.input.height)} px</b> after.
    Transcript: ${Math.round(prior.transcript.height)} → ${Math.round(next.transcript.height)} px.
    At the top of the page, ${Math.round(visibleBefore)} → ${Math.round(visibleAfter)} px of that transcript falls within the first viewport.
    The suggested-inventory group is expanded by default before, discoverable and collapsed after;
    opening it and reaching all five presets is tested separately.</p>
    <div class="pair"><figure><figcaption>Before</figcaption><img alt="Before ${audience} ${language}" src="${await image(`before-${audience}-${language}`)}"></figure>
    <figure><figcaption>After</figcaption><img alt="After ${audience} ${language}" src="${await image(`after-${audience}-${language}`)}"></figure></div></section>`;
}
const rows = after.map(row => `<tr><td>${row.assisted ? "Assisted" : "Public"}</td><td>${escape(row.language)}</td>
  <td>${escape(row.label)}</td><td>${Math.round(row.input.width)} × ${Math.round(row.input.height)}</td>
  <td>${Math.round(row.transcript.height)}</td><td>${row.overflow ? "Yes" : "No"}</td></tr>`).join("");
await writeFile(`${root}/evidence.html`, `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Quote capture layout evidence</title>
<style>body{font:16px/1.6 system-ui,sans-serif;color:#24152e;background:#fbf9f6;margin:0;padding:24px}
main{max-width:1400px;margin:auto}h1,h2{line-height:1.2}section{margin:32px 0;padding:20px;background:white;border:1px solid #d9d0df;border-radius:12px}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0;min-width:0}figcaption{font-weight:700;padding:8px}img{max-width:100%;height:auto;border:1px solid #ddd}
.table{overflow:auto}table{border-collapse:collapse;width:100%;font-size:14px}td,th{text-align:left;padding:8px;border-bottom:1px solid #ddd}th{background:#f4eff7}
@media(max-width:750px){body{padding:12px}.pair{grid-template-columns:1fr}}</style><main>
<h1>Compact assisted capture and shared Clara layout</h1>
<p>Synthetic customer, inventory, storage, identity and Clara responses. Real application pages and dashboard shell.
No production customer session or AI-provider call was used for browser validation.</p>
<section><h2>Evidence boundaries</h2><ul>
<li>Chromium CSS viewports: 1366×768, 1280×720, 1920×1080, 1093×614, 911×512, 683×384, 390×844 and 320×640, in Spanish and English for assisted and public entry points.</li>
<li>1093×614 and 911×512 approximate the effective CSS viewport of a 1366×768 screen at 125% and 150% zoom. 683×384 is a 200% reflow approximation. These are <b>not actual browser-zoom measurements</b>. Device pixel ratio was not used as zoom evidence.</li>
<li>200% root text enlargement was checked separately, at laptop width and at 683×384. Actual OS scaling, browser chrome zoom, screen readers, Safari/Firefox and physical mobile keyboards were not exercised.</li>
<li>Short screens retain an internally scrollable transcript and a page-scroll fallback; the composer is never forced into a clipped fixed-height region. Older history is retained across resize.</li>
<li>Before uses the fork's original source via a test-only Vite loader. Screenshots are full-page captures at matching viewport sizes, scrolled to the top for the primary comparison.</li>
</ul></section>${comparisons}
<section><h2>Measured reflow matrix</h2><div class="table"><table><thead><tr><th>Audience</th><th>Language</th><th>Condition</th><th>Editing area px</th><th>Transcript px</th><th>Page overflow</th></tr></thead><tbody>${rows}</tbody></table></div></section>
<section><h2>Interaction coverage</h2><p>Restored route/contact inputs; empty Full List guidance; loaded, loading, empty, failed and retrying catalogs; room/category increment;
presets; Shift+Enter and keyboard focus; multiline drafts; typing/replies; failed-send text recovery; long/unbroken message wrapping;
attachment menu, CSV upload and synthetic microphone recording; older-history resize; sidebar expanded/collapsed;
storage measurements, notes, review and assisted completion. Separate regression suites cover fresh starts, safe retries,
saving/navigation recovery, storage choices, extras and mobile controls.</p>
<p>Full List intentionally shows selected items, not the entire catalog. An empty list is not evidence of a missing catalog.
The new guidance directs users to room tabs; catalog failures are distinct and retryable.</p></section></main></html>`);
console.log(`${root}/evidence.html`);
