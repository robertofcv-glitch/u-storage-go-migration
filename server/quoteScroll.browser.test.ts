import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

test("quote columns and table scroll independently of the toolbar", { timeout: 90_000 }, async () => {
  const app = express(), server = createServer(app);
  const directory = await mkdtemp(path.join(tmpdir(), "quote-scroll-browser-"));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get("/admin/dashboard/quotes", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteScrollBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
    const quotes = Array.from({ length: 40 }, (_, index) => ({
      id: String(index), quoteNumber: `SCROLL-${index}`, contactName: `Cliente ${index}`,
      commercialState: index < 20 ? "under_review" : "submitted_new",
      fromAddress: "Origen de prueba", toAddress: "Destino de prueba", quoteOrigin: "assisted",
      createdAt: "2026-10-01T12:00:00Z", acquisitionAvailable: true,
    }));
    await page.route("**/*", async route => {
      const p = new URL(route.request().url()).pathname;
      if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "fixture-session" } });
      if (!p.startsWith("/api/")) return route.continue();
      if (p === "/api/impersonate/current") return route.fulfill({ json: { user: {
        id: "admin-fixture", email: "fixture@example.test", roles: [{ role: "admin" }],
        platformRoles: ["commercial"], activePlatformRole: "commercial",
        effectivePermissions: ["module:quotes", "action:quotes:manage", "capability:quotes:assisted"],
      } } });
      if (p === "/api/admin/quotes") return route.fulfill({ json: { quotes } });
      if (p === "/api/admin/assisted-quotes/drafts") return route.fulfill({ json: { drafts: [] } });
      if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "under_review", version: 1 } });
      return route.fulfill({ json: {} });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${address.port}/admin/dashboard/quotes`);
    await page.locator(".sales-kanban-cards").first().waitFor();
    for (const { width, height } of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 1024, height: 600 },
      { width: 390, height: 900 },
    ]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(100);
      const documentGeometry = await page.evaluate(() => {
        const scroller = document.scrollingElement!;
        window.scrollTo(0, scroller.scrollHeight);
        return {
          height: innerHeight,
          scrollHeight: scroller.scrollHeight,
          scrollTop: scrollY,
          scrollingElement: document.scrollingElement?.tagName,
          bodyHeight: document.body.scrollHeight,
          overflowing: [...document.body.querySelectorAll<HTMLElement>("*")]
            .filter(element => getComputedStyle(element).position !== "fixed" && element.getBoundingClientRect().bottom + scrollY > innerHeight + 8)
            .slice(0, 15).map(element => ({
              tag: element.tagName, class: element.className,
              bottom: element.getBoundingClientRect().bottom + scrollY,
              height: element.getBoundingClientRect().height,
            })),
          main: document.querySelector("main")!.getBoundingClientRect().toJSON(),
        };
      });
      assert.ok(documentGeometry.scrollHeight <= height + 1 && documentGeometry.scrollTop <= 1,
        `${width}x${height}: no page scroll below the board: ${JSON.stringify(documentGeometry)}`);
      const result = await page.evaluate(() => {
        const columns = [...document.querySelectorAll<HTMLElement>(".sales-kanban-cards")];
        const heading = document.querySelector(".sales-kanban-column header")!;
        const toolbar = document.querySelector(".sales-quotes-toolbar")!;
        const top = heading.getBoundingClientRect().top, toolbarTop = toolbar.getBoundingClientRect().top;
        columns[1].scrollTop = 200;
        return {
          scrolled: columns[1].scrollTop > 0, secondUnchanged: columns[0].scrollTop === 0,
          headingFixed: heading.getBoundingClientRect().top === top,
          toolbarFixed: toolbar.getBoundingClientRect().top === toolbarTop,
          keyboard: columns[0].tabIndex === 0,
        };
      });
      assert.deepEqual(result, { scrolled: true, secondUnchanged: true, headingFixed: true, toolbarFixed: true, keyboard: true });
      const geometry = await page.locator(".sales-worklist-results").evaluate(element => ({
        bottom: element.getBoundingClientRect().bottom, height: element.getBoundingClientRect().height, viewport: innerHeight,
      }));
      assert.ok(geometry.bottom >= geometry.viewport - 24 && geometry.bottom <= geometry.viewport,
        `${width}: results reach bottom of viewport: ${JSON.stringify(geometry)}`);
      assert.ok(geometry.height >= height * 0.45, `${width}: results get most of the viewport`);
      // Hidden date labels remain available to assistive technology, but
      // focusing the final card must scroll its column, not the document.
      const populatedColumn = page.locator(".sales-kanban-cards").nth(1);
      await populatedColumn.getByRole("button", { name: "Abrir", exact: true }).last().focus();
      assert.ok(await populatedColumn.evaluate(element => element.scrollTop > 0),
        `${width}: the final card remains reachable`);
      assert.equal(await page.evaluate(() => scrollY), 0, `${width}: card focus does not move the page`);
      assert.ok(await populatedColumn.locator(".sr-only").count() > 0, "date context remains accessible");
      await mkdir("generated-artifacts", { recursive: true });
      await page.screenshot({ path: `generated-artifacts/quotes-board-layout-${width}.png` });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Lista", exact: true }).click();
    const table = page.locator(".sales-quote-table-scroll");
    await table.waitFor();
    assert.ok(await table.evaluate(element => {
      element.scrollTop = 300;
      return element.scrollTop > 0 && element.scrollHeight > element.clientHeight;
    }), "list has its own vertical scrolling");
    assert.ok(await table.evaluate(element => {
      element.scrollLeft = 200;
      return element.scrollLeft > 0;
    }), "wide table supports horizontal scrolling");
    const headerPosition = await table.evaluate(element => {
      const header = element.querySelector("thead th")!;
      return { header: header.getBoundingClientRect().top, container: element.getBoundingClientRect().top };
    });
    assert.ok(Math.abs(headerPosition.header - headerPosition.container) <= 2,
      `table headings stay at the top, not midway through rows: ${JSON.stringify(headerPosition)}`);
    assert.ok(await page.evaluate(() => {
      window.scrollTo(0, document.scrollingElement!.scrollHeight);
      return scrollY === 0;
    }), "switching to the list does not leave a blank page scroll range");
    await page.screenshot({ path: "generated-artifacts/quotes-list-layout.png" });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
