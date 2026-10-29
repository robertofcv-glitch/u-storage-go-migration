import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import type { Page } from "playwright";
import { navigateSalesSection } from "./salesNavigation";

const sections = ["commercial-overview", "assisted-sales", "quotes", "quote-stages"] as const;

/** Measure against the viewport and rendered sidebar, never an offset parent. */
export async function checkSalesLayout(page: Page, origin: string, audience: string) {
  await mkdir("generated-artifacts", { recursive: true });
  const measurements: unknown[] = [];
  const measure = async (label: string) => {
    await page.locator(".sales-workspace h1").waitFor();
    if (new URL(page.url()).pathname.endsWith("/commercial-overview")) {
      await page.locator(".sales-summary-grid").waitFor();
      await page.getByTestId("commercial-outcome-results").waitFor();
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    const geometry = await page.evaluate(() => {
      const sidebar = document.querySelector("aside")!;
      const main = document.querySelector("main")!;
      const page = document.querySelector(".sales-workspace")!;
      const shell = main.firstElementChild!;
      const header = document.querySelector("header")!;
      const boxes = [];
      const reporting = [];
      for (const element of page.querySelectorAll(".sales-summary-grid, .sales-commercial-results, .sales-team-metrics")) {
        const { left, right } = element.getBoundingClientRect();
        reporting.push({ left, right });
      }
      for (const element of [sidebar, header, main, shell, page, page.querySelector("h1")!]) {
        const { left, right, top, bottom, width } = element.getBoundingClientRect();
        boxes.push({ left, right, top, bottom, width });
      }
      return {
        viewport: innerWidth, documentWidth: document.documentElement.scrollWidth,
        sidebar: getComputedStyle(sidebar).display === "none" ? null : boxes[0],
        header: boxes[1], main: boxes[2], shell: boxes[3], page: boxes[4],
        heading: boxes[5],
        gutter: parseFloat(getComputedStyle(main).paddingLeft),
        topPadding: parseFloat(getComputedStyle(main).paddingTop),
        shells: document.querySelectorAll("main").length,
        reporting,
        cappedRegions: document.querySelectorAll("main .workspace-page").length,
      };
    });
    measurements.push({ label, ...geometry });
    console.info("Sales geometry", label, JSON.stringify(geometry));
    await writeFile(`generated-artifacts/sales-layout-${audience}.json`, JSON.stringify(measurements, null, 2));
    const sidebarEdge = geometry.sidebar?.right || 0;
    const expectedGutter = geometry.viewport < 768 ? 12 : 24;
    const near = (actual: number, expected: number, message: string) =>
      assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${message}: ${actual} vs ${expected}`);
    near(geometry.gutter, expectedGutter, "ordinary gutter");
    near(geometry.main.left, sidebarEdge, "sidebar reserved exactly once");
    near(geometry.main.right, geometry.viewport, "main reaches viewport right");
    for (const region of [geometry.shell, geometry.page]) {
      near(region.left, sidebarEdge + expectedGutter, "content left edge");
      near(region.right, geometry.viewport - expectedGutter, "content right edge");
      near(region.top, geometry.header.bottom + geometry.topPadding, "content starts below header");
    }
    assert.ok(geometry.heading.top < geometry.header.bottom + 65, `${label}: heading has no introductory blank region`);
    assert.ok(geometry.documentWidth <= geometry.viewport + 1, `${label}: no document overflow`);
    assert.equal(geometry.shells, 1, `${label}: nested pages do not mount a second shell`);
    assert.equal(geometry.cappedRegions, 0, `${label}: Sales never inherits the generic capped page`);
    for (const region of geometry.reporting) {
      near(region.left, geometry.page.left, "reporting left edge");
      near(region.right, geometry.page.right, "reporting right edge");
    }
    return geometry;
  };

  for (const width of [1920, 1024, 1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const section of sections) {
      await page.goto(`${origin}/admin/dashboard/${section}`);
      await page.locator(".sales-workspace h1").waitFor();
      await page.evaluate(() => document.fonts.ready);
      // Capture before assertions as well, to make failed geometry diagnosable.
      if (audience === "admin" && width >= 1024)
        await page.screenshot({ path: `generated-artifacts/sales-layout-${section}-${width}-expanded.png` });
      await measure(`${width}/${section}/direct-expanded`);
      if (width === 1440 || width === 320) {
        await page.goto(`${origin}/admin/dashboard/${section}?cohort=mine&stage=confirmed`);
        await measure(`${width}/${section}/query-url`);
      }
      await page.reload();
      await measure(`${width}/${section}/refresh-expanded`);
      if (width >= 1024) {
        await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
        await page.waitForFunction(() => document.querySelector("aside")!.getBoundingClientRect().width === 64);
        await measure(`${width}/${section}/collapsed`);
        if (audience === "admin")
          await page.screenshot({ path: `generated-artifacts/sales-layout-${section}-${width}-collapsed.png` });
        const next = sections[(sections.indexOf(section) + 1) % sections.length];
        await navigateSalesSection(page, next);
        await measure(`${width}/${next}/navigation-collapsed`);
        await page.getByRole("button", { name: "Expand sidebar", exact: true }).click();
        await page.waitForFunction(() => document.querySelector("aside")!.getBoundingClientRect().width === 256);
        await measure(`${width}/${next}/navigation-expanded`);
      } else {
        await page.getByRole("button", { name: "Toggle navigation menu" }).click();
        await page.getByRole("dialog").waitFor();
        await measure(`${width}/${section}/overlay`);
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "detached" });
        if (audience === "admin")
          await page.screenshot({ path: `generated-artifacts/sales-layout-${section}-${width}-mobile.png` });
      }
    }
  }
}
