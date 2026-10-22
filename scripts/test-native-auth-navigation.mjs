// Anonymous UI verification only: no credentials, email or account creation.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

const origin = `https://${process.env.REPLIT_DEV_DOMAIN}`;
assert.ok(process.env.REPLIT_DEV_DOMAIN, "Run against the development preview");
const executablePath = execFileSync("sh", ["-c", "command -v chromium"], { encoding: "utf8" }).trim();
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });

try {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    for (const path of ["/sign-in", "/sign-up"]) {
      await page.goto(`${origin}${path}`);
      await page.locator(".cl-formFieldInput").first().waitFor();
      const back = page.locator(".usg-auth-back");
      await back.waitFor();
      assert.equal(await back.getAttribute("href"), "/", "direct auth visit returns home");
      assert.equal(new URL(page.url()).pathname, path, "form stays embedded on platform");
      assert.equal(await page.getByRole("img", { name: "U-Storage Go", exact: true }).count(), 1);
      assert.equal(await page.getByTestId("nav-mobile-bottom").count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await back.locator("svg").count(), 1, "back arrow is visible");
    }

    // Wouter observes pushState: the referrer stays unchanged during SPA travel.
    await page.goto(`${origin}/about`);
    await page.waitForFunction(() => sessionStorage.getItem("auth_back_to") === "/about");
    await page.evaluate(() => history.pushState(null, "", "/sign-in"));
    await page.locator(".cl-formFieldInput").first().waitFor();
    assert.equal(await page.locator(".usg-auth-back").getAttribute("href"), "/about");

    const signup = page.locator(".cl-footerActionLink").first();
    assert.equal(new URL(await signup.getAttribute("href"), origin).origin, origin);
    await signup.click();
    await page.waitForURL("**/sign-up");
    await page.locator(".cl-formFieldInput").first().waitFor();
    assert.equal(await page.locator(".usg-auth-back").getAttribute("href"), "/about");
    const signin = page.locator(".cl-footerActionLink").first();
    assert.equal(new URL(await signin.getAttribute("href"), origin).origin, origin);
    await signin.click();
    await page.waitForURL("**/sign-in");
    await page.locator(".usg-auth-back").click();
    await page.waitForURL("**/about");

    // Bad saved navigation must never escape the platform or enter an auth loop.
    for (const destination of ["https://untrusted.invalid", "/admin/dashboard", "/sign-up/verify"]) {
      await page.goto(`${origin}/sign-in`);
      await page.evaluate(value => sessionStorage.setItem("auth_back_to", value), destination);
      await page.reload();
      await page.locator(".cl-formFieldInput").first().waitFor();
      assert.equal(await page.locator(".usg-auth-back").getAttribute("href"), "/");
    }
    assert.deepEqual(errors, [], "real anonymous auth routes have no page errors");
    console.log(`PASS: embedded form switching, back arrow, SPA return and unsafe-target rejection (${viewport.width}px)`);
    await context.close();
  }
} finally {
  await browser.close();
}
