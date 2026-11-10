import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("quote columns and table scroll independently of the toolbar", { timeout: 90_000 }, async () => {
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ server: { middlewareMode: true, hmr: false }, appType: "custom" });
  app.get("/scroll-test", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteScrollBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${address.port}/scroll-test`);
    await page.locator(".sales-kanban-cards").first().waitFor();
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const result = await page.evaluate(() => {
        const columns = [...document.querySelectorAll<HTMLElement>(".sales-kanban-cards")];
        const heading = document.querySelector(".sales-kanban-column header")!;
        const toolbar = document.querySelector(".sales-quotes-toolbar")!;
        const top = heading.getBoundingClientRect().top, toolbarTop = toolbar.getBoundingClientRect().top;
        columns[0].scrollTop = 200;
        return {
          scrolled: columns[0].scrollTop > 0, secondUnchanged: columns[1].scrollTop === 0,
          headingFixed: heading.getBoundingClientRect().top === top,
          toolbarFixed: toolbar.getBoundingClientRect().top === toolbarTop,
          keyboard: columns[0].tabIndex === 0,
        };
      });
      assert.deepEqual(result, { scrolled: true, secondUnchanged: true, headingFixed: true, toolbarFixed: true, keyboard: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Switch view" }).click();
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
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
