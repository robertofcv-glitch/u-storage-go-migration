import assert from "node:assert/strict";
import test from "node:test";
import { createAnthropicSourceService } from "./anthropicSourceService";

const env = {
  ANTHROPIC_API_KEY: "synthetic-personal",
  AI_INTEGRATIONS_ANTHROPIC_API_KEY: "synthetic-managed",
  AI_INTEGRATIONS_ANTHROPIC_BASE_URL: "https://managed.example/v1",
};

test("preserves personal source until explicitly saved, and reloads persisted selection", async () => {
  let saved: string | undefined;
  const options = { read: async () => saved, write: async (value: string) => { saved = value; }, env: () => env };
  const service = createAnthropicSourceService(options);
  assert.equal(await service.get(), "anthropic_direct");
  assert.equal(await service.set("replit_managed"), true);
  assert.equal(await createAnthropicSourceService(options).get(), "replit_managed");
  assert.equal(await service.set("anthropic_direct"), true);
  assert.equal(await service.get(), "anthropic_direct");
});

test("unavailable sources cannot be saved and do not overwrite the existing choice", async () => {
  let writes = 0;
  const service = createAnthropicSourceService({
    read: async () => "anthropic_direct",
    write: async () => { writes++; },
    env: () => ({ ANTHROPIC_API_KEY: "synthetic-personal" }),
  });
  assert.equal(await service.set("replit_managed"), false);
  assert.equal(await service.get(), "anthropic_direct");
  assert.equal(writes, 0);
});

test("invalid stored source and failed persistence are explicit failures", async () => {
  const service = createAnthropicSourceService({
    read: async () => "invalid-source",
    write: async () => { throw new Error("Synthetic persistence failure"); },
    env: () => env,
  });
  await assert.rejects(service.get(), /Invalid saved/);
  await assert.rejects(service.set("replit_managed"), /persistence failure/);
});
