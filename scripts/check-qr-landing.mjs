import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import sharp from "sharp";
import jsQR from "jsqr";

const baseURL = process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const screenshotDir = "generated-artifacts/qr-landing";
await mkdir(screenshotDir, { recursive: true });
const artwork = "client/public/brand/qr-truck-cartoon.webp";
const { data, info } = await sharp(artwork).flatten({ background: "#fff" })
  .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
assert.equal(jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data,
  "https://u-storage-go.com.mx/QR", "optimized artwork preserves the printed QR destination");

const headings = {
  es: "Pronto también llevaremos tus cosas a nuestras bodegas",
  en: "Soon, we’ll bring your belongings to our storage facilities, too",
};
const browser = await chromium.launch({
  executablePath: existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined,
  headless: true,
  args: ["--no-sandbox"],
});

try {
  for (const width of [1280, 390, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 1280 ? 900 : 844 },
      reducedMotion: "reduce",
    });
    const errors = [];
    const providerErrors = [];
    const artworkRequests = [];
    // Frontend-only preview has no telemetry endpoint. Intercept only this
    // unrelated write; never bypass authentication or mock page/route content.
    if (process.env.TEST_FRONTEND_ONLY === "1") {
      await page.route("**/api/track/pageview", (route) => route.fulfill({ status: 204 }));
    }
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      // The standalone frontend cannot guarantee the hosted identity SDK's
      // development network. Report it separately, never mock/bypass auth.
      if (process.env.TEST_FRONTEND_ONLY === "1" &&
          /clerk\.accounts\.dev\/npm\/@clerk\/clerk-js/.test(message.text())) {
        providerErrors.push(message.text());
      } else {
        errors.push(message.text());
      }
    });
    page.on("request", (request) => {
      if (request.resourceType() === "image") artworkRequests.push(request.url());
    });
    for (const path of ["/QR", "/QR/", "/qr", "/qr/", "/Qr", "/qR/"]) {
      const response = await page.goto(`${baseURL}${path}`);
      assert.equal(response.status(), 200);
      await page.getByTestId("qr-landing").waitFor();
      await page.reload();
      await page.getByTestId("qr-landing").waitFor();
      assert.equal(await page.locator("h1").innerText(), headings.es);
    }
    await page.evaluate(() => document.fonts.ready);
    const vehicle = page.locator('img[src="/brand/qr-truck-cartoon.webp"]');
    await vehicle.evaluate((image) => image.decode());
    assert.equal(await vehicle.evaluate((image) => image.naturalWidth), 1600);
    const vehicleBox = await vehicle.boundingBox();
    assert.ok(vehicleBox.width > width * .35, `prominent artwork at ${width}`);
    assert.ok(vehicleBox.x >= 0 && vehicleBox.x + vehicleBox.width <= width, `uncropped artwork at ${width}`);
    assert.equal(await vehicle.evaluate((image) => getComputedStyle(image).objectFit), "contain");
    assert.equal(await page.getByTestId("qr-landing").evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(78, 32, 105)");
    const logo = page.locator('img[src="/brand/v1/logos/official-reverse.svg"]');
    await logo.evaluate((image) => image.decode());
    assert.ok(await logo.evaluate((image) => image.naturalWidth > 0));
    await page.screenshot({ path: `${screenshotDir}/qr-${width}-es.png`, fullPage: true });
    await page.getByRole("button", { name: "Cambiar idioma a inglés" }).click();
    await page.getByRole("heading", { name: headings.en, exact: true }).waitFor();
    assert.equal(await page.getByTestId("qr-landing").getAttribute("lang"), "en");
    assert.match(await page.title(), /Coming soon/);
    // The language choice remains shared through i18n on client-side route changes.
    await page.evaluate(() => {
      history.pushState(null, "", "/QR");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    assert.equal(await page.locator("h1").innerText(), headings.en);
    for (const action of [page.getByTestId("qr-phone"), page.getByTestId("qr-landing").getByRole("button")]) {
      assert.ok((await action.innerText()).trim());
      const box = await action.boundingBox();
      assert.ok(box.height >= 48 && box.width >= 48, `touch target at ${width}`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow at ${width}`);
    assert.equal(await page.getByTestId("qr-phone").getAttribute("href"), "tel:8009660000");
    assert.match(await page.getByTestId("qr-phone").innerText(), /800 966 0000/);
    await page.screenshot({ path: `${screenshotDir}/qr-${width}-en.png`, fullPage: true });
    await page.getByRole("button", { name: /Switch language to Spanish|Cambiar idioma a español/ }).click();
    await page.getByRole("heading", { name: headings.es, exact: true }).waitFor();
    assert.match(await page.getByTestId("qr-phone").innerText(), /800 966 0000/);
    assert.equal(await page.getByTestId("qr-quote").count(), 0);
    assert.equal(await page.getByTestId("qr-whatsapp").count(), 0);
    assert.equal(await page.locator("nav").count(), 0);
    assert.deepEqual(await page.getByTestId("qr-landing").locator("a").evaluateAll((links) => links.map((link) => link.getAttribute("href"))), ["tel:8009660000"]);
    assert.equal(await page.locator('a[href*="/quote"], a[href*="wa.me"], a[href*="whatsapp"]').count(), 0);
    assert.equal(artworkRequests.some((url) => new URL(url).hostname === "u-storage-go.com.mx"), false, "no runtime production artwork dependency");
    await page.keyboard.press("Tab");
    await page.getByTestId("qr-phone").focus();
    assert.equal(await page.getByTestId("qr-phone").evaluate((el) => el === document.activeElement), true);
    assert.notEqual(await page.getByTestId("qr-phone").evaluate((el) => getComputedStyle(el).outlineStyle), "none");
    assert.deepEqual(errors, [], `browser errors at ${width}`);
    if (providerErrors.length) console.warn(`NOTE ${providerErrors.length} external Clerk development network errors at ${width}; hosted auth is outside this frontend-only check.`);
    console.log(`PASS QR aliases/refresh, languages, local artwork/QR, purple layout, touch targets, keyboard, no overflow, support phone and pre-launch restrictions: ${width}px`);
    await page.close();
  }
} finally {
  await browser.close();
}
