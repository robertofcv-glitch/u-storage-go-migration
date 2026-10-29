import type { Page } from "playwright";

// Use the same sidebar links on desktop and in the mobile drawer.
export async function navigateSalesSection(page: Page, section: "commercial-overview" | "assisted-sales" | "quotes" | "quote-stages") {
  const href = `/admin/dashboard/${section}`;
  await page.locator(`nav a[href="${href}"]`).first().waitFor({ state: "attached" });
  let link = page.locator(`nav a[href="${href}"]:visible`);
  if (!await link.count()) {
    await page.getByRole("button", { name: "Toggle navigation menu", exact: true }).click();
    link = page.getByRole("dialog").locator(`nav a[href="${href}"]`);
  }
  await link.focus();
  await page.keyboard.press("Enter");
  await page.waitForURL(url => url.pathname === href);
  await page.locator('[role="dialog"]').waitFor({ state: "detached" });
  await page.getByRole("heading", { level: 1 }).waitFor();
}
