import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import type { MarketingAttributionReport } from "@shared/marketingAttribution";

function reportFixture(from: string, to: string, model: "first" | "latest"): MarketingAttributionReport {
  return {
    from,
    to,
    model,
    timeZone: "America/Mexico_City",
    totalSubmitted: 12,
    notRecorded: 3,
    undatedSubmitted: 1,
    groups: [
      {
        capture: "public",
        evidence: "explicit",
        utmSource: "newsletter",
        utmMedium: "email",
        utmCampaign: "Spring Launch",
        utmContent: "Hero",
        inferredSource: null,
        channel: null,
        quotes: 5,
        closedMoves: 2,
      },
      {
        capture: "public",
        evidence: "inferred",
        utmSource: null,
        utmMedium: null,
        utmCampaign: null,
        utmContent: null,
        inferredSource: "google",
        channel: "organic_search",
        quotes: 4,
        closedMoves: 1,
      },
      {
        capture: "assisted",
        evidence: "not_recorded",
        utmSource: null,
        utmMedium: null,
        utmCampaign: null,
        utmContent: null,
        inferredSource: null,
        channel: null,
        quotes: 3,
        closedMoves: 0,
      },
    ],
  };
}

test("marketing attribution panel reports cohort/model changes and recovers after a retry", { timeout: 120_000 }, async () => {
  const app = express();
  const server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const { default: react } = await import("@vitejs/plugin-react");
  const { default: tailwindcss } = await import("@tailwindcss/vite");
  const root = path.resolve("client");
  const vite = await createVite({
    configFile: false,
    root,
    cacheDir: path.resolve(".cache/marketing-attribution-browser"),
    resolve: {
      alias: {
        "@": path.resolve("client/src"),
        "@shared": path.resolve("shared"),
        "@assets": path.resolve("attached_assets"),
      },
    },
    plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    server: {
      middlewareMode: true,
      hmr: false,
      fs: { allow: [path.resolve(".")] },
    },
    appType: "custom",
  });

  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml(
    "/",
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/marketingAttributionBrowser.tsx")}"></script></body></html>`,
  )));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    args: ["--no-sandbox"],
  });
  const requests: URL[] = [];
  const unexpectedApi: string[] = [];
  let failFirstTouchOnce = false;
  let releaseInitial: () => void = () => undefined;
  const initialResponseGate = new Promise<void>(resolve => { releaseInitial = resolve; });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(15_000);
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname !== "/api/admin/quotes/marketing-attribution") {
        unexpectedApi.push(url.pathname);
        return route.abort();
      }

      requests.push(url);
      const from = url.searchParams.get("from") || "";
      const to = url.searchParams.get("to") || "";
      const model = url.searchParams.get("model");
      if (model !== "first" && model !== "latest") {
        unexpectedApi.push(`${url.pathname}?${url.searchParams}`);
        return route.fulfill({ status: 400, json: { message: "invalid model" } });
      }
      if (requests.length === 1) await initialResponseGate;
      if (model === "first" && failFirstTouchOnce) {
        failFirstTouchOnce = false;
        return route.fulfill({ status: 503, json: { message: "fixture temporary failure" } });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(reportFixture(from, to, model)),
      });
    });

    const navigation = page.goto(origin);
    const loading = page.getByLabel("Loading marketing attribution");
    await loading.waitFor();
    releaseInitial();
    await navigation;
    await page.getByRole("heading", { name: "Marketing attribution" }).waitFor();
    await page.getByText("Spring Launch", { exact: true }).waitFor();

    const latestInitial = requests[0];
    assert.equal(latestInitial.searchParams.get("model"), "latest");
    assert.match(latestInitial.searchParams.get("from") || "", /^\d{4}-\d{2}-01$/);
    assert.match(latestInitial.searchParams.get("to") || "", /^\d{4}-\d{2}-\d{2}$/);

    const rows = page.locator("tbody tr");
    assert.equal(await rows.count(), 3);
    const explicitRow = await rows.nth(0).innerText();
    assert.match(explicitRow, /newsletter/);
    assert.match(explicitRow, /Spring Launch/);
    assert.match(explicitRow, /Public/);
    assert.match(explicitRow, /Explicit/);
    const inferredRow = await rows.nth(1).innerText();
    assert.match(inferredRow, /organic_search/);
    assert.match(inferredRow, /google/);
    assert.match(inferredRow, /Inferred/);
    const assistedRow = await rows.nth(2).innerText();
    assert.match(assistedRow, /Assisted/);
    assert.match(assistedRow, /Not recorded/);
    assert.match(await page.locator("body").innerText(), /Undated submissions[\s\S]*?1/i);
    assert.match(await page.locator("body").innerText(), /Closed moves are quotes currently in Cerrada-Programada \+ Cerrada-Realizada/);

    const fromField = page.getByLabel("From");
    const toField = page.getByLabel("To");
    await toField.fill("2025-02-28");
    await fromField.fill("2025-02-01");
    await page.waitForFunction(() => {
      const table = document.querySelector("tbody");
      return !!table && table.textContent?.includes("Spring Launch");
    });
    assert.ok(requests.some(url => url.searchParams.get("from") === "2025-02-01" &&
      url.searchParams.get("to") === "2025-02-28" && url.searchParams.get("model") === "latest"),
    "custom date range was requested with the latest-touch model");

    failFirstTouchOnce = true;
    await page.getByRole("combobox", { name: "Attribution model" }).click();
    await page.getByRole("option", { name: "First touch" }).click();
    await page.getByRole("alert").getByText("Marketing attribution is unavailable.").waitFor();
    assert.ok(requests.some(url => url.searchParams.get("from") === "2025-02-01" &&
      url.searchParams.get("to") === "2025-02-28" && url.searchParams.get("model") === "first"),
    "first-touch selection was requested for the chosen date range");

    await page.getByRole("button", { name: "Retry" }).click();
    await page.getByText("Spring Launch", { exact: true }).waitFor();
    assert.equal(requests.filter(url => url.searchParams.get("model") === "first").length, 2,
      "retry made a second first-touch request and recovered");
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(unexpectedApi, []);
    await page.close();
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
