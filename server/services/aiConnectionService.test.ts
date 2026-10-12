import test from "node:test";
import assert from "node:assert/strict";
import { createAiConnectionService } from "./aiConnectionService";
import type { AiCreateResponse } from "../aiProvider";

const configured = () => ({
  AI_INTEGRATIONS_ANTHROPIC_API_KEY: "synthetic-claude",
  AI_INTEGRATIONS_ANTHROPIC_BASE_URL: "https://claude.example/v1",
  AI_INTEGRATIONS_OPENAI_API_KEY: "synthetic-openai",
  AI_INTEGRATIONS_OPENAI_BASE_URL: "https://openai.example/v1",
});
const ok = (model: string): AiCreateResponse => ({
  model, choices: [{ message: { role: "assistant", content: "OK" } }],
});

test("changing Claude source invalidates proof and probes the explicitly selected source", async () => {
  let source: "anthropic_direct" | "replit_managed" = "anthropic_direct";
  const seen: string[] = [];
  const service = createAiConnectionService({
    env: () => ({ ...configured(), ANTHROPIC_API_KEY: "synthetic-direct" }),
    credentialSource: () => source,
    probe: async (_, model, __, selected) => { seen.push(selected!); return ok(model); },
  });
  assert.deepEqual(service.getStatus().anthropicSources, { anthropic_direct: true, replit_managed: true });
  await service.checkConnections();
  assert.equal(service.getStatus().anthropicSource, "anthropic_direct");
  source = "replit_managed";
  assert.equal(service.getStatus().liveConnected, null);
  assert.equal(service.getStatus().providers[0].credentialSource, "replit_managed");
  await service.checkConnections();
  assert.deepEqual(seen, ["anthropic_direct", "anthropic_direct", "replit_managed", "replit_managed"]);
});

test("an in-flight check from the previous source cannot establish proof for the new source", async () => {
  let source: "anthropic_direct" | "replit_managed" = "anthropic_direct";
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const service = createAiConnectionService({
    env: () => ({ ...configured(), ANTHROPIC_API_KEY: "synthetic-direct" }),
    credentialSource: () => source,
    probe: async (_, model) => { await gate; return ok(model); },
  });
  const pending = service.checkConnections();
  source = "replit_managed";
  release();
  const result = await pending;
  assert.equal(result.anthropicSource, "replit_managed");
  assert.equal(result.liveConnected, null);
});

test("explicit invalidation prevents old proof returning when switching back to a source", async () => {
  const service = createAiConnectionService({ env: configured, probe: async (_, model) => ok(model) });
  await service.checkConnections();
  service.invalidate();
  assert.equal(service.getStatus().liveConnected, null);
  assert.deepEqual(service.getStatus().providers.map(provider => provider.state), ["not_checked", "not_checked"]);
});

test("direct credentials are readiness only and rotation/removal invalidate live proof", async () => {
  const env: NodeJS.ProcessEnv = { ANTHROPIC_API_KEY: "synthetic-direct" };
  const service = createAiConnectionService({ env: () => env, probe: async (_, model) => ok(model) });
  assert.equal(service.getStatus().liveConnected, null);
  assert.equal(service.getStatus().providers[0].credentialSource, "anthropic_direct");
  assert.deepEqual((await service.checkConnections()).providers.map(p => p.state), ["connected", "not_configured"]);
  env.ANTHROPIC_API_KEY = "rotated-direct";
  assert.equal(service.getStatus().liveConnected, null);
  await service.checkConnections();
  delete env.ANTHROPIC_API_KEY;
  assert.equal(service.getStatus().liveConnected, false);
  assert.doesNotMatch(JSON.stringify(service.getStatus()), /synthetic-direct|rotated-direct/);
});

test("real probe adapter uses direct Claude while OpenAI fails independently", async () => {
  const previous = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    if (url === "https://api.anthropic.com/v1/messages") {
      assert.equal(new Headers(init?.headers).get("x-api-key"), "synthetic-direct");
      return Response.json({ model: "claude-sonnet-5-5",
        content: [{ type: "text", text: "OK" }], stop_reason: "end_turn" });
    }
    return new Response("synthetic-openai synthetic-direct", { status: 401 });
  };
  try {
    const service = createAiConnectionService({ env: () => ({
      ANTHROPIC_API_KEY: "synthetic-direct",
      AI_INTEGRATIONS_OPENAI_API_KEY: "synthetic-openai",
      AI_INTEGRATIONS_OPENAI_BASE_URL: "https://openai.example/v1",
    }) });
    const result = await service.checkConnections();
    assert.deepEqual(result.providers.map(p => p.state), ["connected", "failed"]);
    assert.equal(calls.length, 2);
    assert.doesNotMatch(JSON.stringify(result), /synthetic-direct|synthetic-openai|https:/);
  } finally {
    globalThis.fetch = previous;
  }
});

test("direct in-flight proof cannot survive key rotation", async () => {
  const env = { ANTHROPIC_API_KEY: "synthetic-direct" };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const service = createAiConnectionService({ env: () => env, probe: async (_, model) => {
    await gate;
    return ok(model);
  } });
  const pending = service.checkConnections();
  env.ANTHROPIC_API_KEY = "rotated";
  release();
  assert.equal((await pending).liveConnected, null);
});

test("missing configuration is never connected and makes no provider requests", async () => {
  let calls = 0;
  const service = createAiConnectionService({ env: () => ({}), probe: async () => { calls++; return ok("x"); } });
  const status = await service.checkConnections();
  assert.equal(calls, 0);
  assert.equal(status.liveConnected, false);
  assert.deepEqual(status.providers.map(p => p.state), ["not_configured", "not_configured"]);
});

test("credential presence alone does not establish a live connection", () => {
  const service = createAiConnectionService({ env: configured });
  assert.equal(service.getStatus().connected, true);
  assert.equal(service.getStatus().liveConnected, null);
  assert.deepEqual(service.getStatus().providers.map(p => p.state), ["not_checked", "not_checked"]);
});

test("independent successful probes verify both models", async () => {
  const service = createAiConnectionService({ env: configured, probe: async (_, model) => ok(model) });
  const status = await service.checkConnections();
  assert.equal(status.liveConnected, true);
  assert.deepEqual(status.providers.map(p => p.state), ["connected", "connected"]);
  assert.ok(status.checkedAt);
  assert.ok(status.providers.every(p => p.returnedModel === p.model));
});

test("OpenAI success does not disguise Anthropic failure or expose raw errors", async () => {
  const service = createAiConnectionService({ env: configured, probe: async (provider, model) => {
    if (provider === "anthropic") throw new Error("private-provider-content synthetic-claude");
    return ok(model);
  } });
  const status = await service.checkConnections();
  assert.deepEqual(status.providers.map(p => p.state), ["failed", "connected"]);
  assert.equal(status.liveConnected, true);
  assert.doesNotMatch(JSON.stringify(status), /synthetic-claude|private-provider-content|https:/);
});

test("fallback and empty responses cannot establish independent connectivity", async () => {
  for (const response of [{ ...ok("x"), fallbackUsed: true }, {
    model: "x", choices: [{ message: { role: "assistant" as const, content: "" } }],
  }]) {
    const service = createAiConnectionService({ env: configured, probe: async () => response });
    assert.deepEqual((await service.checkConnections()).providers.map(p => p.state), ["failed", "failed"]);
  }
});

test("concurrent checks are coalesced and repeated checks use a bounded cache", async () => {
  let calls = 0;
  let time = 1000;
  const service = createAiConnectionService({ env: configured, now: () => time, ttlMs: 60,
    probe: async (_, model) => { calls++; await Promise.resolve(); return ok(model); } });
  await Promise.all([service.checkConnections(), service.checkConnections()]);
  await service.checkConnections();
  assert.equal(calls, 2);
  time += 61;
  assert.deepEqual(service.getStatus().providers.map(p => p.state), ["not_checked", "not_checked"]);
  assert.equal(service.getStatus().liveConnected, null);
  await service.checkConnections();
  assert.equal(calls, 4);
});

test("credential rotation immediately invalidates previous green status", async () => {
  const env = configured();
  const service = createAiConnectionService({ env: () => env, probe: async (_, model) => ok(model) });
  await service.checkConnections();
  env.AI_INTEGRATIONS_ANTHROPIC_API_KEY = "rotated";
  assert.equal(service.getStatus().liveConnected, null);
});

test("missing provider stays unconfigured when the other provider passes", async () => {
  const env: NodeJS.ProcessEnv = configured();
  delete env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL;
  const service = createAiConnectionService({ env: () => env, probe: async (_, model) => ok(model) });
  assert.deepEqual((await service.checkConnections()).providers.map(p => p.state), ["not_configured", "connected"]);
});

test("real probe adapter isolates provider transports instead of falling back", async () => {
  const previous = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async input => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (url.startsWith("https://claude.example/")) {
      return new Response("synthetic unavailable", { status: 503 });
    }
    return new Response(JSON.stringify({
      ...ok("gpt-5"), id: "synthetic", object: "chat.completion",
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const service = createAiConnectionService({ env: configured });
    assert.deepEqual((await service.checkConnections()).providers.map(p => p.state), ["failed", "connected"]);
    assert.equal(calls.filter(url => url.startsWith("https://claude.example/")).length, 1);
    assert.equal(calls.filter(url => url.startsWith("https://openai.example/")).length, 1);
  } finally {
    globalThis.fetch = previous;
  }
});

test("an in-flight response cannot overwrite a newly rotated credential state", async () => {
  const env = configured();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const service = createAiConnectionService({ env: () => env,
    probe: async (_, model) => { await gate; return ok(model); } });
  const pending = service.checkConnections();
  env.AI_INTEGRATIONS_OPENAI_API_KEY = "rotated";
  release();
  assert.equal((await pending).liveConnected, null);
  assert.deepEqual(service.getStatus().providers.map(p => p.state), ["not_checked", "not_checked"]);
});
