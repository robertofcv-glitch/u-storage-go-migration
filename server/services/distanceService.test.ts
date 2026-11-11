import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calculateDistance, calculateDrivingRoute, decodeDrivingPath, distanceFailureStatus, getDefaultTrafficDeparture, TRAFFIC_TIMEZONE, type DistanceErrorCode } from "./distanceService";

const env = { GOOGLE_PLACES_API_KEY: "test-only-key" };
const from = "Palacio de Bellas Artes, Ciudad de México";
const to = "Museo Nacional de Antropología, Ciudad de México";
const now = () => new Date("2026-10-07T18:00:00Z");
const departureTime = "2026-10-08T14:00:00.000Z";
const response = (body: unknown, status = 200): typeof fetch =>
  async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("read-only route geometry", () => {
  const encodedPolyline = "_p~iF~ps|U_ulLnnqC_mqNvxq`@";
  it("returns matched metrics, geometry and the unchanged traffic departure from one response", async () => {
    let calls = 0;
    const result = await calculateDrivingRoute(from, to, { env, now, fetcher: async (_url, init) => {
      calls++;
      assert.equal(new Headers(init?.headers).get("X-Goog-FieldMask"),
        "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.polylineQuality, "OVERVIEW");
      assert.equal(body.polylineEncoding, "ENCODED_POLYLINE");
      assert.equal(body.departureTime, departureTime);
      return new Response(JSON.stringify({ routes: [{ distanceMeters: 7341, duration: "1221.5s", polyline: { encodedPolyline } }] }));
    } });
    assert.equal(calls, 1);
    assert.deepEqual(result, { success: true, distanceKm: 7.34, durationMinutes: 21, departureTime,
      timeZone: TRAFFIC_TIMEZONE, path: [{ lat: 38.5, lng: -120.2 }, { lat: 40.7, lng: -120.95 }, { lat: 43.252, lng: -126.453 }] });
  });
  for (const geometry of [undefined, "", "??", "????", "~~~~~~~", "!!!!", "_p~iF~ps|U_", "?".repeat(100001)]) {
    it(`rejects unusable geometry (${String(geometry).slice(0, 16)}) without fallback metrics`, async () => {
      const result = await calculateDrivingRoute(from, to, { env, now,
        fetcher: response({ routes: [{ distanceMeters: 100, duration: "60s", polyline: { encodedPolyline: geometry } }] }) });
      assert.equal(result.success, false);
      if (!result.success) {
        assert.equal(result.code, "INVALID_RESPONSE");
        assert.equal(result.distanceKm, null);
        assert.equal(result.durationMinutes, null);
      }
    });
  }
  it("rejects out-of-range coordinates and too many points", () => {
    assert.equal(decodeDrivingPath("_p~iF~ps|U" + "_".repeat(8)), null);
    assert.equal(decodeDrivingPath(encodedPolyline + "??".repeat(10000)), null);
  });
  it("keeps the existing explicit provider failure contract", async () => {
    for (const [body, status, code] of [[{ routes: [] }, 200, "NO_ROUTE"], [{}, 429, "RATE_LIMITED"], [{}, 500, "PROVIDER_UNAVAILABLE"]] as const) {
      const result = await calculateDrivingRoute(from, to, { env, fetcher: response(body, status) });
      assert.equal(result.success, false);
      if (!result.success) assert.equal(result.code, code);
    }
  });
});

describe("Google Routes driving distance and time", () => {
  it("uses server headers, address waypoints, traffic and only the necessary fields", async () => {
    const fetcher: typeof fetch = async (url, init) => {
      assert.equal(url, "https://routes.googleapis.com/directions/v2:computeRoutes");
      assert.equal(String(url).includes("test-only-key"), false);
      assert.equal(init?.method, "POST");
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("X-Goog-Api-Key"), env.GOOGLE_PLACES_API_KEY);
      assert.equal(headers.get("X-Goog-FieldMask"), "routes.distanceMeters,routes.duration");
      assert.deepEqual(JSON.parse(String(init?.body)), {
        origin: { address: from }, destination: { address: to },
        travelMode: "DRIVE", routingPreference: "TRAFFIC_AWARE",
        departureTime,
        computeAlternativeRoutes: false, units: "METRIC",
      });
      assert.ok(init?.signal);
      return new Response(JSON.stringify({ routes: [{ distanceMeters: 7341, duration: "1221.5s" }] }));
    };
    assert.deepEqual(await calculateDistance(` ${from} `, to, { env, fetcher, now }), {
      success: true, distanceKm: 7.34, durationMinutes: 21,
      departureTime, timeZone: TRAFFIC_TIMEZONE,
    });
  });

  it("does not call Google for missing configuration or invalid inputs", async () => {
    const fetcher: typeof fetch = async () => { assert.fail("Should not fetch"); };
    const missing = await calculateDistance(from, to, { env: {}, fetcher });
    assert.equal(missing.success, false);
    if (!missing.success) assert.equal(missing.code, "NOT_CONFIGURED");
    for (const address of ["", " ", null, 42]) {
      const result = await calculateDistance(address as string, to, { env, fetcher });
      assert.equal(result.success, false);
      if (!result.success) assert.equal(result.code, "INVALID_ADDRESS");
    }
  });

  for (const [reason, code] of [
    ["SERVICE_DISABLED", "ROUTES_NOT_ENABLED"],
    ["API_KEY_SERVICE_BLOCKED", "KEY_RESTRICTED"],
    ["BILLING_DISABLED", "BILLING_DISABLED"],
  ] as const) {
    it(`reports ${code} without leaking the upstream error`, async () => {
      const result = await calculateDistance(from, to, {
        env, fetcher: response({ error: { message: "private upstream content", details: [{ reason }] } }, 403),
      });
      assert.equal(result.success, false);
      if (!result.success) {
        assert.equal(result.code, code);
        assert.equal(result.distanceKm, null);
        assert.equal(result.durationMinutes, null);
        assert.equal(result.error.includes("private upstream content"), false);
        assert.equal(result.error.includes(env.GOOGLE_PLACES_API_KEY), false);
        assert.equal(distanceFailureStatus(result.code), 503);
      }
    });
  }

  for (const [status, code] of [[400, "INVALID_ADDRESS"], [401, "REQUEST_DENIED"], [403, "REQUEST_DENIED"], [429, "RATE_LIMITED"], [500, "PROVIDER_UNAVAILABLE"]] as const) {
    it(`handles upstream HTTP ${status}`, async () => {
      const result = await calculateDistance(from, to, { env, fetcher: response({}, status) });
      assert.equal(result.success, false);
      if (!result.success) assert.equal(result.code, code);
    });
  }

  it("returns no invented values when no route exists", async () => {
    const result = await calculateDistance(from, to, { env, fetcher: response({ routes: [] }) });
    assert.equal(result.success, false);
    if (!result.success) {
      assert.equal(result.code, "NO_ROUTE");
      assert.equal(result.distanceKm, null);
      assert.equal(result.durationMinutes, null);
      assert.equal(distanceFailureStatus(result.code), 422);
    }
  });

  for (const route of [
    {}, { distanceMeters: -1, duration: "60s" },
    { distanceMeters: "1000", duration: "60s" },
    { distanceMeters: 1000, duration: "invalid" },
    { distanceMeters: 1000, duration: "-60s" },
    { distanceMeters: 1000, duration: "60" },
    { distanceMeters: null, duration: "60s" },
  ]) {
    it(`rejects incomplete/malformed route ${JSON.stringify(route)}`, async () => {
      const result = await calculateDistance(from, to, { env, fetcher: response({ routes: [route] }) });
      assert.equal(result.success, false);
      if (!result.success) assert.equal(result.code, "INVALID_RESPONSE");
    });
  }

  it("allows a verified zero-length route and rounds short drives up", async () => {
    assert.deepEqual(await calculateDistance(from, from, { env, now, fetcher: response({ routes: [{ distanceMeters: 0, duration: "0s" }] }) }),
      { success: true, distanceKm: 0, durationMinutes: 0, departureTime, timeZone: TRAFFIC_TIMEZONE });
    assert.deepEqual(await calculateDistance(from, to, { env, now, fetcher: response({ routes: [{ distanceMeters: 100, duration: "1s" }] }) }),
      { success: true, distanceKm: 0.1, durationMinutes: 1, departureTime, timeZone: TRAFFIC_TIMEZONE });
  });

  it("sanitizes network failures", async () => {
    const fetcher: typeof fetch = async () => { throw new Error("private key and address"); };
    const result = await calculateDistance(from, to, { env, fetcher });
    assert.equal(result.success, false);
    if (!result.success) {
      assert.equal(result.code, "PROVIDER_UNAVAILABLE");
      assert.equal(result.error.includes("private"), false);
    }
  });

  it("bounds route request time", async () => {
    const fetcher: typeof fetch = async (_url, init) => {
      await new Promise<void>((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("unexpected delay")), 1000);
        init?.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("aborted")); }, { once: true });
      });
      throw new Error("unreachable");
    };
    const result = await calculateDistance(from, to, { env, fetcher, timeoutMs: 5 });
    assert.equal(result.success, false);
    if (!result.success) {
      assert.equal(result.code, "TIMEOUT");
      assert.equal(distanceFailureStatus(result.code), 504);
    }
  });

  it("maps remaining safe failure codes to unavailable status", () => {
    for (const code of ["REQUEST_DENIED", "INVALID_RESPONSE", "PROVIDER_UNAVAILABLE"] as DistanceErrorCode[]) {
      assert.equal(distanceFailureStatus(code), 502);
    }
    assert.equal(distanceFailureStatus("INVALID_ADDRESS"), 400);
  });
});

describe("weekday 08:00 traffic baseline in Mexico City", () => {
  for (const [instant, expected, description] of [
    ["2026-10-07T13:00:00Z", "2026-10-07T14:00:00.000Z", "uses today before 08:00"],
    ["2026-10-07T14:00:00Z", "2026-10-08T14:00:00.000Z", "advances at exactly 08:00"],
    ["2026-10-07T18:00:00Z", "2026-10-08T14:00:00.000Z", "advances after 08:00"],
    ["2026-10-09T15:00:00Z", "2026-10-12T14:00:00.000Z", "skips the weekend after Friday morning"],
    ["2026-10-10T12:00:00Z", "2026-10-12T14:00:00.000Z", "skips Saturday"],
    ["2026-10-11T12:00:00Z", "2026-10-12T14:00:00.000Z", "skips Sunday"],
    ["2026-10-10T01:00:00Z", "2026-10-12T14:00:00.000Z", "handles a different UTC date than Mexico City"],
    ["2026-10-12T01:00:00Z", "2026-10-12T14:00:00.000Z", "handles Sunday locally and Monday in UTC"],
    ["2026-10-30T18:00:00Z", "2026-11-02T14:00:00.000Z", "crosses a month boundary"],
    ["2026-12-31T18:00:00Z", "2027-01-01T14:00:00.000Z", "crosses a year boundary; weekdays do not exclude holidays"],
  ]) {
    it(description, () => {
      assert.equal(getDefaultTrafficDeparture(new Date(instant)), expected);
    });
  }
});
