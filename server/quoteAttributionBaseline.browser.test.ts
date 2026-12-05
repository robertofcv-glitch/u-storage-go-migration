import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { quotes } from "@shared/schema";
import { quoteAcquisitionUpdate } from "./services/quoteAttribution";
import { readQuoteAcquisition, writeQuoteAcquisition } from "./services/quoteAcquisitionMetadata";
import { writeCampaignEvidence } from "./services/campaignEvidence";

test("browser arrivals persist through real attribution writers and freeze on submission", { timeout: 180_000 }, async t => {
  // No external providers, customer records or messaging: disposable runner DB.
  const [historical] = await db.insert(quotes).values({
    fromAddress: "Synthetic old origin", toAddress: "Synthetic old destination",
    homeSize: "small", serviceMode: "general_point_to_point", isPartial: true, utmSource: "old-flat-source",
  }).returning();
  await db.execute(sql.raw(await readFile("migrations/0102_quote_attribution_storage.sql", "utf8")));
  await db.execute(sql.raw(await readFile("migrations/reviewed/quote_acquisition_guard.sql", "utf8")));
  await t.test("unused additive migration reverses and reapplies without touching historical fields", async () => {
    const client = await pool.connect();
    try {
      await client.query(await readFile("migrations/reviewed/quote_attribution_rollback.sql", "utf8"));
      const retained = await client.query("SELECT utm_source, to_jsonb(q) ? 'acquisition' AS present FROM quotes q WHERE id=$1", [historical.id]);
      assert.equal(retained.rows[0].utm_source, "old-flat-source");
      assert.equal(retained.rows[0].present, false);
      for (let i = 0; i < 2; i++) {
        await client.query(await readFile("migrations/0102_quote_attribution_storage.sql", "utf8"));
        await client.query(await readFile("migrations/reviewed/quote_acquisition_guard.sql", "utf8"));
      }
    } finally { client.release(); }
  });
  const directory = await mkdtemp(path.join(tmpdir(), "attribution-baseline-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  app.use(express.json());
  // Test-only adapter exercises the production merger + transactional writers.
  // Actual wizard payload/permissions are additionally covered by existing suites.
  app.post("/fixture/draft", async (req, res, next) => {
    try {
      const result = await db.transaction(async tx => {
        const staff = req.body.assisted === true;
        const { acquisition, campaignEvidence, ...flat } = staff ? {} : await quoteAcquisitionUpdate(null, req.body, tx);
        const [q] = await tx.insert(quotes).values({
          fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "small",
          serviceMode: "general_point_to_point", isPartial: true, quoteOrigin: staff ? "assisted" : "public", ...flat,
        }).returning();
        await writeQuoteAcquisition(q.id, acquisition, tx);
        await writeCampaignEvidence(q.id, campaignEvidence, tx, true);
        return readQuoteAcquisition(q, tx);
      });
      res.json(result);
    } catch (e) { next(e); }
  });
  app.post("/fixture/:id/submit", async (req, res, next) => {
    try {
      const result = await db.transaction(async tx => {
        const [row] = await tx.select().from(quotes).where(eq(quotes.id, req.params.id)).for("update");
        const saved = await readQuoteAcquisition(row, tx);
        const { acquisition, campaignEvidence, ...flat } = await quoteAcquisitionUpdate(saved, req.body, tx);
        await writeQuoteAcquisition(row.id, acquisition, tx);
        if (campaignEvidence !== undefined) await writeCampaignEvidence(row.id, campaignEvidence, tx);
        await tx.update(quotes).set({ ...flat, isPartial: false }).where(eq(quotes.id, row.id));
        return readQuoteAcquisition({ ...row, ...flat, isPartial: false }, tx);
      });
      res.json(result);
    } catch (e) { next(e); }
  });
  app.get(["/", "/about", "/mudanza/reserva", "/presentation"], async (req, res) =>
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl, `<html><body>
      <a href="/about">About</a><a href="/">Home</a>
      <script type="module" src="/@fs/${path.resolve("server/testSupport/quoteAttributionBaseline.ts")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const tagged = "?utm_source=U-Storage.com.mx&utm_medium=email&utm_campaign=A&utm_content=t1-a-ola1&utm_term=pilot";
  const run = async (scenario: string) => {
    const context = await browser.newContext(), page = await context.newPage();
    const go = async (route: string, referer?: string) => {
      await page.goto(origin + route, { referer });
      await page.waitForFunction(() => typeof (window as any).evidence === "function");
    };
    const post = (url: string, extra: Record<string, any> = {}) => page.evaluate(async ({ url, extra }) => {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(window as any).evidence(), ...extra }) });
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    }, { url, extra });
    try {
      if (scenario === "e") await go("/", "https://u-storage.com.mx/mudanzas/");
      else await go((scenario === "b" ? "/mudanza/reserva" : "/") + tagged);
      if (scenario === "b") { await page.getByRole("link", { name: "About" }).click(); await page.waitForFunction(() => !!(window as any).evidence); }
      const draft = await post("/fixture/draft", { assisted: scenario === "f" });
      if (scenario === "c") {
        await page.evaluate(() => sessionStorage.removeItem("ruku_campaign_session_v1"));
        await go("/presentation?utm_source=newsletter&utm_campaign=B&utm_content=t2-b-ola2");
      }
      if (scenario === "d") await go("/");
      const submitted = await post(`/fixture/${draft.id}/submit`);
      assert.equal(submitted.isPartial, false);
      if (scenario === "f") {
        assert.equal(submitted.acquisition, null);
        assert.equal(submitted.utmSource, null);
        assert.equal(submitted.campaignEvidence.status, "assisted");
      } else if (scenario === "e") {
        assert.equal(submitted.acquisition.first.referringHost, "u-storage.com.mx");
        assert.equal(submitted.acquisition.first.classification, "referral");
        assert.equal(submitted.acquisition.first.utmSource, undefined);
        assert.equal(submitted.utmSource, null);
      } else {
        assert.equal(submitted.acquisition.first.utmSource, "U-Storage.com.mx");
        assert.equal(submitted.acquisition.first.utmContent, "t1-a-ola1");
        assert.equal(submitted.acquisition.first.utmCampaign, "A");
        assert.equal(submitted.acquisition.first.landingPage, scenario === "b" ? "/mudanza/reserva" : "/");
        assert.ok(submitted.acquisition.first.capturedAt);
        assert.equal(submitted.acquisition.latest.utmCampaign, scenario === "c" ? "B" : "A");
        assert.equal(submitted.utmCampaign, scenario === "c" ? "B" : "A");
        if (scenario === "c") {
          assert.equal(submitted.campaignEvidence.session.last.utmCampaign, "B");
          assert.equal(submitted.campaignEvidence.draftSession.first.utmCampaign, "A");
        }
        const retry = await post(`/fixture/${draft.id}/submit`);
        assert.deepEqual(retry.acquisition, submitted.acquisition);
        await assert.rejects(db.execute(sql`UPDATE quotes SET acquisition=NULL WHERE id=${draft.id}`),
          (error: any) => /immutable/.test(error.cause?.message || error.message));
      }
    } finally { await context.close(); }
  };
  try {
    for (const [key, name] of [
      ["a", "tagged home arrival then submission"],
      ["b", "tagged non-home arrival and navigation then submission"],
      ["c", "draft A returns through B: first A, latest B, frozen at submission"],
      ["d", "direct return retains tagged referral"],
      ["e", "untagged U-Storage referral stays separate from explicit UTMs"],
      ["f", "assisted capture never inherits operator campaign"],
      ["g", "t1-a-ola1 and original sanitized source case persist intact"],
    ]) await t.test(`${key}: ${name}`, () => run(key));
    await t.test("historical drafts are not backfilled by later submissions", async () => {
      const old = await readQuoteAcquisition(historical);
      const changed = await quoteAcquisitionUpdate(old, {
        acquisition: { version: 1, first: { capturedAt: Date.now(), landingPage: "/", utmSource: "newsletter" } },
      });
      assert.deepEqual(changed, {});
      assert.equal(old.acquisition, null);
      assert.equal(old.utmSource, "old-flat-source");
    });
    await t.test("rollback refuses to discard evidence", async () => {
      const client = await pool.connect();
      try {
        await assert.rejects(client.query(await readFile("migrations/reviewed/quote_attribution_rollback.sql", "utf8")), /evidence exists/);
        await client.query("ROLLBACK");
      } finally { client.release(); }
    });
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true }); await pool.end();
  }
});
