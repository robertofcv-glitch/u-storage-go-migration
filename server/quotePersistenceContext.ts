import { AsyncLocalStorage } from "node:async_hooks";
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

// Installed AFTER authentication and migration action guards. Neither headers,
// role names nor request bodies can grant this scope to another endpoint.
export const quotePersistenceAccess: RequestHandler = (req, res, next) => {
  if (!isQuotePersistenceRoute(req.method, req.path) ||
      process.env.FRESH_LAUNCH_MODE === "true" ||
      process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return next();
  if (!approvedAndReady) {
    logEvent("quote.persistence_failed", { quoteStage: "readiness", status: 503 }, "error");
    return res.status(503).json({ code: "QUOTE_SAVING_UNAVAILABLE",
      message: "Quote saving is temporarily unavailable. Please try again." });
  }
  const scope = { active: true };
  // Detached tasks must not inherit write access after this request ends.
  res.once("finish", () => { scope.active = false; });
  res.once("close", () => { scope.active = false; });
  context.run(scope, next);
};
