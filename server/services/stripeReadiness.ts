import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { stripeProfiles } from "@shared/schema";
import { probeStripeProducts } from "./providerTransports";

export type StripeReadiness = {
  state: "ready" | "needs_setup";
  reason: "stripe_ready_live" | "stripe_ready_sandbox" | "stripe_not_configured" | "stripe_keys_incomplete"
    | "stripe_mode_mismatch" | "stripe_test_mode" | "stripe_keys_invalid" | "stripe_check_failed";
  mode: "live" | "sandbox" | null;
  source: "profile" | "environment" | null;
};
type Keys = { secretKey?: string | null; publishableKey?: string | null; mode: "live" | "sandbox" | null; source: StripeReadiness["source"] };
/** Read-only probe. It must never create, charge, refund or modify anything. */
export type StripeProbe = (secretKey: string) => Promise<void>;

const defaultProbe: StripeProbe = async secretKey => {
  const Stripe = (await import("stripe")).default;
  await probeStripeProducts(new Stripe(secretKey, { timeout: 8000, maxNetworkRetries: 0 }));
};

async function activeKeys(env: NodeJS.ProcessEnv): Promise<Keys> {
  const [p] = await db.select().from(stripeProfiles).where(eq(stripeProfiles.isActive, true)).limit(1);
  if (p) {
    const mode = p.activeMode === "live" ? "live" : "sandbox";
    return mode === "live"
      ? { secretKey: p.liveSecretKey || p.secretKey, publishableKey: p.livePublishableKey || p.publishableKey, mode, source: "profile" }
      : { secretKey: p.sandboxSecretKey || p.secretKey, publishableKey: p.sandboxPublishableKey || p.publishableKey, mode, source: "profile" };
  }
  if (!env.STRIPE_SECRET_KEY && !env.STRIPE_PUBLISHABLE_KEY) return { mode: null, source: null };
  const secret = env.STRIPE_SECRET_KEY || "";
  return { secretKey: env.STRIPE_SECRET_KEY, publishableKey: env.STRIPE_PUBLISHABLE_KEY,
    mode: /^(sk|rk)_live_/.test(secret) ? "live" : "sandbox", source: "environment" };
}

/** Key shape and selected mode only; no network. */
export function stripeKeyProblem(keys: Keys, production: boolean): StripeReadiness["reason"] | null {
  if (!keys.secretKey && !keys.publishableKey) return "stripe_not_configured";
  if (!keys.secretKey || !keys.publishableKey) return "stripe_keys_incomplete";
  const live = keys.mode === "live";
  const secretOk = live ? /^(sk|rk)_live_/.test(keys.secretKey) : /^(sk|rk)_test_/.test(keys.secretKey);
  const publishableOk = live ? keys.publishableKey.startsWith("pk_live_") : keys.publishableKey.startsWith("pk_test_");
  if (!secretOk || !publishableOk) return "stripe_mode_mismatch";
  // A live platform cannot take real payments with test keys.
  if (production && !live) return "stripe_test_mode";
  return null;
}

const SUCCESS_TTL_MS = 10 * 60_000;
const FAILURE_TTL_MS = 2 * 60_000;
const cache = new Map<string, { at: number; result: StripeReadiness }>();
const inflight = new Map<string, Promise<StripeReadiness>>();
export function resetStripeReadinessCache() { cache.clear(); inflight.clear(); }

/** Validates the active Stripe profile (or env keys) without charging anything.
 * Cached and de-duplicated because the public feature endpoint uses it. */
export async function checkStripeReadiness(options: {
  env?: NodeJS.ProcessEnv; probe?: StripeProbe; now?: () => number; production?: boolean;
} = {}): Promise<StripeReadiness> {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  const keys = await activeKeys(env);
  const base = { mode: keys.mode, source: keys.source };
  const problem = stripeKeyProblem(keys, options.production ?? env.NODE_ENV === "production");
  if (problem) return { state: "needs_setup", reason: problem, ...base };
  const id = createHash("sha256").update(`${keys.mode}:${keys.secretKey}`).digest("hex");
  const hit = cache.get(id);
  if (hit && now() - hit.at < (hit.result.state === "ready" ? SUCCESS_TTL_MS : FAILURE_TTL_MS)) return hit.result;
  const pending = inflight.get(id);
  if (pending) return pending;
  const run = (async (): Promise<StripeReadiness> => {
    try {
      await (options.probe ?? defaultProbe)(keys.secretKey!);
      return { state: "ready", reason: keys.mode === "live" ? "stripe_ready_live" : "stripe_ready_sandbox", ...base };
    } catch (error: any) {
      const status = error?.statusCode ?? error?.status;
      const invalid = error?.type === "StripeAuthenticationError" || error?.type === "StripePermissionError" || status === 401 || status === 403;
      return { state: "needs_setup", reason: invalid ? "stripe_keys_invalid" : "stripe_check_failed", ...base };
    }
  })();
  inflight.set(id, run);
  try {
    const result = await run;
    cache.set(id, { at: now(), result });
    return result;
  } finally { inflight.delete(id); }
}
