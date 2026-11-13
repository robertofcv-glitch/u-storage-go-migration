import test from "node:test";
import assert from "node:assert/strict";
import { loadClaraContext, timeClaraStage } from "./claraContext";
import { installPrivateConsole } from "../privateLogging";

test("Clara reference reads start together, retain location/pricing and never reuse stale context", async () => {
  const started: string[] = [];
  const releases: Array<() => void> = [];
  let version = 1;
  const read = (key: string, value: unknown) => {
    started.push(key);
    return new Promise<any>(resolve => releases.push(() => resolve(value)));
  };
  const database = {
    getResolvedPricing: (city?: string, country?: string) => read("pricing", { city, country, version, truckPricing: [] }),
    getActiveAiPricingPrompt: (scope?: string) => read("prompt", { scope, version }),
    getInventoryCategories: () => read("categories", [{ version }]),
    getInventoryRooms: () => read("rooms", [{ version }]),
    getTruckTypes: () => read("trucks", [{ version }]),
    getCatalogItems: () => read("catalog", [{ version }]),
  };
  for (version = 1; version <= 2; version++) {
    started.length = 0; releases.length = 0;
    const result = loadClaraContext(database, "Synthetic city", "MX");
    assert.deepEqual(started, ["pricing", "prompt", "categories", "rooms", "trucks", "catalog"],
      "all reads must start before any dependency resolves, not six serial round trips");
    releases.forEach(release => release());
    const value = await result;
    assert.deepEqual(value.pricing, { city: "Synthetic city", country: "MX", version, truckPricing: [] });
    assert.deepEqual(value.aiPricingPrompt, { scope: "global", version });
    assert.deepEqual(value.catalogItems, [{ version }]);
  }
});

test("Clara stage timings preserve results/errors and exclude private content", async () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  const secret = { prompt: "private prompt", inventory: "private address", apiKey: "private credential" };
  try {
    assert.equal(await timeClaraStage("clara-primary", async () => secret), secret);
    const error = new Error(JSON.stringify(secret));
    await assert.rejects(timeClaraStage("clara-recovery", async () => { throw error; }), actual => actual === error);
    const events = lines.map(line => JSON.parse(line));
    assert.deepEqual(events.map(event => [event.event, event.stage, event.result]), [
      ["clara.stage", "clara-primary", "completed"], ["clara.stage", "clara-recovery", "failed"],
    ]);
    assert.ok(events.every(event => Number.isFinite(event.durationMs) && event.durationMs >= 0));
    assert.ok(!lines.join("").includes("private"));
  } finally { restore(); }
});
