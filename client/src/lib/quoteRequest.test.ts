import test from "node:test";
import assert from "node:assert/strict";
import { quoteRequest } from "./quoteRequest";

for (const phase of ["headers", "body"]) {
  test(`quote deadline bounds stalled ${phase}, aborts transport and ignores late completion`, async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let signal: AbortSignal | undefined;
    let finish!: (response: Response) => void;
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const fetcher: typeof fetch = async (_input, init) => {
      signal = init?.signal as AbortSignal;
      if (phase === "headers") return new Promise<Response>(resolve => { finish = resolve; });
      return new Response(new ReadableStream({ start(controller) { stream = controller; } }));
    };
    const pending = quoteRequest(fetcher, "/synthetic");
    const rejected = assert.rejects(pending, /QUOTE_REQUEST_TIMEOUT/);
    await Promise.resolve();
    t.mock.timers.tick(20_001);
    await rejected;
    assert.equal(signal?.aborted, true);
    if (phase === "headers") finish(new Response('{"quote":{"id":"late"}}'));
    else { stream.enqueue(new TextEncoder().encode('{"quote":{"id":"late"}}')); stream.close(); }
    await assert.rejects(pending, /QUOTE_REQUEST_TIMEOUT/);
  });
}

test("quote requests preserve failures, request identity and caller cancellation without replay", async () => {
  let calls = 0;
  const controller = new AbortController();
  const response = await quoteRequest(async (url, init) => {
    calls++;
    assert.equal(url, "/synthetic");
    assert.equal(init?.body, '{"quoteSessionId":"synthetic-session"}');
    assert.equal(init?.signal?.aborted, false);
    return new Response('{"code":"STORAGE_MEASUREMENTS_UNAVAILABLE"}', {
      status: 503, headers: { "X-Request-ID": "synthetic-reference" },
    });
  }, "/synthetic", { method: "POST", body: '{"quoteSessionId":"synthetic-session"}', signal: controller.signal });
  assert.equal(calls, 1);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("X-Request-ID"), "synthetic-reference");
  assert.equal((await response.json()).code, "STORAGE_MEASUREMENTS_UNAVAILABLE");
  controller.abort();
  await assert.rejects(quoteRequest(async (_url, init) => {
    assert.equal(init?.signal?.aborted, true);
    throw new Error("synthetic offline");
  }, "/synthetic", { signal: controller.signal }), /synthetic offline/);
});
