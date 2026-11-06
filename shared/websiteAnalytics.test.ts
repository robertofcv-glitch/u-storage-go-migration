import test from "node:test";
import assert from "node:assert/strict";
import { aggregateWebsite, safeWebsiteView, websiteAcquisition, websiteRange, WEBSITE_OWN_HOSTS, type WebsiteRow } from "./websiteAnalytics";
import { canAccessAdminPage } from "./adminPageAccess";
import { reconcileAdminWorkspaceLayout } from "./adminWorkspaces";

test("inclusive UTC ranges are bounded, strict and default to published", () => {
  assert.deepEqual(websiteRange({}, new Date("2026-11-04T00:01Z")), { startDate: "2026-10-06", endDate: "2026-11-04", environment: "published" });
  for (const query of [
    { startDate: "2026-02-30" }, { startDate: "2026-10-10", endDate: "2026-10-09" },
    { startDate: ["2026-10-01"] }, { startDate: "2020-01-01" }, { environment: "all" }, { environment: ["published"] }, { endDate: "2099-01-01" },
  ]) assert.throws(() => websiteRange(query));
});
test("source classification trusts bounded evidence, never client classifications or substring spoofing", () => {
  const classify = (input: Record<string, unknown>) => websiteAcquisition({ pagePath: "/", ...input }, [...WEBSITE_OWN_HOSTS]);
  for (const [input, source, channel] of [
    [{ referrerUrl: "https://www.google.com/search?q=private" }, "google", "organic_search"],
    [{ referrerUrl: "https://google.com.evil.test/google.com" }, "google.com.evil.test", "referral"],
    [{ utmSource: "google", utmMedium: "cpc" }, "google", "paid_search"],
    [{ paidMarker: "google" }, "google", "paid_search"],
    [{ referrerUrl: "https://l.instagram.com/path" }, "instagram", "organic_social"],
    [{ utmSource: "instagram", utmMedium: "paid_social" }, "instagram", "paid_social"],
    [{ referrerUrl: "https://chatgpt.com/c/private" }, "chatgpt.com", "ai"],
    [{ utmSource: "newsletter", utmMedium: "email" }, "newsletter", "email"],
    [{ utmSource: "launch", utmCampaign: "november" }, "launch", "tagged"],
    [{ pagePath: "/qr" }, "qr", "qr"],
    [{ referrerUrl: "https://u-storage-go.com.mx/about" }, "direct_unknown", "direct_unknown"],
    [{ sourceType: "paid" }, "direct_unknown", "direct_unknown"],
  ] as const) {
    const a = classify(input); assert.equal(a.source, source); assert.equal(a.channel, channel);
  }
  const safe = safeWebsiteView({ pagePath: "/", sessionId: "private@example.test", pageTitle: "Private",
    userId: "customer", sourceType: "paid", utmCampaign: "password_secret", utmSource: "alice@example.test",
    utmMedium: "8009660000", referrerUrl: "https://user:password@example.test/path?token=private" });
  assert.ok(safe); assert.equal(safe.sessionId, undefined); assert.equal(safe.utmSource, undefined);
  assert.equal(safe.utmCampaign, undefined); assert.equal(safe.referrerUrl, undefined);
  assert.equal(safe.utmMedium, undefined); assert.equal("userId" in safe, false); assert.equal("pageTitle" in safe, false);
  for (const pagePath of ["/admin/dashboard", "/dashboard", "/auth/continue", "/quote-access", "/pay/toku/secret", "/mover/invitations/secret", "/quote?token=secret", "/blog/%65mail", "/reset-password"])
    assert.equal(safeWebsiteView({ pagePath }), null, pagePath);
});
test("moving between the site's own published domains is never an outside referral", () => {
  assert.equal(WEBSITE_OWN_HOSTS.some(host => host.includes("rukumove")), false);
  const own = ["u-storage-go.com.mx", "www.u-storage-go.com.mx", "u-storage-go-V2.replit.app"];
  for (const host of own) assert.ok(WEBSITE_OWN_HOSTS.includes(host as never), host);
  // Serving host plus own domains, as the collector passes them.
  for (const servingHost of [...own, "127.0.0.1"]) for (const from of own) for (const url of
    [`https://${from}/about`, `https://${from.toUpperCase()}/QR`, `http://${from}/`]) {
    const view = safeWebsiteView({ pagePath: "/", referrerUrl: url }, [servingHost, ...WEBSITE_OWN_HOSTS]);
    assert.ok(view); assert.equal(view.referrerUrl, undefined, url);
    assert.equal(view.channel, "direct_unknown", url); assert.equal(view.source, "direct_unknown", url);
  }
  const rows: WebsiteRow[] = own.map(from => ({ pagePath: "/about", createdAt: "2026-10-01T00:00:00Z",
    sourceType: "organic", referrerUrl: `https://${from}/` }));
  const report = aggregateWebsite(rows, { startDate: "2026-10-01", endDate: "2026-10-01", environment: "legacy" }, null, [...WEBSITE_OWN_HOSTS]);
  assert.equal(report.referrers.length, 0); assert.equal(report.sources[0].channel, "direct_unknown");
  // An unrelated domain still counts as an outside referral.
  assert.equal(safeWebsiteView({ pagePath: "/", referrerUrl: "https://partner.example.com/" }, [...WEBSITE_OWN_HOSTS])?.channel, "referral");
});
test("daily series, missing sessions, QR, campaign totals and environments are internally consistent", () => {
  const rows: WebsiteRow[] = [
    { pagePath: "/", createdAt: "2026-10-01T23:59:59Z", sessionId: "one", sourceType: "website:v1:published:organic_search", utmSource: "google" },
    { pagePath: "/about", createdAt: "2026-10-02T00:00:00Z", sessionId: "one", sourceType: "website:v1:published:organic_search", utmSource: "google" },
    { pagePath: "/QR", createdAt: "2026-10-02T18:00:00Z", sessionId: "two", sourceType: "website:v1:published:qr" },
    { pagePath: "/", createdAt: "2026-10-02T23:59:59Z", sourceType: "website:v1:published:direct_unknown" },
    { pagePath: "/", createdAt: "2026-10-03T00:00:00Z", sourceType: "website:v1:published:direct_unknown" },
    { pagePath: "/", createdAt: "2026-10-01T00:00:00Z", sourceType: "website:v1:preview:direct_unknown" },
    { pagePath: "/about", createdAt: "2026-10-01T00:00:00Z", sourceType: "organic", referrerUrl: "https://www.u-storage-go.com.mx/quote?secret=private" },
    { pagePath: "/pay/toku/secret", createdAt: "2026-10-01T00:00:00Z", sourceType: "website:v1:published:referral" },
  ];
  const range = { startDate: "2026-09-30", endDate: "2026-10-02", environment: "published" as const };
  const report = aggregateWebsite(rows, range, "2026-10-01T23:59:59Z", [...WEBSITE_OWN_HOSTS]);
  assert.equal(report.totalViews, 4); assert.equal(report.recordedSessions, 2);
  assert.equal(report.viewsPerSession, 1.5); assert.equal(report.viewsWithoutSession, 1);
  assert.deepEqual(report.daily.map(d => [d.date, d.views, d.sessions]), [["2026-09-30", 0, 0], ["2026-10-01", 1, 1], ["2026-10-02", 3, 2]]);
  for (const parts of [report.sources, report.pages, report.campaigns]) assert.equal(parts.reduce((sum, p) => sum + p.views, 0), 4);
  assert.equal(report.sources.reduce((sum, s) => sum + s.share, 0), 100);
  assert.equal(report.pages.find(p => p.path === "/QR")?.views, 1);
  const legacy = aggregateWebsite(rows, { ...range, environment: "legacy" }, null, [...WEBSITE_OWN_HOSTS]);
  assert.equal(legacy.totalViews, 1); assert.equal(legacy.referrers.length, 0); assert.equal(legacy.sources[0].channel, "direct_unknown");
  assert.equal(aggregateWebsite(rows, { ...range, environment: "preview" }, null).totalViews, 1);
  const json = JSON.stringify(report); assert.equal(json.includes('"sessionId"'), false); assert.equal(json.includes("secret"), false);
});
test("Marketing page access and saved workspace placements do not broaden Analytics", () => {
  const path = "/admin/dashboard/website-analytics";
  assert.equal(canAccessAdminPage(path, ["module:marketing"]), true);
  assert.equal(canAccessAdminPage(path, ["module:analytics"]), false);
  assert.equal(canAccessAdminPage("/admin/dashboard/analytics", ["module:marketing"]), false);
  const layout = reconcileAdminWorkspaceLayout([{ href: "/admin/dashboard/blog", workspaceKey: "admin-system", position: 0 }]);
  assert.equal(layout.find(item => item.href === "/admin/dashboard/blog")?.workspaceKey, "admin-system");
  assert.equal(layout.filter(item => item.href === path).length, 1);
  assert.equal(layout.find(item => item.href === path)?.workspaceKey, "admin-growth");
});
