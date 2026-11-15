import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { prepareRouteImage, routeInputHash } from "./finalOfferRouteImage";

const env = { GEOAPIFY_ROUTE_IMAGES_ENABLED: "true", GEOAPIFY_ROUTE_IMAGES_APPROVED: "true",
  GEOAPIFY_API_KEY: "synthetic-never-live" };
const vertices = [[-99.14, 19.43], [-99.13, 19.435], [-99.12, 19.44], [-99.11, 19.45]];
async function fixture() {
  const png = await sharp({ create: { width: 1024, height: 512, channels: 3, background: "#eeeeee" } }).png().toBuffer();
  const urls: URL[] = [], options: RequestInit[] = [];
  let reserved = 0;
  const fake = async (input: any, init?: RequestInit) => {
    const url = new URL(String(input)); urls.push(url); options.push(init!);
    if (url.pathname.includes("geocode")) {
      const coordinates = urls.length === 1 ? vertices[0] : vertices.at(-1);
      return Response.json({ features: [{ properties: { country_code: "mx", result_type: "building",
        rank: { confidence: 1 } }, geometry: { coordinates } }] });
    }
    if (url.pathname.includes("routing")) return Response.json({ features: [{
      properties: { distance: 4900 }, geometry: { type: "MultiLineString", coordinates: [vertices] },
    }] });
    return new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } });
  };
  return { png, urls, options, get reserved() { return reserved; },
    deps: { env, fetch: fake as typeof fetch, outbound() {}, async reserve() { reserved++; } } };
}
test("disabled, missing approval/key and paused configuration make zero provider/budget calls", async () => {
  const f = await fixture();
  for (const settings of [{}, { ...env, GEOAPIFY_ROUTE_IMAGES_APPROVED: "false" },
    { ...env, GEOAPIFY_API_KEY: "" }]) {
    assert.equal((await prepareRouteImage("A", "B", { ...f.deps, env: settings })).state, "unavailable");
  }
  assert.deepEqual(await prepareRouteImage("A", "B", { ...f.deps, outbound() { throw new Error("paused"); } }),
    { state: "unavailable", reason: "paused" });
  assert.equal(f.urls.length, 0); assert.equal(f.reserved, 0);
});
test("independent geocoding and all road vertices produce a hashed bounded PNG; provider URLs stay server-side", async () => {
  const f = await fixture(), result = await prepareRouteImage("Synthetic A", "Synthetic B", f.deps);
  assert.equal(result.state, "ready");
  if (result.state !== "ready") return;
  assert.equal(result.inputHash, routeInputHash("Synthetic A", "Synthetic B"));
  const bytes = Buffer.from(result.dataUrl.split(",")[1], "base64");
  assert.equal(result.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal((await sharp(bytes).metadata()).width, 1024);
  assert.equal(f.urls.length, 4); assert.equal(f.reserved, 1);
  assert.ok(f.urls.every(url => url.origin === "https://api.geoapify.com"));
  assert.ok(f.options.every(init => init.redirect === "error" && init.signal));
  assert.match(f.urls[3].searchParams.get("geometry")!, /^polyline6:.+;linecolor:#4E2069/);
  assert.match(f.urls[3].searchParams.get("marker")!, /text:A\|.+text:B/);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-never-live|apiKey|https:/);
});
test("budget failure, timeouts and provider errors use text fallback without automatic retries", async () => {
  const f = await fixture();
  const blocked = await prepareRouteImage("A", "B", { ...f.deps, async reserve() { throw new Error("limit"); } });
  assert.equal(blocked.state, "unavailable"); assert.equal(f.urls.length, 0);
  let calls = 0;
  const result = await prepareRouteImage("A", "B", { ...f.deps, fetch: (async () => {
    calls++; throw new Error("timeout with private provider URL");
  }) as typeof fetch });
  assert.equal(calls, 1);
  assert.deepEqual(result, { state: "unavailable", reason: "unavailable" });
});
test("ambiguous addresses, straight-line/malformed geometry, wrong MIME and oversized streams never become route images", async () => {
  for (const scenario of ["ambiguous", "line", "disconnected", "mime", "size", "invalid-png"]) {
    const f = await fixture(), original = f.deps.fetch;
    const result = await prepareRouteImage("A", "B", { ...f.deps, fetch: (async (input: any, init: any) => {
      const path = new URL(String(input)).pathname;
      if (scenario === "ambiguous" && path.includes("geocode")) return Response.json({ features: [] });
      if (path.includes("routing") && ["line", "disconnected"].includes(scenario)) return Response.json({ features: [{
        properties: { distance: 4500 }, geometry: { type: scenario === "line" ? "LineString" : "MultiLineString",
          coordinates: scenario === "line" ? [vertices[0], vertices.at(-1)] : [[vertices[0], vertices[1]], [vertices[2], vertices[3]]] },
      }] });
      if (path.includes("staticmap")) {
        if (scenario === "mime") return new Response("<html>not a map</html>", { headers: { "content-type": "text/html" } });
        if (scenario === "size") return new Response(new Uint8Array(300_001), { headers: { "content-type": "image/png" } });
        if (scenario === "invalid-png") return new Response("invalid", { headers: { "content-type": "image/png" } });
      }
      return original(input, init);
    }) as typeof fetch });
    assert.equal(result.state, "unavailable", scenario);
  }
});
