import test from "node:test";
import assert from "node:assert/strict";
import { createReviewRouteLookup } from "./reviewDrivingRoute";
import type { DrivingRouteResult } from "./distanceService";

test("review lookups coalesce only identical pending saved routes, then retain hashes not route content", async () => {
  let calls = 0, time = 100;
  let release!: (result: DrivingRouteResult) => void;
  const lookup = createReviewRouteLookup(async () => {
    calls++;
    return new Promise(resolve => { release = resolve; });
  }, () => time);
  const first = lookup("quote-a", "identity-a", "from", "to");
  const second = lookup("quote-a", "identity-a", "from", "to");
  assert.equal(calls, 1);
  const result: DrivingRouteResult = { success: false, distanceKm: null, durationMinutes: null, code: "NO_ROUTE", error: "No route" };
  release(result);
  assert.deepEqual(await first, result);
  assert.deepEqual(await second, result);
  const tooSoon = await lookup("quote-a", "identity-a", "from", "to");
  assert.equal(tooSoon.success, false);
  if (!tooSoon.success) assert.equal(tooSoon.code, "RATE_LIMITED");
  time += 5001;
  const retry = lookup("quote-a", "identity-a", "from", "to");
  assert.equal(calls, 2, "completed route content is never reused from server cache");
  release(result); await retry;
  const changed = lookup("quote-a", "identity-b", "changed", "to");
  assert.equal(calls, 3); release(result); await changed;
  const another = lookup("quote-b", "identity-b", "changed", "to");
  assert.equal(calls, 4); release(result); await another;
});

test("simultaneous lookups have a global concurrency bound", async () => {
  let calls = 0;
  const releases: Array<(result: DrivingRouteResult) => void> = [];
  const lookup = createReviewRouteLookup(async () => { calls++; return new Promise(resolve => releases.push(resolve)); });
  const active = Array.from({ length: 20 }, (_, i) => lookup(`quote-${i}`, "saved", "from", "to"));
  const blocked = await lookup("extra", "saved", "from", "to");
  assert.equal(calls, 20);
  assert.equal(blocked.success, false);
  if (!blocked.success) assert.equal(blocked.code, "RATE_LIMITED");
  releases.forEach(resolve => resolve({ success: false, distanceKm: null, durationMinutes: null, code: "NO_ROUTE", error: "No route" }));
  await Promise.all(active);
});
