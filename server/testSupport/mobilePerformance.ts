import { mkdir, writeFile } from "node:fs/promises";
import type { Page } from "playwright";

export async function measureMobilePerformance(page: Page, origin: string, role: string) {
  const client = await page.context().newCDPSession(page);
  await client.send("Network.enable");
  await client.send("Network.emulateNetworkConditions", {
    offline: false, latency: 40, downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8,
  });
  await client.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    (window as any).__mobileLongTasks = [];
    new PerformanceObserver(list => {
      (window as any).__mobileLongTasks.push(...list.getEntries().map(entry => entry.duration));
    }).observe({ type: "longtask", buffered: true });
  });
  const rows = [];
  for (const route of role === "client" ? ["/", "/quote", "/dashboard/quotes"] : ["/admin/dashboard/quotes"]) {
    for (let run = 0; run < 3; run++) {
      await client.send("Network.clearBrowserCache");
      await page.goto(origin + route);
      await page.waitForFunction(() => (document.getElementById("root")?.textContent?.length || 0) > 150);
      await page.waitForTimeout(2000);
      rows.push(await page.evaluate(({ route, run }) => {
        const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
        return { route, run,
          jsBytes: resources.filter(r => /\.js(?:\?|$)/.test(r.name)).reduce((sum, r) => sum + r.encodedBodySize, 0),
          imageBytes: resources.filter(r => /\.(webp|png|jpg|svg)(?:\?|$)/.test(r.name)).reduce((sum, r) => sum + r.encodedBodySize, 0),
          scriptCount: resources.filter(r => /\.js(?:\?|$)/.test(r.name)).length,
          apiRequests: resources.filter(r => new URL(r.name).pathname.startsWith("/api/")).length,
          longTaskMs: (window as any).__mobileLongTasks.reduce((sum: number, n: number) => sum + n, 0),
          domContentLoadedMs: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).domContentLoadedEventEnd,
          heroRequests: resources.filter(r => /home-hero/.test(r.name)).map(r => ({ url: new URL(r.name).pathname, bytes: r.encodedBodySize })),
        };
      }, { route, run }));
    }
  }
  const directory = `generated-artifacts/mobile/performance-${process.env.MOBILE_AUDIT_LABEL || "after"}`;
  await mkdir(directory, { recursive: true });
  await writeFile(`${directory}/${role}.json`, JSON.stringify({ conditions: "390×844, Chromium, cache cleared each run, 40ms RTT, 1.6Mbps down, 750kbps up, CPU 4x, 2s observation after root page text; synthetic APIs", rows }, null, 2));
  console.info("Mobile performance", JSON.stringify(rows));
}
