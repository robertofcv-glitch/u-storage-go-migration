import "./loggingBootstrap";
import { accountEmailErrorResponse } from "./accountEmail";
import express, { type Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { publicQuoteLimitsEnabled } from "./services/publicQuoteLimits";
import { registerRoutes } from "./routes";
import { beginWorkerShutdown, drainWorkers } from "./services/workerExecution";
import { drainHttpServer } from "./services/httpShutdown";
import { serveStatic } from "./static";
import { createServer } from "http";
import { logEvent, normalizedRoute, requestLogging } from "./privateLogging";
import { databaseTargetReference } from "./db";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import { CLERK_PROXY_PATH, clerkProxyMiddleware, getClerkProxyHost } from "./middlewares/clerkProxyMiddleware";
import { websiteTrackingBodyParser } from "./websiteAnalytics";
import { requireSameOrigin } from "./sameOrigin";
import { registerWhatsappCloudWebhook } from "./whatsappCloudWebhook";
import { registerConnectorIngress } from "./claudeConnector/router";

const app = express();
// Bearer checkout pages must not be cached or disclose their URL as a referrer.
app.use("/pay/toku", (_req, res, next) => {
  res.set({ "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()", "X-Content-Type-Options": "nosniff" });
  next();
});
app.use(requestLogging);
registerConnectorIngress(app);
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
const httpServer = createServer(app);

registerWhatsappCloudWebhook(app);

// Dedicated bounded raw ingress BEFORE the general 15 MB JSON parser. It does
// not need a browser session, CSRF exemption or a temporary authentication bypass.
app.post("/api/webhooks/toku", rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false }),
  express.raw({ type: "application/json", limit: "256kb" }), async (req, res) => {
    try {
      const { ingestEvent } = await import("./services/toku/webhooks");
      const { tokuApiError } = await import("./tokuRouter");
      if (!Buffer.isBuffer(req.body)) return res.status(400).json({ message: "JSON requerido / JSON required" });
      res.set("Cache-Control", "no-store");
      res.status(200).json(await ingestEvent(req.body, req.get("toku-signature")));
    } catch (error) {
      const { tokuApiError } = await import("./tokuRouter");
      tokuApiError(res, error);
    }
  });

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

// Public telemetry has no reason to accept the upload-sized general body limit.
app.use(["/api/track/pageview", "/api/analytics/page-view"], websiteTrackingBodyParser);
// Survey capabilities must never be cached, indexed or forwarded as referrers.
// Bound this public form before the general upload-sized body parser.
app.use("/encuesta", (_req, res, next) => {
  res.set({ "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" });
  next();
});
app.use("/api/service-surveys/public", express.json({ limit: "40kb" }));
app.use(
  express.json({
    limit: '15mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false, limit: '15mb' }));
app.use(
  clerkMiddleware((req) => ({
    publishableKey: publishableKeyFromHost(
      getClerkProxyHost(req) ?? "",
      process.env.CLERK_PUBLISHABLE_KEY,
    ),
  })),
);

// Rate limiting for expensive public endpoints.
// These endpoints trigger paid third-party API calls (OpenAI, Google) or heavy
// server-side processing and are accessible without authentication.  Without
// limits a single attacker script can run up bills or exhaust server resources.

// Clara AI chat and file-upload: very tight window because every request
// can trigger one or two OpenAI calls plus CPU/disk work.
const claraLimiter = rateLimit({
  skip: () => !publicQuoteLimitsEnabled(),
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again later." },
});

// Google Places proxy: tighter than pages but looser than AI — each call
// hits the paid Places API with the server-side key.
const placesLimiter = rateLimit({
  skip: () => !publicQuoteLimitsEnabled(),
  windowMs: 60 * 1000, // 1 minute
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again later." },
});

// Quote estimate: triggers Google Routes work + DB write per request.
const estimateLimiter = rateLimit({
  skip: () => !publicQuoteLimitsEnabled(),
  windowMs: 60 * 1000, // 1 minute
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: "QUOTE_BUDGET_LIMIT", message: "Too many requests. Please try again later." },
});

// Storage recommendation: triggers up to two paid Google geocoding calls per request.
const storageRecommendationLimiter = rateLimit({
  skip: () => !publicQuoteLimitsEnabled(),
  windowMs: 60 * 1000, // 1 minute
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again later." },
});

// The temporary U-Storage public-site adapter makes multiple upstream requests
// per lookup. Keep both proxy endpoints bounded independently of cache keys.
const storageAvailabilityLimiter = rateLimit({
  skip: () => !publicQuoteLimitsEnabled(),
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many storage availability requests. Please try again later." },
});

// Email login: tight limit to defend against brute-force / credential-stuffing.
// 10 attempts per 15 minutes per IP is generous enough for legitimate users
// (who rarely fail more than 1-2 times) but blocks automated attack scripts.
const emailLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many login attempts. Please try again later." },
});

// Forgot-password: rate limit per IP to prevent inbox flooding and email quota abuse.
// 5 requests per 15 minutes is more than enough for any legitimate user.
const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many password reset requests. Please try again later." },
});

app.use("/api/clara/", claraLimiter);
app.use("/api/places/", placesLimiter);
app.use("/api/coverage/", placesLimiter);
app.use("/api/ustorage/branches", placesLimiter);
app.use("/api/quotes/calculate-estimate", estimateLimiter);
app.use("/api/quotes/storage-recommendation", storageRecommendationLimiter);
app.use("/api/quotes/validate-storage-address", storageRecommendationLimiter);
app.use("/api/ustorage/availability", storageAvailabilityLimiter);
app.use("/api/ustorage/reservation-handoff", storageAvailabilityLimiter);
app.use("/api/auth/email-login", emailLoginLimiter);
app.use("/api/auth/forgot-password", forgotPasswordLimiter);

// Framing / embed-safety headers.
// - `/embed/*` routes are allowed to be framed by the configured partner hosts
//   (u-storage.com.mx by default) and are marked noindex.
// - Every other route is protected from framing in production (admin,
//   dashboards, etc.). In development we deliberately skip the restrictive
//   headers so the Replit preview iframe keeps working.
const EMBED_FRAME_ANCESTORS =
  process.env.EMBED_FRAME_ANCESTORS ||
  "https://u-storage.com.mx https://*.u-storage.com.mx";
app.use((req, res, next) => {
  if (req.path.startsWith("/embed")) {
    res.setHeader(
      "Content-Security-Policy",
      `frame-ancestors 'self' ${EMBED_FRAME_ANCESTORS}`,
    );
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.removeHeader("X-Frame-Options");
  } else if (process.env.NODE_ENV === "production") {
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
  }
  next();
});

// CSRF protection via Origin/Referer validation.
//
// In production the session cookie is SameSite=None so that the /embed/*
// partner widget works inside cross-site iframes.  That relaxed attribute
// means the browser will also attach the cookie to forged cross-site POST
// requests, so we must validate the request origin server-side.
//
// Rules:
//  - Only state-changing methods are checked (GET/HEAD/OPTIONS are safe).
//  - /embed/* routes are intentionally cross-site; they are excluded.
//  - In development SameSite=Lax is used, so the attack surface does not
//    exist there; we skip enforcement to avoid breaking local tooling.
//  - When Origin is present it must match the server's Host header.
//  - When Origin is absent but Referer is present, Referer host is checked.
//  - When neither header is present the request is allowed through (direct
//    API clients / curl do not carry a session cookie so auth will stop them).
app.use(requireSameOrigin);

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

(async () => {
  await registerRoutes(httpServer, app);

  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const emailError = accountEmailErrorResponse(err);
    if (emailError) {
      return res.status(emailError.status).json({ code: emailError.code, message: emailError.message });
    }
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    res.status(status).json({ message });
    logEvent("http.error", { error: err, method: req.method, route: normalizedRoute(req), status }, "error");
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);
  httpServer.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true,
    },
    () => {
      logEvent("server.started", { port, databaseTargetReference });
    },
  );
  let closing = false;
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, async () => {
    if (closing) return;
    closing = true;
    logEvent("server.stopping", { stage: signal === "SIGTERM" ? "sigterm" : "sigint" });
    beginWorkerShutdown();
    // A drain timeout never unlocks an executing job. Process termination lets
    // PostgreSQL release session locks; durable operations remain for recovery.
    // Drain concurrently: idle workers must not cause active HTTP requests to
    // be terminated, and neither drain gets an additional sequential budget.
    const [workersDrained, httpDrained] = await Promise.all([
      drainWorkers(30_000),
      drainHttpServer(httpServer, 30_000),
    ]);
    const drained = workersDrained && httpDrained;
    logEvent("server.stopped", { result: drained ? "ready" : "failed" }, drained ? "info" : "warn");
    process.exit(drained ? 0 : 1);
  });
})().catch(error => {
  logEvent("server.start_failed", { error }, "error");
  process.exitCode = 1;
});
