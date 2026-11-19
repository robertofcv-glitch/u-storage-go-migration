import { TOKU_API_VERSION } from "@shared/toku";
import { migrationModeEnabled } from "../../migrationSafety";

export class TokuError extends Error {
  constructor(public code: string, public status = 409) { super(code); }
}
export function runtimeGate(env = process.env) {
  // Includes the go-live hold while pre-switch items are being retired.
  if (migrationModeEnabled(env)) return "migration";
  if (!env.TOKU_API_KEY) return "missing_key";
  if (env.TOKU_OUTBOUND_APPROVED !== "true" || !env.TOKU_ACTIVATION_EVIDENCE) return "activation_required";
  if (!env.TOKU_ACCOUNT_ID || !env.TOKU_ENABLED_METHODS) return "account_setup";
  return null;
}
export function trustedUrl(raw: string, origins: string[]): string {
  const u = new URL(raw);
  if (u.protocol !== "https:" || u.username || u.password || !origins.includes(u.origin)) throw new TokuError("unsafe_url");
  return u.href;
}
export function canonicalOrigin(env = process.env) {
  const raw = env.TOKU_CANONICAL_ORIGIN;
  const allowed = (env.TOKU_REDIRECT_ORIGINS || "").split(",").filter(Boolean);
  if (!raw || new URL(raw).origin !== raw) throw new TokuError("canonical_origin_required");
  trustedUrl(raw, allowed);
  return raw;
}
export function trustedCheckoutUrl(raw: string, env = process.env) {
  const safe = trustedUrl(raw, (env.TOKU_HOSTED_ORIGINS || "").split(",").map(v => v.trim()).filter(Boolean));
  const url = new URL(safe);
  if (url.pathname !== "/checkout" && url.pathname !== "/checkout/") throw new TokuError("unsafe_url");
  return safe;
}
// The only network boundary. No raw response/error/header logging or persistence.
// Tests inject synthetic transports, but the execution gate is NEVER bypassed.
export class TokuAdapter {
  constructor(private env: () => NodeJS.ProcessEnv = () => process.env, private transport: typeof fetch = fetch) {}
  async call(path: string, method = "GET", body?: unknown): Promise<any> {
    const env = this.env();
    if (runtimeGate(env)) throw new TokuError("outbound_blocked", 423);
    if (!/^\/(?:mx\/checkout-sessions(?:\/[A-Za-z0-9_%=-]+(?:\/expire)?)?|transactions(?:\/[A-Za-z0-9_%=-]+(?:\/fees)?)?|invoices(?:\/[A-Za-z0-9_%=-]+)?|refund\/transaction|billing-documents|webhook_endpoints)(?:\?[^#]*)?$/.test(path)) throw new TokuError("unsupported_endpoint");
    if (method !== "GET" && !(method === "POST" && (path === "/mx/checkout-sessions" || /^\/mx\/checkout-sessions\/[A-Za-z0-9_%=-]+\/expire$/.test(path) || path === "/refund/transaction" || path === "/webhook_endpoints"))) throw new TokuError("unsupported_endpoint");
    const headers: Record<string, string> = { "x-api-key": env.TOKU_API_KEY!, "x-api-version": TOKU_API_VERSION, "Content-Type": "application/json" };
    if (env.TOKU_ACCOUNT_KEY) headers["x-account-key"] = env.TOKU_ACCOUNT_KEY;
    try {
      const r = await this.transport("https://api.trytoku.com" + path, {
        method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(15_000), redirect: "error",
      });
      if (!r.ok) throw new TokuError(r.status >= 500 || r.status === 408 ? "ambiguous" : r.status === 429 ? "rate_limited" : "provider_rejected", r.status);
      return r.status === 204 ? null : await r.json();
    } catch (error) {
      if (error instanceof TokuError) throw error;
      throw new TokuError("ambiguous", 503);
    }
  }
}
export const tokuAdapter = new TokuAdapter();
