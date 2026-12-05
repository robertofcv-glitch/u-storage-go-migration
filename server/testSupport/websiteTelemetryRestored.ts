// Synthetic runner only. No tests can select the restored workspace database.
import { assertIsolatedTestTarget } from "./databaseTarget";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { sql } from "drizzle-orm";
import { marketingPageViews } from "@shared/schema";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
assertIsolatedTestTarget(process.env);
// Exercise production-like settings (existing platform, not fresh launch).
delete process.env.NODE_TEST_CONTEXT;
process.env.NODE_ENV = "development";
process.env.FRESH_LAUNCH_MODE = "false";
process.env.CLERK_ACCOUNT_MODE = "existing-platform";
// No fingerprint and no off switch: collection must be on by default.
delete process.env.WEBSITE_TELEMETRY_APPROVAL;
delete process.env.WEBSITE_TELEMETRY_DISABLED;
const { db, pool, closeWebsiteTelemetryDatabase, inspectWebsiteTelemetryStorage } = await import("../db");
const { collectWebsiteView, websiteAnalyticsReport, websiteTrackingBodyParser } = await import("../websiteAnalytics");
const { installPrivateConsole } = await import("../privateLogging");
const lines: string[] = [];
const restore = installPrivateConsole(line => lines.push(line));
const app = express();
const directory = await mkdtemp(path.join(tmpdir(), "website-persistence-browser-"));
const vite = await (await import("vite")).createServer({
  cacheDir: path.join(directory, "vite"), server: { middlewareMode: true, hmr: false }, appType: "custom",
});
app.use(websiteTrackingBodyParser);
app.post(["/api/track/pageview", "/api/analytics/page-view"], collectWebsiteView);
// Handler fixture only; full-route authorization has its own integration test.
app.get("/report", websiteAnalyticsReport);
app.use(vite.middlewares);
app.use(async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
  `<html><body><h1>Public telemetry fixture</h1><a href="/about">About</a>
  <script type="module" src="/@fs/${path.resolve("server/testSupport/websiteTelemetryBrowser.ts")}"></script></body></html>`)));
const server = createServer(app);
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
const send = (payload: object, alias = "/api/track/pageview", headers = {}) =>
  fetch(base + alias, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(payload) });
const report = async (environment = "preview") => (await fetch(base + `/report?environment=${environment}`)).json();
// The general pool saves normally; telemetry keeps its own separate writer.
async function generalPoolWritable() {
  assert.equal((await pool.query("show default_transaction_read_only")).rows[0].default_transaction_read_only, "off");
  const client = await pool.connect();
  try {
    await client.query("begin");
    assert.equal((await client.query("show transaction_read_only")).rows[0].transaction_read_only, "off");
    await client.query("create temporary table general_write_probe(id int) on commit drop");
    await client.query("insert into general_write_probe values (1)");
    await client.query("rollback");
  } finally { client.release(); }
}
try {
  await generalPoolWritable();
  // Model the current additive rollout in this disposable database. Browser
  // sessions now carry detailed evidence; never install this on a live target.
  await pool.query(await readFile("migrations/0102_quote_attribution_storage.sql", "utf8"));
  let r = await report();
  assert.equal(r.totalViews, 0);
  // Enabled by default: no approval setting is needed and none is reported.
  assert.equal(r.collection.state, "unverified");
  assert.equal(r.collection.reason, null);
  assert.equal(r.collection.lastCommittedAt, null);
  assert.equal(r.collection.diagnostics.collection, "enabled");
  assert.equal(r.collection.diagnostics.storage, "checks-passed");
  assert.equal(r.collection.diagnostics.inspection, "read-only");
  assert.equal(r.collection.diagnostics.writeVerification, "not-attempted");
  assert.equal("approvalReference" in r.collection.diagnostics, false);
  assert.equal("approvalMatches" in r.collection.diagnostics, false);
  await inspectWebsiteTelemetryStorage();
  await generalPoolWritable();
  assert.equal((await db.select().from(marketingPageViews)).length, 0);
  // The explicit off switch is the only thing that stops collection.
  process.env.WEBSITE_TELEMETRY_DISABLED = "true";
  assert.equal((await send({ pagePath: "/" })).status, 503);
  assert.equal((await send({ pagePath: "/about" }, "/api/analytics/page-view")).status, 503);
  r = await report();
  assert.equal(r.totalViews, 0);
  assert.equal(r.collection.state, "disabled");
  assert.equal(r.collection.reason, "disabled");
  assert.equal(r.collection.diagnostics.collection, "disabled");
  assert.equal(r.collection.diagnostics.storage, "checks-passed");
  // Switching off is a choice, not failure evidence.
  assert.equal(r.collection.lastFailure, null);
  assert.equal((await db.select().from(marketingPageViews)).length, 0);
  delete process.env.WEBSITE_TELEMETRY_DISABLED;
  // A leftover fingerprint from the retired approval policy changes nothing.
  process.env.WEBSITE_TELEMETRY_APPROVAL = "a".repeat(64);
  const id = "12345678-1234-4234-8234-123456789abc";
  const start = { pagePath: "/", sessionId: id, utmSource: "google", paidMarker: "google", utmCampaign: "fixture" };
  assert.equal((await send(start)).status, 201);
  r = await report();
  assert.equal(r.collection.state, "recording");
  assert.equal(r.collection.diagnostics.collection, "enabled");
  delete process.env.WEBSITE_TELEMETRY_APPROVAL;
  await Promise.all(Array.from({ length: 4 }, (_, i) => send({
    pagePath: i % 2 ? "/QR" : "/about", sessionId: id, utmSource: "instagram",
  }, i % 2 ? "/api/track/pageview" : "/api/analytics/page-view")));
  const rows = await db.select().from(marketingPageViews);
  assert.equal(rows.length, 5);
  assert.equal(new Set(rows.map(row => row.sessionId)).size, 1);
  assert.ok(rows.every(row => row.utmSource === "google" && row.sourceType === "website:v1:preview:paid_search"));
  r = await report();
  assert.equal(r.totalViews, rows.length); assert.equal(r.recordedSessions, 1);
  assert.equal(r.sources[0].views, 5); assert.equal(r.collection.state, "recording");
  assert.ok(r.collection.lastCommittedAt); assert.equal(r.collection.historicalCompleteness, "unknown");
  await generalPoolWritable();
  for (const alias of ["/api/track/pageview", "/api/analytics/page-view"]) {
    for (const headers of [{ DNT: "1" }, { "Sec-GPC": "1" }]) {
      assert.equal((await (await send({ pagePath: "/" }, alias, headers)).json()).excluded, true);
    }
    assert.equal((await send({ pagePath: "/quote?token=private" }, alias)).status, 400);
  }
  assert.equal((await report()).totalViews, 5);
  process.env.REPLIT_DEPLOYMENT = "1";
  assert.equal((await send({ pagePath: "/QR", sessionId: id, environment: "preview" })).status, 201);
  assert.equal((await report("published")).totalViews, 1);
  assert.equal((await report()).totalViews, 5);
  delete process.env.REPLIT_DEPLOYMENT;
  assert.equal((await report("legacy")).totalViews, 0);
  // Fixture maintenance uses explicit local transaction authority, not the
  // general application API or a new production schema installation path.
  const fixture = await pool.connect();
  try {
    await fixture.query("begin read write");
    await fixture.query("alter table marketing_page_views rename to hidden_telemetry");
    await fixture.query("commit");
    assert.equal((await send({ pagePath: "/", utmSource: "secret@example.test" })).status, 503);
    const failed = await fetch(base + "/report");
    assert.equal(failed.status, 503);
    const { websiteCollectionStatus } = await import("../websiteCollectionStatus");
    const status = await websiteCollectionStatus("preview");
    assert.equal(status.state, "unavailable");
    assert.equal(status.reason, "storage-unavailable");
    assert.ok(status.lastFailureAt);
    await fixture.query("begin read write");
    await fixture.query("alter table hidden_telemetry rename to marketing_page_views");
    await fixture.query("commit");
    // A readable schema is not proof that INSERT will succeed. Simulate
    // write-time read-only and permission failures without altering any role.
    for (const code of ["25006", "42501"]) {
      await fixture.query("begin read write");
      await fixture.query(`create or replace function telemetry_fixture_failure() returns trigger language plpgsql as
        $$begin raise exception 'private fixture write text' using errcode = '${code}'; end$$`);
      await fixture.query("create trigger telemetry_fixture_failure before insert on marketing_page_views for each row execute function telemetry_fixture_failure()");
      await fixture.query("commit");
      assert.equal((await send({ pagePath: "/" })).status, 503);
      r = await report();
      assert.equal(r.totalViews, 5);
      assert.equal(r.collection.state, "unavailable");
      assert.equal(r.collection.reason, code === "25006" ? "read-only" : "permission-denied");
      await fixture.query("begin read write");
      await fixture.query("drop trigger telemetry_fixture_failure on marketing_page_views");
      await fixture.query("drop function telemetry_fixture_failure()");
      await fixture.query("commit");
    }
    assert.equal((await send({ pagePath: "/about", sessionId: id })).status, 201);
    r = await report();
    assert.equal(r.totalViews, 6); assert.equal(r.collection.state, "recording");
    assert.ok(r.collection.lastFailureAt);
  } finally { fixture.release(); }
  // Real Chromium → browser sanitizer/session → collector → committed rows
  // → the environment-filtered report, with the general pool writable.
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  const browserErrors: string[] = [];
  page.on("pageerror", error => browserErrors.push(error.message));
  try {
    await page.goto(base + "/?utm_source=owner-fixture&utm_medium=email&utm_campaign=persisted-browser");
    await page.waitForFunction(() => document.body.dataset.collection === "recorded");
    await page.getByRole("link", { name: "About" }).click();
    await page.waitForFunction(() => document.body.dataset.collection === "recorded");
    await page.reload();
    await page.waitForFunction(() => document.body.dataset.collection === "recorded");
    r = await report();
    assert.equal(r.totalViews, 9); assert.equal(r.recordedSessions, 2);
    assert.equal(r.campaigns.find((campaign: any) => campaign.campaign === "persisted-browser").views, 3);
    const committed = await db.select().from(marketingPageViews);
    assert.equal(committed.length, 10); // 9 preview + 1 published.
    assert.equal(committed.filter(row => row.utmCampaign === "persisted-browser").length, 3);
    process.env.WEBSITE_TELEMETRY_DISABLED = "true";
    await page.goto(base + "/QR");
    await page.waitForFunction(() => document.body.dataset.collection === "unavailable");
    await page.getByRole("link", { name: "About" }).click();
    await page.waitForFunction(() => document.body.dataset.collection === "unavailable");
    assert.equal((await report()).totalViews, 9);
    assert.equal((await report()).collection.reason, "disabled");
    delete process.env.WEBSITE_TELEMETRY_DISABLED;
    await page.goto(base + "/about");
    await page.waitForFunction(() => document.body.dataset.collection === "recorded");
    assert.equal((await report()).totalViews, 10);
    assert.equal((await report()).collection.state, "recording");
  } catch (error) {
    process.stderr.write(JSON.stringify({ browserErrors, body: await page.locator("body").innerText(),
      outcome: await page.locator("body").getAttribute("data-collection") }));
    throw error;
  } finally { await context.close(); await browser.close(); }
  assert.ok(lines.some(line => line.includes('"reason":"storage-unavailable"')));
  assert.equal(lines.some(line => line.includes('"reason":"disabled"')), false);
  for (const value of [id, "secret@example.test", "private fixture write text", "insert into", "DATABASE_URL", "marketing_page_views"])
    assert.equal(lines.join("").includes(value), false, value);
  await generalPoolWritable();
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await vite.close(); await rm(directory, { recursive: true, force: true });
  await closeWebsiteTelemetryDatabase(); await pool.end(); restore();
}
console.log("restored telemetry evidence passed");
