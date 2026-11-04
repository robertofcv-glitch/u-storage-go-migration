import type { RequestHandler } from "express";

/** Existing production Origin/Referer guard, extracted for real HTTP tests.
 * Proxy headers are not an authority for an additional allowed origin. */
export const requireSameOrigin: RequestHandler = (req, res, next) => {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method) ||
      req.path.startsWith("/embed/") || process.env.NODE_ENV !== "production") return next();
  const source = req.get("origin") || req.get("referer");
  if (source) {
    try { if (new URL(source).host === req.get("host")) return next(); } catch { /* reject malformed origin */ }
    return res.status(403).json({ code: "CSRF_ORIGIN_REJECTED",
      message: "Open the published site directly and submit from the same site" });
  }
  next();
};
