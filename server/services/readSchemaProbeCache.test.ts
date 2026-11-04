import test from "node:test";
import assert from "node:assert/strict";
import { cacheUnavailableReadSchemaProbe } from "./readSchemaProbeCache";

test("unavailable read schema is reused until expiry and then recovers; available results stay fresh", async () => {
  let clock = 0, calls = 0, ready = false;
  const read = cacheUnavailableReadSchemaProbe(async () => { calls++; return ready; }, 5_000, () => clock);
  assert.equal(await read(), false);
  ready = true;
  clock = 4_999;
  assert.equal(await read(), false);
  assert.equal(calls, 1);
  clock = 5_000;
  assert.equal(await read(), true);
  assert.equal(calls, 2);
  ready = false;
  assert.equal(await read(), false, "an available result must not mask subsequent schema loss");
  assert.equal(calls, 3);
});

test("concurrent probes share one operation and the unavailable TTL starts at completion", async () => {
  let clock = 0, calls = 0;
  let resolve!: (ready: boolean) => void;
  const read = cacheUnavailableReadSchemaProbe(() => {
    calls++;
    return new Promise<boolean>(done => { resolve = done; });
  }, 5_000, () => clock);
  const requests = Array.from({ length: 20 }, () => read());
  await Promise.resolve();
  assert.equal(calls, 1);
  clock = 10_000;
  resolve(false);
  assert.deepEqual(await Promise.all(requests), Array(20).fill(false));
  clock = 14_999;
  assert.equal(await read(), false);
  assert.equal(calls, 1, "a slow failed probe must still get a full cooldown");
});

test("probe exceptions are preserved, deduplicated and briefly cached rather than retried in a flood", async () => {
  let clock = 0, calls = 0, failed = true;
  const error = new Error("synthetic unavailable schema");
  const read = cacheUnavailableReadSchemaProbe(async () => {
    calls++;
    if (failed) throw error;
    return true;
  }, 5_000, () => clock);
  const outcomes = await Promise.allSettled(Array.from({ length: 12 }, () => read()));
  assert.ok(outcomes.every(result => result.status === "rejected" && result.reason === error));
  assert.equal(calls, 1);
  await assert.rejects(read(), thrown => thrown === error);
  assert.equal(calls, 1);
  failed = false;
  clock = 5_000;
  assert.equal(await read(), true);
  assert.equal(calls, 2);
});

test("an exception after an expired negative entry replaces it, and independent probes never share results", async () => {
  let clock = 0, calls = 0;
  const error = new Error("synthetic probe failure");
  const read = cacheUnavailableReadSchemaProbe(async () => {
    calls++;
    if (calls === 1) return false;
    throw error;
  }, 5_000, () => clock);
  assert.equal(await read(), false);
  clock = 5_000;
  await assert.rejects(read(), thrown => thrown === error);
  clock = 9_999;
  await assert.rejects(read(), thrown => thrown === error);
  assert.equal(calls, 2);
  const other = cacheUnavailableReadSchemaProbe(async () => true);
  assert.equal(await other(), true);
});

test("authoritative recovery invalidates unavailable results immediately", async () => {
  let ready = false;
  const read = cacheUnavailableReadSchemaProbe(async () => ready);
  assert.equal(await read(), false);
  ready = true;
  read.invalidate();
  assert.equal(await read(), true);
});

test("a retired probe cannot restore stale unavailability or clear a newer in-flight inspection", async () => {
  const resolvers: Array<(ready: boolean) => void> = [];
  const read = cacheUnavailableReadSchemaProbe(() => new Promise<boolean>(resolve => resolvers.push(resolve)));
  const old = read();
  await Promise.resolve();
  read.invalidate();
  const current = read();
  await Promise.resolve();
  resolvers[0](false);
  assert.equal(await old, false);
  assert.equal(read(), current, "retired completion must not clear or override the new probe");
  resolvers[1](true);
  assert.equal(await current, true);
});
