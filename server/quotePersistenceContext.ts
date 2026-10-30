import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { logEvent } from "./privateLogging";

const context = new AsyncLocalStorage<{ active: boolean; operation: "quote" | "discard" }>();
// Independent operation approval; never authorizes schema activation.
export const ASSISTED_DISCARD_APPROVAL = "owned-assisted-draft-discard-v1";
export function isAssistedDiscardApproved() {
  return process.env.ASSISTED_DISCARD_APPROVAL === ASSISTED_DISCARD_APPROVAL;
}
let approvedAndReady = false;
let readinessDiagnostic: { reason: string; missingIdentifiers: string[] } = {
  reason: "quote-initializing", missingIdentifiers: [],
};
export function setQuotePersistenceReady(ready: boolean, diagnostic?: { reason: string; missingIdentifiers?: string[] }) {
  approvedAndReady = ready;
  readinessDiagnostic = { reason: diagnostic?.reason ?? "quote-initializing", missingIdentifiers: diagnostic?.missingIdentifiers ?? [] };
}
/** Read-only counterpart of assistedPersistenceAccess; it grants no write scope. */
export function isAssistedQuoteCreationReady() {
  return process.env.FRESH_LAUNCH_MODE === "true" ||
    process.env.CLERK_ACCOUNT_MODE !== "existing-platform" || approvedAndReady;
}
export function hasQuoteWriteScope() {
  const scope = context.getStore();
  return scope?.active === true && (scope.operation === "discard" ? isAssistedDiscardApproved() : approvedAndReady);
}

export function isAssistedDiscardRoute(method: string, path: string) {
  return method === "POST" && /^\/api\/admin\/(?:assisted-quotes|quotes\/assisted|quotes)\/drafts\/[^/]+\/discard$/.test(path);
}

// Install only after authentication, per-record authorization and confirmation.
export const assistedDiscardAccess: RequestHandler = (req, res, next) => {
  if (!isAssistedDiscardRoute(req.method, req.path)) return next();
  if (!isAssistedDiscardApproved()) return res.status(503).json({
    code: "ASSISTED_DISCARD_UNAVAILABLE", reason: "approval_required",
    message: "Discard requires separate write approval. Nothing changed.",
  });
  if (process.env.FRESH_LAUNCH_MODE === "true" ||
      process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return next();
  runWriteScope("discard", res, next);
};

function runWriteScope(operation: "quote" | "discard", res: Parameters<RequestHandler>[1], next: Parameters<RequestHandler>[2]) {
  const scope = { active: true, operation };
  res.once("finish", () => { scope.active = false; });
  res.once("close", () => { scope.active = false; });
  context.run(scope, next);
}

export function isQuotePersistenceRoute(method: string, path: string): boolean {
  return method === "POST" && (
    ["/quotes/partial", "/quotes/calculate-estimate", "/quote-access/claim", "/quote-access/prepare"].includes(path) ||
    /^\/quotes\/[^/]+\/(submit|link-user)$/.test(path)
  );
}

export function isAssistedPersistenceRoute(method: string, path: string): boolean {
  const root = /^\/api\/admin\/(?:assisted-quotes|quotes\/assisted)\/drafts/;
  if (!root.test(path)) return false;
  const suffix = path.replace(root, "");
  return (method === "POST" && (suffix === "" || /^\/[^/]+\/(?:resume|finalize)$/.test(suffix))) ||
    (method === "PATCH" && /^\/[^/]+$/.test(suffix));
}

// Route-local: install ONLY after staff authentication and Sales authorization.
// Unlike the public capture middleware, this never matches a broad admin prefix.
export const assistedPersistenceAccess: RequestHandler = (req, res, next) => {
  if (!isAssistedPersistenceRoute(req.method, req.path) ||
      process.env.FRESH_LAUNCH_MODE === "true" ||
      process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return next();
  return enterQuoteWriteScope(res, next);
};

/** Mounted only on exact intake routes AFTER their existing authorization. */
export const authorizedIntakePersistenceAccess: RequestHandler = (req, res, next) => {
  if (req.method !== "POST" || !["/api/quotes", "/api/client/quotes", "/api/admin/quotes"].includes(req.path) ||
      process.env.FRESH_LAUNCH_MODE === "true" || process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return next();
  return enterQuoteWriteScope(res, next);
};

function enterQuoteWriteScope(res: Parameters<RequestHandler>[1], next: Parameters<RequestHandler>[2]) {
  if (!approvedAndReady) {
    const supportReference = randomUUID();
    logEvent("quote.persistence_failed", { quoteStage: "readiness", status: 503, supportReference, ...readinessDiagnostic }, "error");
    return res.set("Cache-Control", "no-store").status(503).json({ code: "QUOTE_SAVING_UNAVAILABLE", outcome: "not_saved", supportReference,
      message: res.req.get("accept-language")?.startsWith("en")
        ? "Quote saving is temporarily unavailable while setup is completed. Please try again later."
        : "Guardar cotizaciones no está disponible mientras se completa la configuración. Intenta más tarde." });
  }
  runWriteScope("quote", res, next);
}

// Installed AFTER authentication and migration action guards. Neither headers,
// role names nor request bodies can grant this scope to another endpoint.
export const quotePersistenceAccess: RequestHandler = (req, res, next) => {
  if (!isQuotePersistenceRoute(req.method, req.path) ||
      process.env.FRESH_LAUNCH_MODE === "true" ||
      process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return next();
  // Detached tasks must not inherit write access after this request ends.
  return enterQuoteWriteScope(res, next);
};
