import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { sql } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { CAMPAIGN_API, CAMPAIGN_ORIGIN, USTORAGE_CAMPAIGNS, externalCampaignTags } from "@shared/campaignLinks";
import { makeAcquisitionTouch } from "@shared/quoteAttribution";
import { writeCampaignEvidence } from "./services/campaignEvidence";
import { db, pool, closeWebsiteTelemetryDatabase } from "./db";
import { freshLaunchState, platformRoles, platformRoleModules, userRoles, adminPermissions, marketingPageViews, marketingCampaignLinks, quotes } from "@shared/schema";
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
    teammate: "fixture-marketing-teammate@u-storagelogistics.com", analytics: "fixture-analytics@u-storagelogistics.com",
    database: "fixture-database@u-storagelogistics.com", other: "fixture-other@u-storagelogistics.com" };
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
  const request = async (path: string, actor = "", body?: object, headers: Record<string, string> = {}, method = body ? "POST" : "GET") => {
    const response = await fetch(base + path, { method,
      headers: { "Content-Type": "application/json", Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}`, ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  try {
    const userIds: Record<string, string> = {};
    for (const actor of Object.keys(emails)) {
      const identity = await (await request("/api/impersonate/current", actor)).json();
      userIds[actor] = identity.user.id;
      if (actor === "root") continue;
      const [role] = await db.insert(platformRoles).values({ slug: `website_${actor}`, name: `Website ${actor}` }).returning();
      await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: `module:${actor === "other" ? "dashboard" : actor === "teammate" ? "marketing" : actor}` });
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
    const savedViews = await db.select().from(marketingPageViews).orderBy(marketingPageViews.createdAt);
    assert.equal(savedViews.length, 2);
    for (const row of savedViews) {
      assert.equal(row.utmSource, "google"); assert.equal(row.utmCampaign, "launch");
      assert.equal(row.referrerUrl, "google.com"); assert.equal(row.sourceType, "website:v1:preview:paid_search");
      assert.equal(row.userId, null); assert.equal(row.pageTitle, null); assert.equal(row.userAgent, null);
      assert.equal(row.ipCity, null); assert.notEqual(row.sessionId, id);
    }
    assert.equal(savedViews[0].sessionId, savedViews[1].sessionId);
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
    assert.equal(JSON.stringify(report).includes(savedViews[0].sessionId!), false);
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
    // Reproduce an unapplied rollout, then install just the reviewed DDL on the isolated fixture.
    await db.execute(sql`drop table marketing_campaign_links`);
    const campaign = { landingPath: "/about", utmSource: "newsletter", utmMedium: "email",
      utmCampaign: "otoño 2026", utmContent: "botón principal", note: "Internal October — CTA" };
    const list = (actor = "marketing", query = "", before?: string) => request(`${CAMPAIGN_API}/search`, actor, { query, before });
    assert.equal((await (await list()).json()).code, "CAMPAIGN_LIBRARY_UNAVAILABLE");
    const unavailableSave = await request(CAMPAIGN_API, "marketing", campaign);
    assert.equal(unavailableSave.status, 503);
    assert.equal((await unavailableSave.text()).includes(campaign.note), false);
    assert.equal((await request(url, "marketing")).status, 200, "Campaign storage must not gate analytics");
    await db.execute(sql.raw(await readFile("migrations/0087_marketing_campaign_links.sql", "utf8")));
    await db.execute(sql.raw(await readFile("migrations/0095_campaign_attribution.sql", "utf8")));
    assert.deepEqual(await (await list()).json(), { links: [], next: null });
    for (const actor of ["analytics", "database", "other", ""]) {
      for (const response of [await list(actor), await request(CAMPAIGN_API, actor, campaign),
        await request(`${CAMPAIGN_API}/00000000-0000-4000-8000-000000000000/note`, actor, { note: "blocked" }, {}, "PATCH")]) {
        assert.ok([401, 403].includes(response.status), `${actor} unexpected status: ${response.status}`);
      }
    }
    assert.equal((await request("/api/admin/db/tables/marketing_campaign_links/metadata", "database")).status, 404);
    for (const invalid of [
      { landingPath: "https://example.test/path" }, { landingPath: "/about?token=example" },
      { landingPath: "/dashboard" }, { utmSource: "visitor@example.test" }, { utmCampaign: "unknown" },
      { utmMedium: "5599999999" }, { utmContent: "password" }, { note: "x".repeat(501) },
      { url: "https://example.test" }, { createdBy: "not-the-caller" },
    ]) {
      assert.equal((await request(CAMPAIGN_API, "marketing", { ...campaign, ...invalid })).status, 400);
    }
    const response = await request(CAMPAIGN_API, "marketing", campaign);
    assert.equal(response.status, 201);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const saved = await response.json();
    const publicUrl = new URL(saved.url);
    assert.equal(publicUrl.origin, CAMPAIGN_ORIGIN);
    assert.equal(publicUrl.pathname, "/about");
    assert.deepEqual(Object.fromEntries(publicUrl.searchParams), {
      utm_source: campaign.utmSource, utm_medium: campaign.utmMedium, utm_campaign: campaign.utmCampaign, utm_content: campaign.utmContent,
    });
    assert.equal(saved.note, campaign.note);
    for (const value of ["OCTOBER", "NEWSLETTER", "Otoño"]) {
      assert.deepEqual((await (await list("teammate", value)).json()).links, [saved]);
    }
    assert.deepEqual((await (await list("teammate", "%")).json()).links, [], "Search treats wildcard text literally");
    const notePath = `${CAMPAIGN_API}/${saved.id}/note`;
    assert.equal((await request(notePath, "teammate", { note: "Partner directory", utmSource: "changed" }, {}, "PATCH")).status, 400);
    const edited = await request(notePath, "teammate", { note: "Partner directory" }, {}, "PATCH");
    assert.equal(edited.status, 200);
    assert.deepEqual(await edited.json(), { ...saved, note: "Partner directory" });
    assert.deepEqual((await (await list("marketing", "directory")).json()).links, [{ ...saved, note: "Partner directory" }]);
    const [stored] = await db.select().from(marketingCampaignLinks);
    assert.equal(stored.createdBy, userIds.marketing);
    assert.equal(stored.updatedBy, userIds.teammate);
    assert.ok(stored.updatedAt >= stored.createdAt);
    await db.insert(marketingCampaignLinks).values(Array.from({ length: 25 }, () => ({
      landingPath: "/about", utmSource: "newsletter", utmMedium: "email", utmCampaign: "follow-up",
      url: saved.url, createdBy: userIds.marketing, updatedBy: userIds.marketing, createdAt: stored.createdAt,
    })));
    const firstPage = await (await list()).json();
    assert.equal(firstPage.links.length, 25);
    assert.equal(firstPage.next, firstPage.links.at(-1).id);
    const secondPage = await (await list("marketing", "", firstPage.next)).json();
    assert.equal(secondPage.links.length, 1);
    assert.equal(secondPage.next, null);
    assert.equal(new Set([...firstPage.links, ...secondPage.links].map(link => link.id)).size, 26);
    // External/generated partner links share the same canonical matching and
    // role-protected reporting surface; no contacts or notes enter telemetry.
    let partnerId = "";
    for (const link of USTORAGE_CAMPAIGNS) {
      const input = { name: link.name, partner: "U-Storage", placement: link.placement,
        origin: link.origin, note: "Private preparation",
        ...(link.origin === "external" ? { url: link.url } : externalCampaignTags(link.url)!) };
      const registered = await request(CAMPAIGN_API + "/u-storage", "marketing", input);
      assert.equal(registered.status, 201, await registered.clone().text());
      const row = await registered.json();
      assert.equal(row.url, link.url);
      assert.equal((await (await request(CAMPAIGN_API, "marketing", input)).json()).id, row.id);
      assert.equal((await request(CAMPAIGN_API, "marketing", { ...input, placement: "Different placement" })).status, 409);
      if (!partnerId) partnerId = row.id;
    }
    const arrival = makeAcquisitionTouch({ capturedAt: Date.now(), landingPage: "/",
      ...externalCampaignTags(USTORAGE_CAMPAIGNS[0].url) })!;
    const sid = "32345678-1234-4234-8234-123456789abc";
    const campaignEvidence = { status: "recorded", session: { version: 1, id: sid,
      startedAt: arrival.capturedAt, activeAt: arrival.capturedAt, first: arrival, last: arrival } };
    assert.equal((await request("/api/track/pageview", "", { pagePath: "/", sessionId: sid, campaignEvidence })).status, 201);
    await db.transaction(async tx => {
      const [quote] = await tx.insert(quotes).values({
        fromAddress: "Synthetic partner origin", toAddress: "Synthetic partner destination", homeSize: "small",
        serviceMode: "general_point_to_point", isPartial: false, commercialStage: "confirmed",
      }).returning();
      await writeCampaignEvidence(quote.id, campaignEvidence, tx, true);
    });
    const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
    const cohort = { startDate: localDay, endDate: localDay, environment: "preview", touch: "first" };
    for (const actor of ["", "analytics", "other", "database"])
      assert.ok([401, 403].includes((await request(CAMPAIGN_API + "/report", actor, cohort)).status));
    const partnerReport = await request(CAMPAIGN_API + "/report", "marketing", cohort);
    assert.equal(partnerReport.status, 200, await partnerReport.clone().text());
    const partnerResults = await partnerReport.json();
    const partnerRow = partnerResults.links.find((row: any) => row.id === partnerId);
    assert.equal(partnerRow.sessions, 1);
    assert.equal(partnerRow.submittedQuotes, 1);
    assert.equal(partnerRow.bookings, 1);
    assert.equal(partnerRow.quoteConversion, 100);
    assert.equal(partnerRow.bookingConversion, 100);
    assert.ok(!JSON.stringify(partnerResults).includes(sid));
    assert.ok(!JSON.stringify(partnerResults).includes("Private preparation"));
    assert.equal((await request("/api/track/pageview", "", {
      pagePath: publicUrl.pathname, utmSource: publicUrl.searchParams.get("utm_source"), utmMedium: publicUrl.searchParams.get("utm_medium"),
      utmCampaign: publicUrl.searchParams.get("utm_campaign"), utmContent: publicUrl.searchParams.get("utm_content"), note: saved.note,
    })).status, 201);
    const tracked = await (await request(url, "marketing")).json();
    assert.deepEqual(tracked.campaigns.find((row: any) => row.campaign === campaign.utmCampaign),
      { source: campaign.utmSource, medium: campaign.utmMedium, campaign: campaign.utmCampaign, views: 1 });
    for (const value of [campaign.utmContent, campaign.note, "Partner directory"]) assert.equal(JSON.stringify(tracked).includes(value), false);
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
