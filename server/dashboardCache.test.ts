import assert from "node:assert/strict";
import test from "node:test";
import { createQueryClient, getQueryFn } from "../client/src/lib/queryClient";

test("retired unabortable company responses cannot populate the next company cache", async () => {
  const client = createQueryClient();
  let resolveOld!: (value: string) => void;
  const old = client.fetchQuery({ queryKey: ["partner-crews", "old-company"],
    queryFn: () => new Promise<string>(resolve => { resolveOld = resolve; }) }).catch(() => "cancelled");
  await client.cancelQueries({ queryKey: ["partner-crews"] });
  client.removeQueries({ queryKey: ["partner-crews"] });
  await client.fetchQuery({ queryKey: ["partner-crews", "new-company"], queryFn: async () => "new-company-only" });
  resolveOld("old-company-only");
  await old;
  assert.equal(client.getQueryData(["partner-crews", "old-company"]), undefined);
  assert.equal(client.getQueryData(["partner-crews", "new-company"]), "new-company-only");
  client.clear();
});

test("a new account has an independent cache even when old work completes late", async () => {
  const oldClient = createQueryClient();
  const nextClient = createQueryClient();
  let resolveOld!: (value: string) => void;
  const old = oldClient.fetchQuery({ queryKey: ["client-quotes"],
    queryFn: () => new Promise<string>(resolve => { resolveOld = resolve; }) }).catch(() => "cancelled");
  await oldClient.cancelQueries();
  oldClient.clear();
  await nextClient.fetchQuery({ queryKey: ["client-quotes"], queryFn: async () => "next-account" });
  resolveOld("previous-account");
  await old;
  assert.equal(nextClient.getQueryData(["client-quotes"]), "next-account");
  assert.equal(oldClient.getQueryData(["client-quotes"]), undefined);
  nextClient.clear();
});

test("company detail edits invalidate the shared envelope without discarding unrelated cached data", async () => {
  const client = createQueryClient();
  client.setQueryData(["partner-company", "a"], { company: { description: "before" } });
  client.setQueryData(["partner-crews", "a"], []);
  await client.invalidateQueries({ queryKey: ["partner-company"] });
  assert.equal(client.getQueryState(["partner-company", "a"])?.isInvalidated, true);
  assert.equal(client.getQueryState(["partner-crews", "a"])?.isInvalidated, false);
  client.clear();
});

test("default API reads consume Query cancellation signals and keep same-origin credentials", async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let init: RequestInit | undefined;
  globalThis.fetch = async (_url, options) => { init = options; return new Response(JSON.stringify({ ok: true })); };
  try {
    await getQueryFn({ on401: "throw" })({ queryKey: ["/api/synthetic-navigation"], signal: controller.signal } as any);
    assert.equal(init?.signal, controller.signal);
    assert.equal(init?.credentials, "include");
  } finally { globalThis.fetch = originalFetch; }
});
