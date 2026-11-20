/**
 * Server-side Google Routes API driving distance and traffic-aware travel time.
 * Never represent a default distance/time as a successful route.
 */
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { TIMEZONE_CONFIG } from "../../shared/timezone";
import type { RoutePoint } from "../../shared/reviewDrivingRoute";
import { logEvent } from "../privateLogging";
import type { DistanceErrorCode, RoutingFailureStage } from "./routingDiagnostics";
import { selectedPlaceId } from "../../shared/quoteAddressSelection";
export type { DistanceErrorCode } from "./routingDiagnostics";

export const TRAFFIC_TIMEZONE = TIMEZONE_CONFIG.DEFAULT_TIMEZONE;

/** Google driving departures must be in the future. Weekdays mean Monday–Friday. */
export function getDefaultTrafficDeparture(now = new Date()): string {
  const localDate = formatInTimeZone(now, TRAFFIC_TIMEZONE, "yyyy-MM-dd");
  // Increment calendar dates in UTC, then convert each local 08:00 using the
  // IANA timezone. Never depend on the server's own timezone or a fixed offset.
  const day = new Date(`${localDate}T00:00:00Z`);
  for (let offset = 0; offset < 8; offset++) {
    const weekday = day.getUTCDay();
    const departure = fromZonedTime(`${day.toISOString().slice(0, 10)}T08:00:00`, TRAFFIC_TIMEZONE);
    if (weekday >= 1 && weekday <= 5 && departure.getTime() > now.getTime()) {
      return departure.toISOString();
    }
    day.setUTCDate(day.getUTCDate() + 1);
  }
  throw new Error("No future weekday traffic departure found");
}

export type DistanceResult =
  | { success: true; distanceKm: number; durationMinutes: number; departureTime: string; timeZone: typeof TRAFFIC_TIMEZONE }
  | { success: false; distanceKm: null; durationMinutes: null; code: DistanceErrorCode; error: string };
export type DrivingRouteResult = (Extract<DistanceResult, { success: true }> & { path: RoutePoint[] })
  | Extract<DistanceResult, { success: false }>;

/** Decode Google's bounded encoded polyline without requiring a browser library. */
export function decodeDrivingPath(encoded: unknown): RoutePoint[] | null {
  if (typeof encoded !== "string" || encoded.length < 4 || encoded.length > 100_000) return null;
  let index = 0, lat = 0, lng = 0;
  const path: RoutePoint[] = [];
  const read = () => {
    let result = 0, shift = 0;
    while (index < encoded.length && shift <= 30) {
      const byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) return null;
      result += (byte & 31) * 2 ** shift;
      if (byte < 32) return result % 2 ? -(Math.floor(result / 2) + 1) : result / 2;
      shift += 5;
    }
    return null;
  };
  while (index < encoded.length) {
    const a = read(), b = read();
    if (a === null || b === null || path.length >= 10_000) return null;
    lat += a; lng += b;
    if (Math.abs(lat) > 9_000_000 || Math.abs(lng) > 18_000_000) return null;
    path.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return path.length >= 2 && path.some(p => p.lat !== path[0].lat || p.lng !== path[0].lng) ? path : null;
}

interface DistanceOptions {
  fromPlaceId?: string;
  toPlaceId?: string;
  env?: NodeJS.ProcessEnv;
  fetcher?: typeof fetch;
  timeoutMs?: number;
  now?: () => Date;
}

const messages: Record<DistanceErrorCode, string> = {
  INVALID_ADDRESS: "Origin and destination addresses are required.",
  NOT_CONFIGURED: "Google routing credentials are not configured.",
  ROUTES_NOT_ENABLED: "Enable Routes API in the Google Cloud project associated with this key.",
  KEY_RESTRICTED: "Allow Routes API in this Google API key's restrictions.",
  BILLING_DISABLED: "Enable billing for the Google Cloud project associated with this key.",
  REQUEST_DENIED: "Google denied the route request. Check the API key and its server-side restrictions.",
  RATE_LIMITED: "Google routing quota was exceeded. Please try again later.",
  NO_ROUTE: "No driving route was found between these addresses.",
  INVALID_RESPONSE: "Google returned an incomplete driving route.",
  TIMEOUT: "The driving route request timed out. Please try again.",
  PROVIDER_UNAVAILABLE: "Driving routes are temporarily unavailable. Please try again.",
};

function failure(code: DistanceErrorCode): DistanceResult {
  return { success: false, distanceKm: null, durationMinutes: null, code, error: messages[code] };
}

export function distanceFailureStatus(code: DistanceErrorCode): number {
  if (code === "INVALID_ADDRESS") return 400;
  if (code === "NO_ROUTE") return 422;
  if (code === "TIMEOUT") return 504;
  if (["NOT_CONFIGURED", "ROUTES_NOT_ENABLED", "KEY_RESTRICTED", "BILLING_DISABLED", "RATE_LIMITED"].includes(code)) return 503;
  return 502;
}

export async function calculateDistance(
  fromAddress: string,
  toAddress: string,
  options: DistanceOptions = {},
): Promise<DistanceResult> {
  return lookupDrivingRoute(fromAddress, toAddress, options, false);
}

export async function calculateDrivingRoute(
  fromAddress: string, toAddress: string, options: DistanceOptions = {},
): Promise<DrivingRouteResult> {
  return lookupDrivingRoute(fromAddress, toAddress, options, true) as Promise<DrivingRouteResult>;
}

async function lookupDrivingRoute(
  fromAddress: string, toAddress: string, options: DistanceOptions, geometry: boolean,
): Promise<DistanceResult | DrivingRouteResult> {
  // Per-call state, never shared between concurrent lookups. The request logger's
  // async context supplies the same generated UUID shown in the browser.
  const started = performance.now();
  let stage: RoutingFailureStage = "input";
  let providerStatus: number | undefined;
  const fail = (code: DistanceErrorCode, error?: unknown) => {
    logEvent("provider.routing_failed", {
      routingCode: code, routingStage: stage, providerStatus,
      durationMs: Math.round(performance.now() - started), error,
    }, "warn");
    return failure(code);
  };
  if (typeof fromAddress !== "string" || !fromAddress.trim() ||
      typeof toAddress !== "string" || !toAddress.trim()) {
    return fail("INVALID_ADDRESS");
  }
  if ((options.fromPlaceId !== undefined && !selectedPlaceId(options.fromPlaceId)) ||
      (options.toPlaceId !== undefined && !selectedPlaceId(options.toPlaceId))) return fail("INVALID_ADDRESS");
  stage = "configuration";
  const apiKey = (options.env ?? process.env).GOOGLE_PLACES_API_KEY;
  if (!apiKey) return fail("NOT_CONFIGURED");

  const signal = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  try {
    const departureTime = getDefaultTrafficDeparture(options.now?.() ?? new Date());
    stage = "request";
    const response = await (options.fetcher ?? fetch)(
      "https://routes.googleapis.com/directions/v2:computeRoutes",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": `routes.distanceMeters,routes.duration${geometry ? ",routes.polyline.encodedPolyline" : ""}`,
        },
        body: JSON.stringify({
          origin: options.fromPlaceId ? { placeId: options.fromPlaceId } : { address: fromAddress.trim() },
          destination: options.toPlaceId ? { placeId: options.toPlaceId } : { address: toAddress.trim() },
          travelMode: "DRIVE",
          routingPreference: "TRAFFIC_AWARE",
          departureTime,
          computeAlternativeRoutes: false,
          units: "METRIC",
          ...(geometry ? { polylineQuality: "OVERVIEW", polylineEncoding: "ENCODED_POLYLINE" } : {}),
        }),
        signal,
      },
    );
    providerStatus = response.status;
    stage = "response-decode";
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      stage = "provider-response";
      const reasons = Array.isArray(data?.error?.details)
        ? data.error.details.map((detail: { reason?: string }) => detail?.reason) : [];
      if (reasons.includes("SERVICE_DISABLED")) return fail("ROUTES_NOT_ENABLED");
      if (reasons.includes("API_KEY_SERVICE_BLOCKED")) return fail("KEY_RESTRICTED");
      if (reasons.includes("BILLING_DISABLED")) return fail("BILLING_DISABLED");
      if (response.status === 429) return fail("RATE_LIMITED");
      if (response.status === 401 || response.status === 403) return fail("REQUEST_DENIED");
      if (response.status === 400) return fail("INVALID_ADDRESS");
      return fail("PROVIDER_UNAVAILABLE");
    }
    const data = await response.json();
    stage = "route-validation";
    if (!Array.isArray(data?.routes)) return fail("INVALID_RESPONSE");
    if (data.routes.length === 0) return fail("NO_ROUTE");
    const route = data.routes[0];
    const meters = route?.distanceMeters;
    const duration = typeof route?.duration === "string" && /^\d+(?:\.\d{1,9})?s$/.test(route.duration)
      ? Number(route.duration.slice(0, -1)) : NaN;
    if (typeof meters !== "number" || !Number.isFinite(meters) || meters < 0 ||
        !Number.isFinite(duration) || duration < 0) {
      return fail("INVALID_RESPONSE");
    }
    stage = "geometry-validation";
    const path = geometry ? decodeDrivingPath(route?.polyline?.encodedPolyline) : null;
    if (geometry && !path) return fail("INVALID_RESPONSE");
    return {
      success: true,
      distanceKm: Math.round(meters / 10) / 100,
      // Round up so short non-zero routes aren't shown as a zero-minute drive.
      durationMinutes: Math.ceil(duration / 60),
      departureTime,
      timeZone: TRAFFIC_TIMEZONE,
      ...(geometry ? { path: path! } : {}),
    };
  } catch (error) {
    return fail(signal.aborted ? "TIMEOUT" : "PROVIDER_UNAVAILABLE", error);
  }
}
