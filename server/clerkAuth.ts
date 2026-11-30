import type { Express, RequestHandler } from "express";
import { clerkClient, getAuth } from "@clerk/express";
import session from "express-session";
import connectPg from "connect-pg-simple";
import { eq } from "drizzle-orm";
import { db, getAccountDatabase } from "./db";
import { freshLaunchState } from "@shared/schema";
import { suppliedAccountName } from "@shared/accountNames";
import { provisionVerifiedIdentity, IdentityProvisioningError } from "./clerkIdentity";
import { storage } from "./storage";
import { inspectAccountSchema } from "./accountReadiness";
import { applyApprovedStaffSigninRepair } from "./staffSigninRepair";
import { logEvent, normalizedRoute, safeErrorMetadata } from "./privateLogging";
import { hasStaffPrivileges, staffSignupReady, staffSignupResponse, requireCompletedStaffSignup } from "./staffSignup";
import { observeProviderRead, providerFailure } from "./providerIdentityDiagnostics";
declare global {
  namespace Express {
    interface Request { user?: { claims: { sub: string } } }
  }
}

export const isAuthenticated: RequestHandler = (req, res, next) => {
  if (!(req as any).clerkLocalUserId) return res.status(401).json({ message: "Verified sign-in required" });
  next();
};
export async function setupAuth(app: Express) {
  const freshLaunchMode = process.env.FRESH_LAUNCH_MODE === "true";
  const existingPlatformMode = process.env.CLERK_ACCOUNT_MODE === "existing-platform";
  let schemaReady = false;
  let lastSchemaCheck = 0;
  let schemaCheck: Promise<void> | undefined;
  const refreshSchema = async (allowApprovedRepair = false) => {
    if (schemaCheck) return schemaCheck;
    schemaCheck = (async () => {
      try {
        let report = await inspectAccountSchema();
        if (allowApprovedRepair && !report.ready && await applyApprovedStaffSigninRepair(report)) {
          report = await inspectAccountSchema();
        }
        schemaReady = report.ready;
        logEvent("auth.schema_checked", { result: report.ready ? "ready" : "not-ready", stage: "schema-readiness" },
          report.ready ? "info" : "error");
        for (const component of report.missingTables) {
          logEvent("auth.schema_checked", { result: "not-ready", reason: "schema-not-ready", component }, "error");
        }
        for (const missing of report.missingColumns) {
          logEvent("auth.schema_checked", { result: "not-ready", component: missing.table, missingCount: missing.count,
            missingIdentifiers: missing.columns?.map(column => `${missing.table}.${column}`) }, "error");
        }
        for (const component of report.missingConstraints) {
          logEvent("auth.schema_checked", { result: "not-ready", component }, "error");
        }
      } catch (error) {
        schemaReady = false;
        logEvent("auth.identity_failed", { error, stage: "schema-readiness" }, "error");
      } finally { lastSchemaCheck = Date.now(); }
    })();
    try { await schemaCheck; } finally { schemaCheck = undefined; }
  };
  const inspectFailedDatabaseDependency = async (error: unknown) => {
    if (existingPlatformMode && !freshLaunchMode &&
        ["42P01", "42703"].includes(String(safeErrorMetadata(error).code))) {
      // Refresh authored catalog diagnostics without reading SQL error text
      // or authorizing the separately approved legacy repair.
      await refreshSchema();
    }
  };
  if (existingPlatformMode && !freshLaunchMode) await refreshSchema(true);
  logEvent("auth.setup", {
    accountMode: freshLaunchMode ? "fresh-launch" : existingPlatformMode ? "existing-platform" : "disabled",
    result: freshLaunchMode || schemaReady ? "ready" : "not-ready",
  });
  app.set("trust proxy", 1);
  if (freshLaunchMode) {
    const [state] = await db.select().from(freshLaunchState).where(eq(freshLaunchState.key, "setup-imported"));
    if (!state) throw new Error("Fresh launch requires an approved setup-only database import");
  }
  // Install preferences even while schema readiness is pending, so a reviewed
  // external repair can recover on retry without restarting this process.
  if (freshLaunchMode || existingPlatformMode) {
    const Store = connectPg(session);
    const preferenceSession = session({
      name: "launch.preferences", secret: process.env.SESSION_SECRET!,
      store: new Store({ conString: process.env.DATABASE_URL, tableName: "sessions", createTableIfMissing: false }),
      resave: false, saveUninitialized: false,
      cookie: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 86400000 },
    });
    app.use((req, res, next) => preferenceSession(req, res, error => {
      if (!error) return next();
      logEvent("auth.identity_failed", { error, stage: "preferences", status: 503 }, "error");
      res.status(503).json({ code: "IDENTITY_UNAVAILABLE_preferences", message: "Account preferences unavailable" });
    }));
  }
  app.use("/api", async (req, res, next) => {
    let step = "provider-session";
    const started = performance.now();
    let stageStarted = started;
    const stage = (value: string) => { step = value; stageStarted = performance.now(); };
    res.set("Cache-Control", "no-store");
    try {
      const auth = getAuth(req);
      if (!auth.userId) return next();
      if (existingPlatformMode && !freshLaunchMode && !schemaReady && Date.now() - lastSchemaCheck >= 30000) {
        await refreshSchema();
      }
      if (!(freshLaunchMode || (existingPlatformMode && schemaReady))) {
        logEvent("auth.access_blocked", {
          stage: "schema-readiness", status: 503,
          route: normalizedRoute(req),
          reason: existingPlatformMode ? "schema-not-ready" : "account-mode-disabled",
        }, "error");
        return res.status(503).json({
        code: existingPlatformMode ? "ACCOUNT_SCHEMA_NOT_READY" : "ACCOUNT_MODE_DISABLED",
        message: existingPlatformMode ? "Account access is paused until the reviewed authentication schema is published." :
          "Account access is paused pending approved authentication setup.",
        });
      }
      // Reject revoked sessions rather than accepting an old, still-valid cookie.
      stage("provider-session");
      const providerSession = await observeProviderRead(() => clerkClient.sessions.getSession(auth.sessionId!));
      if (providerSession.status !== "active" || providerSession.userId !== auth.userId) {
        logEvent("auth.access_blocked", { stage: step, reason: "session-revoked", status: 401,
          stageDurationMs: performance.now() - stageStarted }, "warn");
        return res.status(401).json({ message: "Session revoked" });
      }
      stage("provider-user");
      const providerUser = await observeProviderRead(() => clerkClient.users.getUser(auth.userId));
      if (providerUser.id !== auth.userId) {
        logEvent("auth.access_blocked", { stage: step, reason: "identity-mismatch", status: 401 }, "warn");
        return res.status(401).json({ message: "Identity mismatch" });
      }
      const email = providerUser.emailAddresses.find(e => e.id === providerUser.primaryEmailAddressId);
      if (!email || email.verification?.status !== "verified") {
        logEvent("auth.access_blocked", { stage: step, reason: "email-unverified", status: 403 }, "warn");
        return res.status(403).json({ code: "EMAIL_VERIFICATION_REQUIRED", message: "Verify your email before continuing." });
      }
      stage("local-identity");
      const user = await provisionVerifiedIdentity({
        subject: providerUser.id, email: email.emailAddress, verified: true,
        // Names are descriptive data only, never identity/linking/role evidence.
        firstName: suppliedAccountName(providerUser.unsafeMetadata?.accountFirstName) || suppliedAccountName(providerUser.firstName),
        lastName: suppliedAccountName(providerUser.unsafeMetadata?.accountLastName) || suppliedAccountName(providerUser.lastName),
      });
      stage("preferences");
      const preferences = (req as any).session;
      if (preferences.clerkSessionId !== auth.sessionId) {
        for (const key of ["impersonatedUser", "originalAdminUser", "emailUser", "activePlatformRole", "activePartnerCompanyId"]) delete preferences[key];
        preferences.clerkSessionId = auth.sessionId;
      }
      (req as any).clerkLocalUserId = user.id;
      // Trusted provider evidence for quote-scoped ownership acquisition.
      (req as any).clerkVerifiedEmail = email.emailAddress.trim().toLowerCase();
      (req as any).clerkStaffSignInEvidence = {
        id: providerUser.id, passwordEnabled: providerUser.passwordEnabled,
        primaryEmailAddressId: providerUser.primaryEmailAddressId,
        emailAddresses: providerUser.emailAddresses,
        externalAccounts: providerUser.externalAccounts,
      };
      (req as any).user = { claims: { sub: user.id } };
      // Compatibility methods cannot authenticate a legacy Passport session.
      (req as any).isAuthenticated = () => true;
      // Clerk owns authentication. Approval, role permissions and partner
      // operating restrictions are enforced by the application routes.
      step = "identity-ready";
      if (req.path === "/impersonate/current") {
        logEvent("auth.identity_connected", { result: "ready", durationMs: performance.now() - started });
      }
      next();
    } catch (error) {
      // Capture before any secondary schema inspection changes the timing.
      const stageDurationMs = performance.now() - stageStarted;
      const durationMs = performance.now() - started;
      const classification = step === "provider-session" || step === "provider-user" ? providerFailure(error) : undefined;
      const failureStatus = error instanceof IdentityProvisioningError ? (error.code === "ACCOUNT_UNAVAILABLE" ? 401 : 409) : 503;
      logEvent("auth.identity_failed", { error, stage: step, status: failureStatus,
        route: normalizedRoute(req), stageDurationMs, durationMs, failureClass: classification?.failureClass }, "error");
      await inspectFailedDatabaseDependency(error);
      if (error instanceof IdentityProvisioningError) {
        logEvent("auth.access_blocked", {
          stage: step,
          reason: error.code === "ACCOUNT_UNAVAILABLE" ? "account-inactive" : "account-link-review",
          status: error.code === "ACCOUNT_UNAVAILABLE" ? 401 : 409,
        }, "warn");
        return res.status(error.code === "ACCOUNT_UNAVAILABLE" ? 401 : 409).json({
          code: error.code, message: error.code === "ACCOUNT_UNAVAILABLE"
            ? "This account is unavailable. Contact a platform administrator. Signing in again will not restore access."
            : "This account requires an operator review before it can be connected.",
        });
      }
      res.status(503).json({ code: `IDENTITY_UNAVAILABLE_${step}`, message: "Identity verification unavailable",
        ...(classification ? { retryable: classification.failureClass !== "provider-rejected" } : {}) });
    }
  });
  for (const path of ["/api/auth/register", "/api/auth/email-login", "/api/auth/forgot-password",
    "/api/auth/reset-password", "/api/auth/verify-reset-token", "/api/login", "/api/callback",
    "/api/logout", "/api/auth/email-logout", "/api/auth/email-user"]) {
    app.all(path, (_req, res) => res.status(410).json({ code: "CLERK_ONLY", message: "Use the new sign-in page.", signInUrl: "/sign-in" }));
  }
  app.get("/api/impersonate/current", isAuthenticated, async (req, res) => {
    try {
      const id = (req as any).clerkLocalUserId;
      const user = await storage.getUser(id);
      if (!user) return res.status(401).json({ code: "ACCOUNT_UNAVAILABLE", message: "Account unavailable" });
      const { password: _, ...safe } = user;
      const { getPlatformAdminContext } = await import("./authMiddleware");
      const { roles: assignedRoles, access } = await getPlatformAdminContext(id, (req as any).session?.activePlatformRole);
      const roles = assignedRoles.filter(r => r.isActive && r.role !== "mover");
      // Socio is a live projection, never an independent durable grant.
      const { getCompanyMemberships } = await import("./companyAuthorization");
       if ((await getCompanyMemberships(id)).length) {
        roles.push({ role: "mover", isActive: true, source: "membership" } as any);
      }
      res.set("Cache-Control", "no-store");
      const profileSuspended = await import("./companyAuthorization").then(m => m.hasRevokedPartnerProfile(id));
      res.json({ user: { ...safe, roles, partnerProfileSuspended: profileSuspended, ...access },
        isImpersonated: false, authType: "clerk" });
    } catch (error) {
      await inspectFailedDatabaseDependency(error);
      logEvent("auth.identity_failed", { error, stage: "account-response", route: "/api/impersonate/current", status: 503 }, "error");
      res.status(503).json({ code: "IDENTITY_UNAVAILABLE_account-response", message: "Account data is temporarily unavailable" });
    }
  });
  // Impersonation mutation is disabled until it is migrated to a Clerk-bound
  // audited operator session; never recreate an email session as an alternative.
  app.use("/api/impersonate", (req, res, next) => {
    if (req.method !== "GET") return res.status(403).json({ message: "Impersonation is disabled for fresh launch" });
    next();
  });
  app.get("/api/auth/staff-signup-status", isAuthenticated, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      res.json({ ready: await staffSignupReady((req as any).clerkLocalUserId, (req as any).clerkStaffSignInEvidence) });
    } catch { res.status(503).json({ message: "Staff signup verification unavailable" }); }
  });
  app.post("/api/auth/partner-register", isAuthenticated, async (req, res) => {
    try {
      const userId = (req as any).clerkLocalUserId;
      if (!await requireCompletedStaffSignup(req, res, userId)) return;
      const input = req.body.profile || {};
      const { companyName } = input;
      if (typeof companyName !== "string" || !companyName.trim() || companyName.length > 200) return res.status(400).json({ message: "Company name required" });
      const text = (key: string, max = 2000) => typeof input[key] === "string" ? input[key].trim().slice(0, max) : undefined;
      const integer = (key: string) => {
        const n = Number(input[key]);
        return Number.isInteger(n) && n >= 0 && n <= 10000 ? n : undefined;
      };
      const strings = (key: string) => Array.isArray(input[key])
        ? input[key].filter((v: unknown) => typeof v === "string" && v.length < 100).slice(0, 30) : undefined;
      // Identity/owner/status/verification/grants are not browser inputs.
       const { provisionSelfServiceMover } = await import("./services/selfServiceMover");
       const result = await provisionSelfServiceMover(userId, req.body.requestId, {
        companyName: companyName.trim(), description: text("description"), taxId: text("taxId",100),
        yearsInBusiness: integer("yearsInBusiness"), fleetSize: integer("fleetSize"), crewSize: integer("crewSize"),
        moveTypes: strings("moveTypes"), vehicleTypes: strings("vehicleTypes"),
        serviceAreas: Array.isArray(input.serviceAreas) ? strings("serviceAreas") : text("serviceAreas")?.split(",").map(s => s.trim()).filter(Boolean),
        operatingHours: text("operatingHours"), contactPhone: text("contactPhone",100),
        businessEmail: text("businessEmail",254), website: text("website",500), onboardingComplete: true,
      });
      res.json({ ...result, success: true });
    } catch (error: any) {
      const status = error?.status || 500;
      res.status(status).json({ message: status === 500 ? "Mover onboarding failed. Retry with the same request." : error.message });
    }
  });
}
