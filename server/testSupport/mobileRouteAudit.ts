import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import type { Page } from "playwright";

// Full compiled application, isolated identity/APIs supplied by the navigation
// fixture. This is browser emulation, not iOS/Android hardware evidence.
export async function checkMobileRoutes(page: Page, origin: string, role: string, routes: string[]) {
  const label = process.env.MOBILE_AUDIT_LABEL || "after";
  const dir = `generated-artifacts/mobile/${label}`;
  await mkdir(dir, { recursive: true });
  const rows: unknown[] = [];
  const failures: string[] = [];
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 360, 390, 430, 768, 820, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: width === 820 ? 390 : 844 });
    for (const href of routes) {
      await page.goto(origin + href);
      await page.waitForFunction(() => (document.getElementById("root")?.textContent?.length || 0) > 0);
      await page.getByRole("status").filter({ hasText: /Loading section|Cargando sección/ }).waitFor({ state: "hidden" });
      await page.waitForTimeout(120);
      const layout = await page.evaluate(() => {
        const width = innerWidth;
        const clipped = [...document.querySelectorAll("main a, main button, main input, main select, main textarea, main [role=button], main [role=tab], main [role=menuitem], main h1, main h2, main h3, main p")].filter(el => {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height || (r.left >= -1 && r.right <= width + 1)) return false;
          // Intentionally scrollable tables/boards are not document overflow.
          for (let parent = el.parentElement; parent; parent = parent.parentElement) {
            if (["auto", "scroll"].includes(getComputedStyle(parent).overflowX)) return false;
          }
          return true;
        }).slice(0, 12).map(el => ({ tag: el.tagName, text: el.textContent?.slice(0, 65), classes: el.getAttribute("class") }));
        return { documentWidth: document.documentElement.scrollWidth, viewport: width, clipped };
      });
      const broken = layout.documentWidth > width + 1 || layout.clipped.length > 0;
      rows.push({ role, language: process.env.MOBILE_AUDIT_LANGUAGE || "es", href, width, height: page.viewportSize()?.height, ...layout, result: broken ? "overflow" : "pass" });
      if (broken) failures.push(`${role} ${width} ${href}`);
      if ((width === 320 && (broken || href === routes[0])) || (width === 1440 && href === routes[0])) {
        await page.screenshot({ path: `${dir}/${role}-${width}-${href.replace(/\W+/g, "-")}.png` });
      }
    }
    // Every role gets drawer checks at every phone/tablet width, including a
    // short landscape viewport. Radix owns focus trapping/restoration.
    if (width < 1024 && role !== "public") {
      const trigger = page.getByRole("button", { name: /Toggle navigation menu|Abrir navegación|Open navigation|Menú de navegación/ });
      await trigger.click();
      const drawer = page.getByRole("dialog", { name: /Navegación del panel|Dashboard navigation/ });
      await drawer.waitFor();
      const last = drawer.locator("nav a").last();
      if (await last.count()) {
        await last.scrollIntoViewIfNeeded();
        await last.click();
        await drawer.waitFor({ state: "hidden" });
      }
      await page.locator('[role="dialog"]').waitFor({ state: "detached" });
      await trigger.click();
      await page.keyboard.press("Escape");
      await drawer.waitFor({ state: "hidden" });
      await page.locator('[role="dialog"]').waitFor({ state: "detached" });
      assert.equal(await trigger.evaluate(el => el === document.activeElement), true, "drawer restores trigger focus");
    }
  }
  await writeFile(`${dir}/${role}.json`, JSON.stringify({ fixture: "compiled app, synthetic APIs, Chromium emulation", rows, failures }, null, 2));
  console.info(`Mobile audit ${role}: ${rows.length} route/viewport checks; ${failures.length} overflow findings`);
  if (process.env.MOBILE_AUDIT_STRICT === "1") assert.deepEqual(failures, []);
}
