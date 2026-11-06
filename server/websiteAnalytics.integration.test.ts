import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { sql } from "drizzle-orm";
import { db, pool, closeWebsiteTelemetryDatabase } from "./db";
import { freshLaunchState, platformRoles, platformRoleModules, userRoles, adminPermissions, marketingPageViews } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { storage } from "./storage";
import { websiteAnalyticsReport, websiteTrackingBodyParser } from "./websiteAnalytics";

test("both public aliases enforce privacy, session continuity and Marketing-only aggregates through full route guards", { timeout: 120000 }, async () => {
  // A leftover fingerprint from the retired approval policy has no effect.
  process.env.WEBSITE_TELEMETRY_APPROVAL = "b".repeat(64);
  delete process.env.WEBSITE_TELEMETRY_DISABLED;
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_website_test_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const emails: Record<string, string> = { root: INITIAL_ADMIN_EMAIL, marketing: "fixture-marketing@u-storagelogistics.com",
    analytics: "fixture-analytics@u-storagelogistics.com", other: "fixture-other@u-storagelogistics.com" };
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({ id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: emails[subject], verification: { status: "verified" } }] }));
  const legacyReportMock = mock.method(storage, "getMarketingAnalyticsSummary", async () => ({ totalPageViews: 7, uniqueVisitors: 3 }));
  const app = express();
  app.use(["/api/track/pageview", "/api/analytics/page-view"], websiteTrackingBodyParser);
  app.use(express.json());
  // Handler-only failure fixture avoids mocking the database used by the real
  // authorization middleware; the guarded API is tested separately below.
  app.get("/__fixture/website-report", websiteAnalyticsReport);
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }), { [Symbol.for("@clerk/express.auth")]: true }); next();
  });
  const server = createServer(app); await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const cookies: Record<string, string> = {};
  const request = async (path: string, actor = "", body?: object, headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, { method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}`, ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  try {
    for (const actor of Object.keys(emails)) {
      const identity = await (await request("/api/impersonate/current", actor)).json();
      if (actor === "root") continue;
      const [role] = await db.insert(platformRoles).values({ slug: `website_${actor}`, name: `Website ${actor}` }).returning();
      await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: `module:${actor === "other" ? "dashboard" : actor}` });
      await db.insert(userRoles).values(["admin", role.slug].map(role => ({ userId: identity.user.id, role })));
      await db.insert(adminPermissions).values({ userId: identity.user.id, canManageUsers: false, canManageMovers: false,
        canManageQuotes: false, canManageSettings: false, canAccessDatabase: false, canManageAdmins: false, isSuperAdmin: false });
      assert.equal((await request("/api/admin/active-platform-role", actor, { role: role.slug })).status, 200);
    }
    const url = "/api/admin/website-analytics?environment=preview";
    const diagnosticsUrl = "/api/admin/website-analytics/collection?environment=published";
    process.env.WEBSITE_TELEMETRY_DISABLED = "true";
    const diagnosticResponse = await request(diagnosticsUrl, "marketing");
    assert.equal(diagnosticResponse.status, 200);
    assert.equal((await request(diagnosticsUrl, "root")).status, 200);
    assert.equal(diagnosticResponse.headers.get("cache-control"), "private, no-store");
    const diagnostic = await diagnosticResponse.json();
    assert.equal(diagnostic.environment, "preview", "Report filters cannot assert the serving environment");
    assert.equal(diagnostic.state, "disabled");
    assert.equal(diagnostic.reason, "disabled");
    assert.equal(diagnostic.diagnostics.collection, "disabled");
    assert.equal(diagnostic.diagnostics.storage, "checks-passed");
    assert.equal(diagnostic.diagnostics.writeVerification, "not-attempted");
    for (const key of ["approvalReference", "approvalMatches", "databaseTargetReference"])
      assert.equal(key in diagnostic.diagnostics, false, key);
    assert.equal(JSON.stringify(diagnostic).includes("postgresql://"), false);
    assert.equal((await request("/api/track/pageview", "", { pagePath: "/" })).status, 503);
    assert.equal((await db.select().from(marketingPageViews)).length, 0);
    for (const actor of ["analytics", "other", ""]) {
      const denied = await request(diagnosticsUrl, actor);
      assert.ok([401,403].includes(denied.status));
      assert.equal((await denied.text()).includes("checks-passed"), false);
    }
    delete process.env.WEBSITE_TELEMETRY_DISABLED;
    delete process.env.WEBSITE_TELEMETRY_APPROVAL;
    const enabled = await (await request(diagnosticsUrl, "marketing")).json();
    assert.equal(enabled.state, "unverified");
    assert.equal(enabled.reason, null);
    assert.equal(enabled.diagnostics.collection, "enabled");
    assert.equal((await request(url, "marketing")).status, 200);
    assert.equal((await request(url, "root")).status, 200);
    for (const actor of ["analytics", "other", ""]) assert.ok([401,403].includes((await request(url, actor)).status), actor);
    assert.equal((await request("/api/admin/analytics/marketing", "marketing")).status, 403);
    assert.equal((await request("/api/admin/analytics/marketing", "analytics")).status, 200);
    assert.equal((await request("/api/admin/analytics", "marketing")).status, 403);
    assert.equal((await request(`${url}&startDate=bad`, "marketing")).status, 400);
    const id = "12345678-1234-4234-8234-123456789abc";
    const first = { pagePath: "/", utmSource: "google", utmMedium: "cpc", utmCampaign: "launch",
      sessionId: id, sourceType: "ai", userId: "private", pageTitle: "Private Name", userAgent: "private",
      referrerUrl: "https://www.google.com/search?q=private" };
    assert.equal((await request("/api/track/pageview", "", first)).status, 201);
    assert.equal((await request("/api/analytics/page-view", "", { pagePath: "/about", sessionId: id, utmSource: "instagram", referrerUrl: "https://u-storage-go-V2.replit.app/" })).status, 201);
    const saved = await db.select().from(marketingPageViews).orderBy(marketingPageViews.createdAt);
    assert.equal(saved.length, 2);
    for (const row of saved) {
      assert.equal(row.utmSource, "google"); assert.equal(row.utmCampaign, "launch");
      assert.equal(row.referrerUrl, "google.com"); assert.equal(row.sourceType, "website:v1:preview:paid_search");
      assert.equal(row.userId, null); assert.equal(row.pageTitle, null); assert.equal(row.userAgent, null);
      assert.equal(row.ipCity, null); assert.notEqual(row.sessionId, id);
    }
    assert.equal(saved[0].sessionId, saved[1].sessionId);
    for (const endpoint of ["/api/track/pageview", "/api/analytics/page-view"]) {
      assert.equal((await request(endpoint, "", { pagePath: "/", pageTitle: "x".repeat(5000) })).status, 413);
      for (const pagePath of ["/dashboard", "/sign-in", "/pay/toku/private", "/quote?token=private", "/mover/invitations/private"])
        assert.equal((await request(endpoint, "", { pagePath })).status, 400);
      for (const headers of [{ DNT: "1" }, { "Sec-GPC": "1" }])
        assert.equal((await (await request(endpoint, "", { pagePath: "/" }, headers)).json()).excluded, true);
    }
    await request("/api/analytics/page-view", "", { pagePath: "/qr", referrerUrl: "https://user:secret@evil.test/private", utmSource: "alice@example.test", sessionId: "private" });
    let report = await (await request(url, "marketing")).json();
    assert.equal(report.totalViews, 3); assert.equal(report.recordedSessions, 1); assert.equal(report.viewsWithoutSession, 1);
    assert.equal(report.pages.find((p: any) => p.path === "/QR").views, 1);
    assert.equal(report.sources.find((s: any) => s.channel === "paid_search").views, 2);
    assert.equal(report.referrers[0].domain, "google.com");
    assert.equal(JSON.stringify(report).includes(saved[0].sessionId!), false);
    assert.equal(JSON.stringify(report).includes("alice"), false);
    assert.equal((await (await request("/api/admin/website-analytics", "marketing")).json()).totalViews, 0);
    process.env.REPLIT_DEPLOYMENT = "1";
    await request("/api/track/pageview", "", { pagePath: "/QR", sessionId: id, environment: "preview" });
    delete process.env.REPLIT_DEPLOYMENT;
    report = await (await request("/api/admin/website-analytics", "marketing")).json();
    assert.equal(report.totalViews, 1); assert.equal(report.recordedSessions, 1);
    legacyReportMock.mock.restore();
    const legacyResponse = await request("/api/admin/analytics/marketing", "analytics");
    assert.equal(legacyResponse.status, 200);
    const legacy = await legacyResponse.json();
    assert.equal(legacy.sourceBreakdown.find((s: any) => s.source === "paid").views, 2);
    assert.equal(legacy.sourceBreakdown.some((s: any) => s.source.startsWith("website:")), false);
    // Moving between the site's own published domains is never an outside referral.
    const ownSession = "22345678-1234-4234-8234-123456789abc";
    for (const referrerUrl of ["https://www.u-storage-go.com.mx/about", "https://u-storage-go.com.mx/",
      "https://U-STORAGE-GO-V2.replit.app/QR"]) {
      assert.equal((await request("/api/track/pageview", "", { pagePath: "/about", sessionId: ownSession, referrerUrl })).status, 201);
    }
    const ownRows = (await db.select().from(marketingPageViews)).filter(row => row.pagePath === "/about" && !row.utmSource);
    assert.equal(ownRows.length, 3);
    for (const row of ownRows) {
      assert.equal(row.referrerUrl, null); assert.equal(row.sourceType, "website:v1:preview:direct_unknown");
    }
    // Missing optional storage is not a zero report, and cannot break public navigation.
    await db.execute(sql`alter table marketing_page_views rename to website_fixture_hidden`);
    try {
      const unavailable = await request(url, "marketing");
      assert.equal(unavailable.status, 503); assert.equal((await unavailable.json()).code, "ANALYTICS_STORAGE_UNAVAILABLE");
      const diagnostic = await (await request(diagnosticsUrl, "marketing")).json();
      assert.equal(diagnostic.diagnostics.collection, "enabled");
      assert.equal(diagnostic.diagnostics.storage, "unavailable");
      assert.equal(diagnostic.diagnostics.reason, "storage-unavailable");
      assert.equal((await (await request("/api/track/pageview", "", { pagePath: "/" })).json()).success, false);
      assert.equal((await request("/api/impersonate/current", "marketing")).status, 200);
    } finally { await db.execute(sql`alter table website_fixture_hidden rename to marketing_page_views`); }
    const failure = mock.method(db, "select", () => { throw new Error("Sensitive query must never escape"); });
    try {
      const failed = await request("/__fixture/website-report?environment=preview");
      assert.equal(failed.status, 500); assert.deepEqual(await failed.json(), { code: "ANALYTICS_REQUEST_FAILED" });
    } finally { failure.mock.restore(); }
    const burst = await Promise.all(Array.from({ length: 125 }, (_, i) =>
      request(i % 2 ? "/api/track/pageview" : "/api/analytics/page-view", "", { pagePath: "/private" })));
    assert.ok(burst.some(response => response.status === 429), "Both aliases share rate limiting");
    assert.equal((await request(url, "marketing")).status, 200, "Report reads do not share public collection rate limits");
  } finally {
    mock.restoreAll(); await new Promise<void>(resolve => server.close(() => resolve()));
    await closeWebsiteTelemetryDatabase(); await pool.end();
  }
});
