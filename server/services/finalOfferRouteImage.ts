import { createHash } from "node:crypto";
import sharp from "sharp";
import { assertOutboundAllowed } from "../migrationSafety";

export type OfferRouteImage = {
  state: "ready"; provider: "geoapify"; dataUrl: string; sha256: string;
  inputHash: string; width: number; height: number; attribution: string;
} | { state: "unavailable"; reason: "disabled" | "paused" | "not_configured" | "unavailable" };
export const routeImageAttribution = "© OpenStreetMap contributors · Powered by Geoapify";
export const routeInputHash = (from: string, to: string) =>
  createHash("sha256").update(JSON.stringify([from, to])).digest("hex");

export function routeImagesEnabled(env = process.env) {
  return env.GEOAPIFY_ROUTE_IMAGES_ENABLED === "true";
}

type Dependencies = {
  env?: NodeJS.ProcessEnv; fetch?: typeof fetch;
  reserve?: () => Promise<void>; outbound?: () => void;
};
const point = (p: any): p is number[] => Array.isArray(p) && p.length === 2 &&
  p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 85;

/** Precision-6 encoding retains every returned road vertex; never draw A→B instead. */
function polyline(points: number[][]) {
  let x = 0, y = 0, result = "";
  for (const p of points) {
    const nextX = Math.round(p[1] * 1e6), nextY = Math.round(p[0] * 1e6);
    for (const delta of [nextX - x, nextY - y]) {
      let value = delta < 0 ? ~(delta << 1) : delta << 1;
      while (value >= 32) { result += String.fromCharCode((32 | (value & 31)) + 63); value >>>= 5; }
      result += String.fromCharCode(value + 63);
    }
    x = nextX; y = nextY;
  }
  return result;
}

async function limitedBytes(response: Response, limit: number) {
  if (!response.ok || Number(response.headers.get("content-length")) > limit || !response.body)
    throw new Error("PROVIDER_RESPONSE");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) throw new Error("PROVIDER_SIZE");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}

/** No provider calls unless enabled, approved, configured AND outbound is released.
 * Dependency injection is server/test-only; no URL/credentials accepted from HTTP.
 * A failure freezes a textual fallback; there are no automatic metered retries.
 */
export async function prepareRouteImage(from: string, to: string, deps: Dependencies = {}): Promise<OfferRouteImage> {
  const env = deps.env || process.env;
  if (!routeImagesEnabled(env)) return { state: "unavailable", reason: "disabled" };
  if (env.GEOAPIFY_ROUTE_IMAGES_APPROVED !== "true" || !env.GEOAPIFY_API_KEY)
    return { state: "unavailable", reason: "not_configured" };
  try { (deps.outbound || (() => assertOutboundAllowed("Route image")))(); }
  catch { return { state: "unavailable", reason: "paused" }; }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    if (!from.trim() || !to.trim() || from.length > 1000 || to.length > 1000) throw new Error("ADDRESS");
    await (deps.reserve || reserveRouteImageBudget)();
    const request = async (path: string, params: Record<string, string>, png = false) => {
      const url = new URL(path, "https://api.geoapify.com");
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      url.searchParams.set("apiKey", env.GEOAPIFY_API_KEY!);
      if (url.href.length > 12_000) throw new Error("PROVIDER_INPUT_SIZE");
      const response = await (deps.fetch || fetch)(url, { signal: controller.signal, redirect: "error",
        headers: { Accept: png ? "image/png" : "application/json" } });
      if (png && !response.headers.get("content-type")?.toLowerCase().startsWith("image/png"))
        throw new Error("PROVIDER_CONTENT_TYPE");
      const bytes = await limitedBytes(response, png ? 300_000 : 500_000);
      return png ? bytes : JSON.parse(bytes.toString("utf8"));
    };
    const geocode = async (text: string) => {
      const result = await request("/v1/geocode/search", { text, lang: "es", filter: "countrycode:mx", limit: "2" });
      const features = result.features || [];
      const candidates = features.filter((f: any) => point(f.geometry?.coordinates) &&
        f.properties?.country_code === "mx" && f.properties?.rank?.confidence >= 0.95 &&
        ["building", "amenity", "street"].includes(f.properties?.result_type));
      if (candidates.length !== 1) throw new Error("AMBIGUOUS_GEOCODING");
      return candidates[0].geometry.coordinates as number[];
    };
    // Independently geocode raw saved addresses; do not repurpose Google results.
    const a = await geocode(from), b = await geocode(to);
    const road = await request("/v1/routing", { waypoints: `${a[1]},${a[0]}|${b[1]},${b[0]}`, mode: "drive" });
    const feature = road.features?.[0], geometry = feature?.geometry;
    // A single connected line only; joining disconnected legs would invent a road.
    const points = geometry?.type === "LineString" ? geometry.coordinates :
      geometry?.type === "MultiLineString" && geometry.coordinates?.length === 1 ? geometry.coordinates[0] : null;
    if (!Array.isArray(points) || points.length < 3 || points.length > 10_000 || !points.every(point) ||
        !Number.isFinite(feature.properties?.distance) || feature.properties.distance <= 0 ||
        feature.properties.distance > 5_000_000) throw new Error("INVALID_DRIVING_ROUTE");
    const marker = (p: number[], label: string) =>
      `lonlat:${p[0]},${p[1]};type:circle;color:#4E2069;size:44;contentsize:24;text:${label}`;
    const image = await request("/v1/staticmap", { style: "osm-carto", width: "1024", height: "512",
      format: "png", lang: "es", scaleFactor: "1",
      geometry: `polyline6:${polyline(points)};linecolor:#4E2069;linewidth:6`,
      marker: `${marker(points[0], "A")}|${marker(points.at(-1)!, "B")}` }, true);
    const processor = sharp(image, { limitInputPixels: 1024 * 512 });
    const meta = await processor.metadata();
    if (meta.format !== "png" || meta.width !== 1024 || meta.height !== 512) throw new Error("INVALID_PNG");
    const bytes = await processor.png().toBuffer();
    if (bytes.length > 300_000) throw new Error("PNG_TOO_LARGE");
    return { state: "ready", provider: "geoapify", dataUrl: `data:image/png;base64,${bytes.toString("base64")}`,
      sha256: createHash("sha256").update(bytes).digest("hex"), inputHash: routeInputHash(from, to),
      width: 1024, height: 512, attribution: routeImageAttribution };
  } catch {
    // No raw exception/URL logging: provider errors can contain keys or addresses.
    return { state: "unavailable", reason: "unavailable" };
  } finally { clearTimeout(timer); }
}

async function reserveRouteImageBudget() {
  // Shared rolling ledger, across workers/restarts. Conservative generation cap,
  // not a claim of a contractual provider credit/spend cap. No schema installation.
  const { ledgerTransaction, reserveBudget } = await import("./quoteAbuseBudgets");
  await ledgerTransaction(tx => reserveBudget(tx, [
    { key: "geoapify-route-generation-daily", window: 86_400_000, max: 5, cost: 1, safety: true },
    { key: "geoapify-route-generation-minute", window: 60_000, max: 1, cost: 1, safety: true },
  ]));
}
