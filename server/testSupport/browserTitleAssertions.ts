import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { Page } from "playwright";

const TITLE = "U-Storage Go";
export const titleQuoteFixture = {
  id: "title-fixture", quoteNumber: "TITLE-001", commercialState: "submitted_new", isPartial: false,
  contactName: "Synthetic title customer", fromAddress: "Synthetic pickup", toAddress: "Synthetic delivery",
  inventoryItems: [], services: [], addOns: [], createdAt: "2026-10-01T12:00:00Z",
};

export async function checkBrowserTitles(page: Page, origin: string, role: string) {
  page.setDefaultTimeout(15_000);
  const checkTitle = async () => assert.equal(await page.title(), TITLE);
  const sharingTitle = async () => page.locator('meta[property="og:title"]').getAttribute("content");
  const navigate = async (path: string) => {
    // Actual same-document history navigation, with Wouter's patched pushState.
    await page.evaluate(path => window.history.pushState(null, "", path), path);
    assert.equal(new URL(page.url()).pathname, path);
  };

  if (role === "public") {
    // Check the delivered production HTML, independent of JavaScript/React.
    const response = await page.request.get(origin + "/admin/dashboard/quotes/title-fixture");
    const html = await response.text();
    assert.equal((html.match(/<title>[^<]*<\/title>/g) || []).join(""), `<title>${TITLE}</title>`);
    const noScript = await page.context().browser()!.newContext({ javaScriptEnabled: false });
    try {
      const initial = await noScript.newPage();
      await initial.goto(origin + "/admin/dashboard/quotes/title-fixture");
      assert.equal(await initial.title(), TITLE);
    } finally { await noScript.close(); }

    await page.goto(origin + "/");
    await page.getByTestId("text-hero-brand").waitFor();
    await page.waitForFunction(() => document.querySelector('meta[property="og:title"]')?.getAttribute("content") === "Mudanzas y Bodegas en México | U-Storage Go");
    await checkTitle();
    assert.equal(await page.locator('meta[name="twitter:title"]').getAttribute("content"), await sharingTitle());
    assert.equal(await page.locator('link[rel="icon"]').first().getAttribute("href"), "/brand/v1/favicons/favicon.svg");

    await page.getByRole("button", { name: "Toggle Language" }).click();
    await page.waitForFunction(() => document.querySelector('meta[property="og:title"]')?.getAttribute("content") === "Moving and Storage in Mexico | U-Storage Go");
    await checkTitle();
    await navigate("/QR");
    await page.getByTestId("qr-landing").waitFor();
    await page.waitForFunction(() => document.querySelector('meta[property="og:title"]')?.getAttribute("content") === "Coming soon | U-Storage Go");
    await checkTitle();
    await page.getByRole("button", { name: "Switch language to Spanish" }).click();
    await page.getByRole("heading", { name: "Pronto también llevaremos tus cosas a nuestras bodegas" }).waitFor();
    await page.waitForFunction(() => document.querySelector('meta[property="og:title"]')?.getAttribute("content") === "Próximamente | U-Storage Go");
    await checkTitle();
    await page.reload();
    await page.getByTestId("qr-landing").waitFor();
    await checkTitle();

    // First-party standalone payment HTML has no client SEO component.
    // Inspect its literal document without contacting payments or creating charges.
    const router = await readFile("server/serviceOperationsRouter.ts", "utf8");
    const paymentHtml = router.match(/res\.type\("html"\)\.send\(`(<!doctype html>[\s\S]*?)`\);/)?.[1];
    assert.ok(paymentHtml);
    await page.setContent(paymentHtml);
    await checkTitle();
    await page.getByRole("heading", { name: "Cobro adicional / Additional payment request", exact: true }).waitFor();
    return;
  }

  const base = role === "client" ? "/dashboard" : role === "mover" ? "/mover/dashboard" : "/admin/dashboard/quotes";
  // Direct entry includes the actual admin detail component, not just its shell.
  const entry = role === "restricted" ? base + "/title-fixture" : base;
  await page.goto(origin + entry);
  await page.locator("aside nav").waitFor();
  if (role === "restricted") {
    await page.getByTestId("quote-read-only").waitFor();
    await page.getByRole("heading", { name: "TITLE-001", exact: true }).waitFor();
  }
  await checkTitle();
  await page.reload();
  await page.locator("aside nav").waitFor();
  if (role === "restricted") await page.getByTestId("quote-read-only").waitFor();
  await checkTitle();

  // Establish descriptive SEO, then enter a dashboard which does not mount SEO.
  await navigate("/about");
  await page.locator('meta[property="og:title"]').waitFor({ state: "attached" });
  await page.waitForFunction(() => document.querySelector('meta[property="og:title"]')?.getAttribute("content")?.includes(" | U-Storage Go"));
  await checkTitle();
  await page.getByRole("button", { name: "Toggle Language" }).click();
  await checkTitle();
  await navigate(entry);
  await page.locator("aside nav").waitFor();
  if (role === "restricted") await page.getByTestId("quote-read-only").waitFor();
  await checkTitle();
  await page.getByRole("button", { name: "Toggle Language" }).click();
  await checkTitle();
  const destination = role === "client" ? "/dashboard/quotes" : role === "mover" ? "/mover/dashboard/jobs" : base;
  await page.locator(`aside nav a[href="${destination}"]`).first().click();
  await page.waitForURL(url => url.pathname === destination);
  await checkTitle();
}
