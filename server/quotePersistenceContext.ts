import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { logEvent } from "./privateLogging";

const context = new AsyncLocalStorage<{ active: boolean }>();
let approvedAndReady = false;
export function setQuotePersistenceReady(ready: boolean) { approvedAndReady = ready; }
export function hasQuoteWriteScope() { return approvedAndReady && context.getStore()?.active === true; }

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

function enterQuoteWriteScope(res: Parameters<RequestHandler>[1], next: Parameters<RequestHandler>[2]) {
  if (!approvedAndReady) {
    const supportReference = randomUUID();
    logEvent("quote.persistence_failed", { quoteStage: "readiness", status: 503, supportReference }, "error");
    return res.status(503).json({ code: "QUOTE_SAVING_UNAVAILABLE", outcome: "not_saved", supportReference,
      message: "Quote saving is temporarily unavailable. Please try again." });
  }
  const scope = { active: true };
  res.once("finish", () => { scope.active = false; });
  res.once("close", () => { scope.active = false; });
  context.run(scope, next);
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
