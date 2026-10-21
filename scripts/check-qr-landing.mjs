import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright";

const baseURL = process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const browser = await chromium.launch({
  executablePath: existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined,
  headless: true,
  args: ["--no-sandbox"],
});

try {
  for (const width of [1280, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const path of ["/QR", "/QR/", "/qr", "/qr/"]) {
      const response = await page.goto(`${baseURL}${path}`);
      assert.equal(response.status(), 200);
      await page.getByTestId("qr-landing").waitFor();
      await page.reload();
      await page.getByTestId("qr-landing").waitFor();
      assert.match(await page.locator("h1").innerText(), /^Próximamente\.?$/);
    }
    await page.getByRole("button", { name: "Cambiar idioma a inglés" }).click();
    await page.getByRole("heading", { name: /^Coming soon\.?$/ }).waitFor();
    assert.equal(await page.getByTestId("qr-landing").getAttribute("lang"), "en");
    for (const id of ["qr-phone"]) {
      const action = page.getByTestId(id);
      assert.ok((await action.innerText()).trim());
      const box = await action.boundingBox();
      assert.ok(box.height >= 48 && box.width >= 48, `${id} touch target at ${width}`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow at ${width}`);
    assert.equal(await page.getByTestId("qr-phone").getAttribute("href"), "tel:8009660000");
    assert.match(await page.getByTestId("qr-phone").innerText(), /800 966 0000/);
    await page.getByRole("button", { name: "Cambiar idioma a español" }).click();
    await page.getByRole("heading", { name: /^Próximamente\.?$/ }).waitFor();
    assert.match(await page.getByTestId("qr-phone").innerText(), /800 966 0000/);
    assert.equal(await page.getByTestId("qr-quote").count(), 0);
    assert.equal(await page.getByTestId("qr-whatsapp").count(), 0);
    await page.getByTestId("qr-phone").focus();
    assert.equal(await page.getByTestId("qr-phone").evaluate((el) => el === document.activeElement), true);
    assert.deepEqual(errors, [], `browser errors at ${width}`);
    console.log(`PASS QR aliases, refresh, languages, touch targets, keyboard, support phone and pre-launch restrictions: ${width}px`);
    await page.close();
  }
} finally {
  await browser.close();
}
