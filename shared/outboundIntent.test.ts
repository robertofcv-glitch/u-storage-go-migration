import test from "node:test";
import assert from "node:assert/strict";
import { sendWithIntent } from "../client/src/lib/outboundIntent";

test("manual send retries and reloads retain identity, successful later intent gets a new identity", async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = globalThis.sessionStorage;
  const values = new Map<string, string>();
  globalThis.sessionStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  } as Storage;
  const identities: string[] = [];
  let response = 503;
  globalThis.fetch = (async (_url, options) => {
    identities.push((options?.headers as Record<string, string>)["Idempotency-Key"]);
    return new Response(JSON.stringify({ message: "synthetic outcome", success: response === 200 }), { status: response });
  }) as typeof fetch;
  try {
    await assert.rejects(sendWithIntent("/fixture", { body: "Synthetic sensitive content" }));
    await assert.rejects(sendWithIntent("/fixture", { body: "Synthetic sensitive content" }));
    assert.equal(identities[0], identities[1]);
    assert.ok(!JSON.stringify([...values]).includes("Synthetic sensitive content"));
    response = 200;
    await sendWithIntent("/fixture", { body: "Synthetic sensitive content" });
    assert.equal(identities[2], identities[0]);
    assert.equal(values.size, 0);
    await sendWithIntent("/fixture", { body: "Synthetic sensitive content" });
    assert.notEqual(identities[3], identities[0]);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.sessionStorage = originalStorage;
  }
});
