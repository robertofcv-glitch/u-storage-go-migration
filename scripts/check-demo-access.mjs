import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright";

// Anonymous preview checks only; never submit a quote or persist test data.
const baseURL = process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const browser = await chromium.launch({
  executablePath: existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined,
  headless: true,
  args: ["--no-sandbox"],
});

try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.route("**/api/**", route => {
      if (["GET", "HEAD", "OPTIONS"].includes(route.request().method())) return route.continue();
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${baseURL}/`);
    await page.getByTestId("input-from-address").waitFor();
    assert.equal(await page.locator('a[href="/u-storage"], a[href="/iframe"]').count(), 0);
    assert.equal(await page.locator("iframe").count(), 0);
    if (width < 768) {
      await page.locator('header button[data-slot="sheet-trigger"], header button[aria-haspopup="dialog"]').click();
      const menu = page.getByRole("dialog");
      await menu.waitFor();
      assert.equal(await menu.locator('a[href="/u-storage"], a[href="/iframe"]').count(), 0);
      for (const href of ["/", "/about", "/blog"]) {
        assert.equal(await menu.locator(`a[href="${href}"]`).count(), 1);
      }
      await page.keyboard.press("Escape");
    } else {
      for (const href of ["/", "/about", "/blog"]) {
        assert.equal(await page.locator(`header nav a[href="${href}"]`).count(), 1);
      }
    }

    for (const path of ["/iframe", "/u-storage"]) {
      await page.evaluate(() => localStorage.removeItem("ruku_attribution"));
      const query = "?partner=u-storage&utm_source=demo-test&utm_campaign=move%20%26%20store";
      await page.goto(`${baseURL}${path}${query}`);
      assert.equal(new URL(page.url()).pathname, path, "Both demo URLs must remain independent");
      assert.equal(new URL(page.url()).search, query);
      const iframe = page.getByTestId("iframe-ustorage-go-embed");
      await iframe.waitFor();
      assert.equal(await iframe.getAttribute("src"), "/embed/u-storage");
      const frame = await (await iframe.elementHandle()).contentFrame();
      await frame.getByTestId("button-hero-quote").waitFor();
      await page.waitForFunction(() => {
        const data = JSON.parse(localStorage.getItem("ruku_attribution") || "{}");
        return data.partner === "u-storage" && data.utmSource === "demo-test"
          && data.utmCampaign === "move & store";
      });
      await page.waitForFunction(() =>
        document.querySelector('[data-testid="iframe-ustorage-go-embed"]').offsetHeight > 900);
      // Check the host protocol using messages originating in the actual iframe.
      await frame.evaluate(() => window.parent.postMessage({ type: "ruku-embed:resize", height: 2400 }, "*"));
      await page.waitForFunction(() =>
        document.querySelector('[data-testid="iframe-ustorage-go-embed"]').style.height === "2400px");
      await page.evaluate(() => {
        window.demoResizeReported = false;
        window.addEventListener("message", event => {
          if (event.source === document.querySelector("iframe").contentWindow
              && event.data?.type === "ruku-embed:resize" && event.data.height >= 600) {
            window.demoResizeReported = true;
          }
        });
        document.querySelector("iframe").contentWindow.postMessage(
          { type: "ruku-embed:requestHeight" }, "*");
      });
      await page.waitForFunction(() => window.demoResizeReported);
      // The host intentionally ignores the first scroll request on initial load.
      await frame.evaluate(() => {
        window.parent.postMessage({ type: "ruku-embed:scrollToTop", offset: 400 }, "*");
        window.parent.postMessage({ type: "ruku-embed:scrollToTop", offset: 400 }, "*");
      });
      await page.waitForFunction(() => window.scrollY > 200);
      await frame.getByTestId("button-hero-quote").click();
      await frame.getByRole("heading", { name: /Cotiza tu mudanza|Quote your move/ }).waitFor();
      console.log(`PASS ${path}: ${width}px, widget, attribution, resize, scroll, wizard entry`);
    }

    await page.goto(`${baseURL}/embed/u-storage`);
    await page.getByTestId("button-hero-quote").waitFor();
    assert.equal(await page.locator("iframe").count(), 0);
    await page.goto(`${baseURL}/quote`);
    await page.getByTestId("button-move-availability-calendar").waitFor();
    for (const path of ["/QR", "/qr/"]) {
      await page.goto(`${baseURL}${path}`);
      await page.getByText(/Próximamente|Coming soon/i).first().waitFor();
      assert.equal(await page.getByTestId("nav-mobile-bottom").count(), 0);
      assert.equal(await page.locator('a[href="/quote"]').count(), 0);
    }
    assert.deepEqual(errors, [], "No uncaught browser errors");
    console.log(`PASS public navigation, standalone embed, quote entry, QR: ${width}px`);
    await context.close();
  }
} finally {
  await browser.close();
}
