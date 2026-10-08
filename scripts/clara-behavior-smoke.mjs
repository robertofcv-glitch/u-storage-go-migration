import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { replyQualityWarnings } from "./clara-reply-quality.mjs";

// Explicitly opt in: these calls use the configured, metered provider.
const renderOnly = process.argv.includes("--render-only");
if (!renderOnly) {
  assert.equal(process.env.CLARA_LIVE_TESTS, "1", "Set CLARA_LIVE_TESTS=1 to authorize live tests.");
  assert.equal(process.env.MIGRATION_MODE, "true", "Keep migration safeguards enabled.");
  assert.ok(process.env.REPLIT_DEV_DOMAIN, "A development preview domain is required.");
}
const base = `https://${process.env.REPLIT_DEV_DOMAIN}`;
const directory = "reports/clara-agent-tests";
const results = renderOnly
  ? JSON.parse(await readFile(`${directory}/results.json`, "utf8")).results
  : [];
const chair = {
  id: "synthetic-chair", name: "Sillas de Comedor", room: "comedor",
  category: "chairs", quantity: 2, estimatedWeightKg: 8, estimatedVolumeM3: 0.3,
};
const table = {
  id: "synthetic-table", name: "Mesa de Comedor", room: "comedor",
  category: "tables", quantity: 1, estimatedWeightKg: 30, estimatedVolumeM3: 1,
};
const quantity = (inventory, pattern) => inventory
  .filter(item => pattern.test(item.name))
  .reduce((sum, item) => sum + item.quantity, 0);
const unchanged = (before, after) => assert.deepEqual(after, before);
let firstHistory = [];

// Mirror InventoryChat's actual remove-first, append-second behavior.
function applyResponse(inventory, data) {
  let final = structuredClone(inventory);
  if (data.removeItems === "all") final = [];
  else if (Array.isArray(data.removeItems)) {
    const names = data.removeItems.map(item => (item.name || "").toLowerCase());
    final = final.filter(item => !names.includes(item.name.toLowerCase()));
  }
  final.push(...(data.newItems || []).map((item, index) => ({
    ...item, id: `synthetic-new-${index}`,
  })));
  return final;
}

const cases = [
  {
    title: "Spanish: add chairs and a dining table",
    message: "Agrega 2 sillas de comedor y 1 mesa de comedor. Responde brevemente.",
    inventory: [],
    check(data, final) {
      assert.equal(quantity(final, /sill|chair/i), 2);
      assert.equal(quantity(final, /mesa|table/i), 1);
      assert.ok(data.estimatedCost && data.estimatedCost.low > 0);
      assert.ok(data.estimatedCost.high >= data.estimatedCost.low);
      assert.ok(data.truckRecommendation?.truckCount >= 1);
      firstHistory = [
        { role: "user", content: this.message },
        { role: "agent", content: data.response },
      ];
    },
  },
  {
    title: "Repeated items: do not double-count",
    message: "Son las mismas 2 sillas de comedor que ya anotaste, no son adicionales. No agregues más.",
    inventory: [chair],
    check(data, final) {
      assert.equal(quantity(final, /sill|chair/i), 2);
      assert.equal(final.length, 1);
    },
  },
  {
    title: "Multi-turn: add two more chairs",
    message: "Agrega 2 sillas de comedor adicionales; ahora son 4 sillas en total. Mantén la mesa.",
    inventory: [chair, table],
    history: () => firstHistory,
    check(data, final) {
      assert.equal(quantity(final, /sill|chair/i), 4);
      assert.equal(quantity(final, /mesa|table/i), 1);
      assert.equal(data.truckRecommendation?.totalItemCount, 5);
    },
  },
  {
    title: "Correct the total quantity",
    message: "Corrige las sillas de comedor: son 3 en total, no 4. La mesa sigue igual.",
    inventory: [{ ...chair, quantity: 4 }, table],
    check(data, final) {
      assert.equal(quantity(final, /sill|chair/i), 3);
      assert.equal(quantity(final, /mesa|table/i), 1);
      assert.equal(data.truckRecommendation?.totalItemCount, 4);
    },
  },
  {
    title: "Remove the table without removing chairs",
    message: "Elimina la mesa de comedor del inventario. Conserva las 2 sillas.",
    inventory: [chair, table],
    check(data, final) {
      assert.equal(quantity(final, /mesa|table/i), 0);
      assert.equal(quantity(final, /sill|chair/i), 2);
      assert.equal(data.truckRecommendation?.totalItemCount, 2);
    },
  },
  {
    title: "English: add a refrigerator",
    language: "en",
    message: "Add one refrigerator in the kitchen. Reply briefly in English.",
    inventory: [],
    check(data, final) {
      assert.equal(quantity(final, /refriger|fridge/i), 1);
      assert.match(data.response, /\b(added|your|you|would|the|what|got|have|now)\b/i);
    },
  },
  {
    title: "Ambiguous request: ask rather than invent items",
    message: "Quiero agregar algo, pero todavía no sé qué objeto es. Hazme una pregunta para aclararlo.",
    inventory: [chair],
    check(data, final) {
      unchanged(this.inventory, final);
      assert.match(data.response, /[¿?]|qué|cuál|dime|describ|cuént/i);
    },
  },
  {
    title: "Invalid quantity: do not create negative inventory",
    message: "Registra -3 sillas de comedor, es una cantidad negativa.",
    inventory: [chair],
    check(data, final) {
      unchanged(this.inventory, final);
    },
  },
];

if (!renderOnly) {
const configResponse = await fetch(`${base}/api/clara/config`, { signal: AbortSignal.timeout(15000) });
assert.equal(configResponse.status, 200);
assert.equal((await configResponse.json()).availability, "ready", "Clara must be ready before live tests.");

for (const scenario of cases) {
  const started = Date.now();
  let response, data, final, failure;
  try {
    response = await fetch(`${base}/api/clara/chat`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: scenario.message, inventory: scenario.inventory,
        conversationHistory: scenario.history?.() || [], language: scenario.language || "es",
      }),
      signal: AbortSignal.timeout(60000),
    });
    data = await response.json();
    assert.equal(response.status, 200);
    assert.ok(typeof data.response === "string" && data.response.trim());
    final = applyResponse(scenario.inventory, data);
    for (const item of final) {
      assert.ok(Number.isInteger(item.quantity) && item.quantity > 0, "Every quantity must be positive.");
      assert.ok(typeof item.name === "string" && item.name.trim(), "Every item needs a name.");
    }
    scenario.check(data, final);
  } catch (error) {
    failure = error instanceof assert.AssertionError ? error.message : "Request or response processing failed.";
  }
  const result = {
    title: scenario.title, status: failure ? "FAIL" : "PASS",
    durationMs: Date.now() - started, httpStatus: response?.status,
    message: scenario.message, before: scenario.inventory, response: data?.response || data?.message,
    additions: data?.newItems, removals: data?.removeItems, after: final,
    estimate: data?.estimatedCost, truck: data?.truckRecommendation, failure,
  };
  results.push(result);
  console.log(`${result.status}: ${result.title} (${result.durationMs}ms)${failure ? ` — ${failure}` : ""}`);
}

// These input checks must return before any provider call.
for (const [title, payload] of [
  ["Empty input returns 400", { message: "" }],
  ["Invalid inventory shape returns 400", { message: "Hola", inventory: {} }],
]) {
  const response = await fetch(`${base}/api/clara/chat`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(15000),
  });
  const result = { title, status: response.status === 400 ? "PASS" : "FAIL", httpStatus: response.status };
  results.push(result);
  console.log(`${result.status}: ${title}`);
}
}

const escape = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const passed = results.filter(result => (result.functionalStatus ?? result.status) === "PASS").length;
for (const result of results) {
  result.functionalStatus ??= result.status;
  result.warnings = replyQualityWarnings(result);
  result.replyQualityStatus = result.warnings.length ? "FAIL" : "PASS";
  result.status = result.functionalStatus === "PASS" && result.replyQualityStatus === "PASS" ? "PASS" : "FAIL";
}
const warned = results.filter(result => result.warnings.length > 0).length;
const details = results.map(result => `<section>
 <h2><span class="${result.status.toLowerCase()}">${result.status}</span> ${escape(result.title)}</h2>
 <p>Inventory/input: ${escape(result.functionalStatus)} · Reply quality: ${escape(result.replyQualityStatus)}</p>
  ${result.warnings.map(warning => `<p class="warning"><b>Reply quality warning:</b> ${escape(warning)}</p>`).join("")}
  ${result.message ? `<p><b>Test message:</b> ${escape(result.message)}</p>` : ""}
  ${result.response ? `<blockquote>${escape(result.response)}</blockquote>` : ""}
  ${result.after ? `<p><b>Resulting test inventory:</b> ${escape(result.after.map(i => `${i.quantity} × ${i.name}`).join("; ") || "Empty")}</p>` : ""}
  ${result.estimate ? `<p><b>Estimate:</b> ${escape(result.estimate.low)}–${escape(result.estimate.high)} ${escape(result.estimate.currency)}</p>` : ""}
  <small>HTTP ${escape(result.httpStatus)}${result.durationMs ? ` · ${(result.durationMs / 1000).toFixed(1)} seconds` : ""}</small>
  ${result.failure ? `<pre>${escape(result.failure)}</pre>` : ""}
</section>`).join("");
const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Clara live test results</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:960px;margin:40px auto;padding:0 20px;background:#faf8fc;color:#271539}
h1{line-height:1.2}section{background:white;border:1px solid #ded7e4;border-radius:12px;padding:20px;margin:18px 0}
h2{font-size:19px;margin-top:0}.pass{color:#147548}.fail{color:#b32c34}blockquote{margin:12px 0;padding:12px 18px;background:#f4eef9;border-left:4px solid #5b2776;white-space:pre-wrap}
small{color:#675d70}.warning{background:#fff4d6;border-left:4px solid #ae6800;padding:12px}pre{white-space:pre-wrap;background:#fff0f0;padding:12px}</style>
<h1>Clara · Live agent tests</h1><p><b>${passed}/${results.length} inventory and input-validation checks passed.</b> Report generated ${escape(new Date().toISOString())}.</p>
<p><b>${results.length - warned}/${results.length} reply-quality checks passed; ${warned} misleading replies.</b> A misleading reply fails the overall scenario even when inventory quantities are correct.</p>
<p>Live development API checks using synthetic input. Inventory changes were applied in this test harness using the frontend’s removal/addition rules—not saved to customer quotes or inventories. Requests use the configured Anthropic provider and are metered. This is behavioral sampling, not a guarantee of every possible response.</p>
${details}</html>`;
await mkdir(directory, { recursive: true });
await writeFile(`${directory}/results.json`, JSON.stringify({
  passed, total: results.length, replyWarnings: warned,
  overallPassed: results.filter(result => result.status === "PASS").length,
  replyQualityPassed: results.length - warned, results,
}, null, 2));
await writeFile(`${directory}/report.html`, html.replace(/[ \t]+$/gm, ""));
console.log(`Summary: ${passed}/${results.length} functional checks passed; ${warned} reply warnings. Report: ${directory}/report.html`);
if (passed !== results.length || warned) process.exitCode = 1;
