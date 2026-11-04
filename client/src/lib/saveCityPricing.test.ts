import test from "node:test";
import assert from "node:assert/strict";
import { saveCityPricing } from "./saveCityPricing";

const draft = { baseRate: "100", hourlyRate: "50", perKmRate: "10", baseServiceHours: "3", includedMovers: "2" };
const ok = () => Response.json({ saved: true });

test("rejected general pricing stops truck fan-out and reports the read-only explanation", async () => {
  const requests: string[] = [];
  const request = (async (url: string) => {
    requests.push(url);
    return Response.json({ message: "La configuración está en modo de solo lectura." }, { status: 423 });
  }) as typeof fetch;
  await assert.rejects(saveCityPricing("city", {}, { one: draft, two: draft }, request), /solo lectura/);
  assert.equal(requests.length, 1);
});

test("successful save checks every response and preserves the original payloads", async () => {
  const requests: { url: string; init: RequestInit }[] = [];
  const request = (async (url: string, init: RequestInit) => { requests.push({ url, init }); return ok(); }) as typeof fetch;
  await saveCityPricing("city", { extraMoverRate: "200" }, { one: draft, two: draft }, request);
  assert.equal(requests.length, 3);
  assert.equal(requests[0].url, "/api/admin/cities/city/pricing");
  assert.equal(requests[0].init.method, "PUT");
  assert.equal(requests[1].init.method, "POST");
  assert.deepEqual(JSON.parse(requests[1].init.body as string), { ...draft, truckTypeId: "one", includedMovers: 2 });
});

test("incomplete truck edits are never silently omitted or partially coerced", async () => {
  let calls = 0;
  const request = (async () => { calls++; return ok(); }) as typeof fetch;
  for (const change of [{ baseRate: "" }, { includedMovers: "2abc" }, { includedMovers: "0" }]) {
    await assert.rejects(saveCityPricing("city", {}, { one: { ...draft, ...change } }, request), /No se guardaron cambios/);
  }
  assert.equal(calls, 0);
});

test("partial truck failure waits for in-flight saves and reports partial completion", async () => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const request = (async (_url: string, init: RequestInit) => {
    if (init.method === "PUT") return ok();
    if (JSON.parse(init.body as string).truckTypeId === "failed")
      return Response.json({ message: "Rejected truck save" }, { status: 500 });
    await held; return ok();
  }) as typeof fetch;
  let settled = false;
  const saving = saveCityPricing("city", {}, { failed: draft, delayed: draft }, request);
  const checked = assert.rejects(saving, /Guardado parcial:.*1 de 2.*Rejected truck save/);
  void saving.then(() => { settled = true; }, () => { settled = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  release(); await checked;
  assert.equal(settled, true);
});

test("non-JSON responses and network failures never count as successful saves", async () => {
  await assert.rejects(saveCityPricing("city", {}, {}, (async () => new Response("upstream error", { status: 502 })) as typeof fetch), /502/);
  await assert.rejects(saveCityPricing("city", {}, {}, (async () => { throw new Error("Connection failed"); }) as typeof fetch), /Connection failed/);
});
