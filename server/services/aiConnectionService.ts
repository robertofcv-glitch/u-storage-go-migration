import { createHash } from "node:crypto";
import { createAiClient, getAiProviderStatus, getAnthropicCredentialSource, getAnthropicSourceAvailability, type AiCreateResponse } from "../aiProvider";
import type { AiConnectionStatus, AiProviderId, AnthropicCredentialSource } from "../../shared/aiConnectionStatus";

type Probe = (provider: AiProviderId, model: string, env: NodeJS.ProcessEnv, source?: AnthropicCredentialSource) => Promise<AiCreateResponse>;

const credentialKeys = [
  "ANTHROPIC_API_KEY",
  "AI_INTEGRATIONS_ANTHROPIC_API_KEY", "AI_INTEGRATIONS_ANTHROPIC_BASE_URL",
  "AI_INTEGRATIONS_OPENAI_API_KEY", "AI_INTEGRATIONS_OPENAI_BASE_URL",
] as const;

async function probeProvider(provider: AiProviderId, model: string, env: NodeJS.ProcessEnv, source?: AnthropicCredentialSource) {
  // Deliberately isolate each provider: a successful fallback must NEVER turn
  // an unavailable primary provider's status green.
  const prefix = provider === "anthropic" ? "ANTHROPIC" : "OPENAI";
  const isolatedEnv: NodeJS.ProcessEnv = {};
  if (provider === "anthropic") isolatedEnv.ANTHROPIC_API_KEY = env.ANTHROPIC_API_KEY;
  for (const suffix of ["API_KEY", "BASE_URL"]) {
    const key = `AI_INTEGRATIONS_${prefix}_${suffix}`;
    isolatedEnv[key] = env[key];
  }
  return createAiClient({ env: isolatedEnv, anthropicCredentialSource: source, timeoutMs: 12_000, logger: () => {} })
    .chat.completions.create({
      model,
      messages: [{ role: "user", content: "Connection check. Reply only OK." }],
      max_tokens: 256,
    });
}

export function createAiConnectionService(options: {
  env?: () => NodeJS.ProcessEnv;
  now?: () => number;
  probe?: Probe;
  ttlMs?: number;
  credentialSource?: () => AnthropicCredentialSource | undefined;
} = {}) {
  const environment = options.env ?? (() => process.env);
  const now = options.now ?? Date.now;
  const probe = options.probe ?? probeProvider;
  const ttlMs = options.ttlMs ?? 60_000;
  const credentialSource = options.credentialSource ??
    (() => options.env ? undefined : getAnthropicCredentialSource());
  let cached: { fingerprint: string; expiresAt: number; result: AiConnectionStatus } | undefined;
  let pending: { fingerprint: string; promise: Promise<AiConnectionStatus> } | undefined;
  let revision = 0;

  // Private fingerprint invalidates old results after credential/URL rotation.
  // Neither credentials nor their hashes are returned or logged.
  const fingerprint = (env: NodeJS.ProcessEnv) => createHash("sha256")
    .update(JSON.stringify([revision, credentialSource(), ...credentialKeys.map(key => env[key] ?? "")])).digest("hex");

  function getStatus(): AiConnectionStatus {
    const env = environment();
    const source = credentialSource();
    const base = getAiProviderStatus(env, source);
    const selection = {
      anthropicSource: source ?? (base.primaryCredentialSource === "replit_managed" ? "replit_managed" : "anthropic_direct") as AnthropicCredentialSource,
      anthropicSources: getAnthropicSourceAvailability(env),
    };
    if (cached && cached.fingerprint === fingerprint(env) && cached.expiresAt > now()) {
      return { ...base, ...cached.result, ...selection };
    }
    return {
      ...base,
      ...selection,
      liveConnected: base.connected ? null : false,
      providers: [
        { id: "anthropic", model: base.primaryModel, configured: base.primaryConfigured,
          credentialSource: base.primaryCredentialSource,
          state: base.primaryConfigured ? "not_checked" : "not_configured", checkedAt: null },
        { id: "openai", model: base.fallbackModel, configured: base.fallbackConfigured,
          credentialSource: base.fallbackConfigured ? "replit_managed" : "not_configured",
          state: base.fallbackConfigured ? "not_checked" : "not_configured", checkedAt: null },
      ],
      checkedAt: null,
      nextCheckAt: null,
    };
  }

  function checkConnections(): Promise<AiConnectionStatus> {
    const env = { ...environment() };
    const source = credentialSource();
    const key = fingerprint(env);
    if (cached && cached.fingerprint === key && cached.expiresAt > now()) {
      return Promise.resolve(getStatus());
    }
    if (pending?.fingerprint === key) return pending.promise;
    const initial = getStatus();
    if (!initial.connected) return Promise.resolve(initial);

    const promise = (async () => {
      const providers = await Promise.all(initial.providers.map(async provider => {
        if (!provider.configured) return provider;
        const started = now();
        try {
          const response = await probe(provider.id, provider.model, env, source);
          if (response.fallbackUsed || !response.choices[0]?.message?.content?.trim()) {
            throw new Error("No independent provider response");
          }
          return { ...provider, state: "connected" as const,
            checkedAt: new Date(now()).toISOString(), latencyMs: Math.max(0, now() - started),
            returnedModel: response.model };
        } catch {
          // No raw provider errors, credentials, URLs, or response text in output.
          return { ...provider, state: "failed" as const, code: "PROVIDER_REQUEST_FAILED" as const,
            checkedAt: new Date(now()).toISOString(), latencyMs: Math.max(0, now() - started) };
        }
      }));
      // Don't publish an in-flight result against subsequently rotated credentials.
      if (fingerprint(environment()) !== key) return getStatus();
      const checkedAt = now();
      const result: AiConnectionStatus = {
        ...initial, providers, liveConnected: providers.some(p => p.state === "connected"),
        checkedAt: new Date(checkedAt).toISOString(),
        nextCheckAt: new Date(checkedAt + ttlMs).toISOString(),
      };
      cached = { fingerprint: key, expiresAt: checkedAt + ttlMs, result };
      return result;
    })();
    pending = { fingerprint: key, promise };
    void promise.finally(() => { if (pending?.promise === promise) pending = undefined; });
    return promise;
  }

  function invalidate() {
    revision++;
    cached = undefined;
    pending = undefined;
  }

  return { getStatus, checkConnections, invalidate };
}

export const aiConnectionService = createAiConnectionService();
