import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import type { Page } from "playwright";

// Exercise the compiled real shell with deterministic long/wide content. No
// fixture route or authentication bypass is added to the application.
export async function checkDashboardScroll(page: Page, role: string) {
  const header = page.locator("header").first();
  const originalHeader = await header.elementHandle();
  assert.equal(await header.evaluate(el => getComputedStyle(el).position), "fixed",
    `${role}: dashboard header is viewport-fixed, not sticky`);
  for (const width of [1365, 390, 320]) {
    await page.setViewportSize({ width, height: 768 });
    await page.waitForTimeout(350); // Sidebar margin animates across the breakpoint.
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      const fixture = document.createElement("section");
      fixture.id = "scroll-regression";
      // Wide data owns a local scroll region; the document owns vertical
      // scrolling. An unbounded child would violate the page contract itself.
      fixture.innerHTML = `
        <div class="sticky top-0 z-40 bg-background" data-scroll-sticky>Page toolbar</div>
        <div data-scroll-wide style="max-width:100%;overflow-x:auto">
          <div style="width:2400px">Deliberately wide content</div>
        </div>
        <div style="height:1100px"></div>
        <button data-scroll-focus>Keyboard target</button>
        <div style="height:1600px"></div>`;
      // Prepend so the toolbar reaches its sticky threshold at the same
      // scroll offsets regardless of the underlying page's natural height.
      document.querySelector("main .workspace-page")!.prepend(fixture);
    });
    assert.ok((await page.locator("#scroll-regression").boundingBox())!.y >= 64, "initial content clears header");
    const states = width >= 1024 ? ["expanded", "collapsed"] : ["mobile"];
    for (const state of states) {
      if (state === "collapsed") {
        await page.getByRole("button", { name: "Collapse sidebar" }).click();
        await page.waitForTimeout(350);
      }
      for (const y of [900, 1500, 400, 0, 1100]) {
        await page.evaluate(y => window.scrollTo(0, y), y);
        await page.waitForFunction(y => Math.abs(window.scrollY - y) < 2, y);
        const geometry = await header.boundingBox();
        assert.ok(geometry && Math.abs(geometry.y) < 1, `${role}/${width}/${state}: header at viewport top after scroll ${y}, got ${geometry?.y}`);
        assert.equal(geometry.height, 64);
        assert.equal(Math.round(geometry.x), state === "expanded" ? 256 : state === "collapsed" ? 64 : 0);
        assert.ok(Math.abs(geometry.x + geometry.width - width) < 1, "header fills available width");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "wide content does not overflow viewport");
        assert.equal(await page.locator("[data-scroll-wide]").evaluate(element =>
          element.scrollWidth > element.clientWidth), true, "wide data remains reachable in its own scroll region");
        assert.equal(await header.evaluate(el => el.contains(document.elementFromPoint(el.getBoundingClientRect().right - 20, 32))), true, "page sticky content cannot cover header controls");
        if (y >= 900) {
          assert.equal(Math.round((await page.locator("[data-scroll-sticky]").boundingBox())!.y), 64, "page toolbar sticks below global header");
        }
      }
      await page.locator("[data-scroll-focus]").focus();
      await page.keyboard.press("Tab");
      await page.locator("[data-scroll-focus]").focus();
      await page.locator("[data-scroll-focus]").evaluate(el => el.scrollIntoView({ block: "start" }));
      assert.ok((await page.locator("[data-scroll-focus]").boundingBox())!.y >= 64, "focused target clears header");
      const language = page.getByRole("button", { name: "Toggle Language" });
      const previousLanguage = await language.innerText();
      await language.click();
      assert.notEqual(await language.innerText(), previousLanguage, "language usable after scrolling");
      await language.click();
      await header.locator('button[aria-haspopup="menu"]').click();
      const menu = page.getByRole("menu");
      await menu.waitFor();
      assert.equal(await menu.evaluate(el => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + 15));
      }), true, "account menu is above content");
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "hidden" });
      if (state === "collapsed") {
        await page.getByRole("button", { name: "Expand sidebar" }).click();
        await page.waitForTimeout(350);
      }
    }
    if (width < 1024) {
      await page.getByRole("button", { name: "Toggle navigation menu" }).click();
      const drawer = page.getByRole("dialog");
      await drawer.waitFor();
      await page.waitForTimeout(550);
      assert.equal(await drawer.evaluate(el => el.contains(document.elementFromPoint(100, 32))), true, "mobile drawer layers above header");
      await page.keyboard.press("Escape");
      await drawer.waitFor({ state: "hidden" });
      assert.equal(await page.getByRole("button", { name: "Toggle navigation menu" }).evaluate(el => el === document.activeElement), true);
    }
    await mkdir("generated-artifacts/navigation", { recursive: true });
    await page.screenshot({ path: `generated-artifacts/navigation/scroll-${role}-${width}.png` });
    await page.locator("#scroll-regression").evaluate(el => el.remove());
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await page.setViewportSize({ width: 1365, height: 768 });
  // Scroll a real section before navigating, without replacing the shell.
  await page.locator("main").evaluate(el => { el.style.minHeight = "3000px"; });
  await page.evaluate(() => window.scrollTo(0, 1000));
  assert.ok(await page.evaluate(() => window.scrollY >= 999));
  const link = page.locator("aside nav a").last();
  const href = await link.getAttribute("href");
  await link.click();
  await page.waitForURL(url => url.pathname === href);
  assert.equal(await originalHeader!.evaluate(el => el.isConnected), true, "section navigation retains header after scrolling");
  assert.equal((await header.boundingBox())!.y, 0);
  await page.locator("main").evaluate(el => { el.style.minHeight = ""; });
  await page.evaluate(() => window.scrollTo(0, 0));
  console.info(`${role}: desktop expanded/collapsed and 390px/320px scroll checks passed`);
}
