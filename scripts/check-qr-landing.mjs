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
  es: "Tu mudanza empieza aquí.",
  en: "Your move starts here.",
};
const whatsappDraft = "¡Hola, equipo U-Storage Go! 👋 Escaneé su QR y aquí estoy: listo para moverme, pero no para cargar el sofá 😅 ¿Me ayudan con mi mudanza?";
const emailSubject = "Del QR a mi próxima mudanza 🚚 | U-Storage Go";
const emailParagraphs = [
  "¡Hola, equipo U-Storage Go!",
  "Escaneé su QR y vine a dar el primer paso… porque el sofá no se va a mover solo 😅",
  "Me gustaría que me ayudaran a organizar mi mudanza. ¿Por dónde empezamos?",
  "¡Gracias!",
];

async function checkContactDrafts(page, language) {
  const whatsapp = new URL(await page.getByTestId("qr-whatsapp").getAttribute("href"));
  assert.equal(whatsapp.origin, "https://wa.me");
  assert.equal(whatsapp.pathname, "/525544855947");
  assert.deepEqual([...whatsapp.searchParams], [["text", whatsappDraft]], `${language}: exact Spanish WhatsApp draft after one decode`);
  const email = new URL(await page.getByTestId("qr-email").getAttribute("href"));
  assert.equal(email.protocol, "mailto:");
  assert.equal(email.pathname, "hola@u-storage.com.mx");
  assert.deepEqual([...email.searchParams], [
    ["subject", emailSubject],
    ["body", emailParagraphs.join("\r\n\r\n")],
  ], `${language}: exact Spanish subject, emojis, accents and paragraph breaks after one decode`);
  const home = page.getByTestId("qr-home");
  assert.equal(await home.getAttribute("href"), "/");
  assert.equal(await home.getAttribute("target"), null);
  await page.getByRole("link", { name: language === "es" ? "U-Storage Go — Ir al inicio" : "U-Storage Go — Go to home", exact: true }).waitFor();
  const box = await home.boundingBox();
  assert.ok(box.width >= 48 && box.height >= 48, "home touch target");
}

const browser = await chromium.launch({
  executablePath: existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined,
  headless: true,
  args: ["--no-sandbox"],
});

async function checkSingleScreen(page, label) {
  const geometry = await page.evaluate(() => {
    const elements = [...document.querySelectorAll(
      ".qr-header, .qr-eyebrow, #qr-heading, .qr-support, .qr-quote, .qr-contact, .qr-truck, .qr-caption",
    )];
    return {
      width: innerWidth, height: innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      boxes: elements.map(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { name: el.className || el.id, x, y, width, height };
      }),
      actions: [...document.querySelectorAll(".qr-page a, .qr-language")].map(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const hit = document.elementFromPoint(x + width / 2, y + height / 2);
        return { name: el.dataset.testid || "language", width, height, exposed: el.contains(hit) };
      }),
    };
  });
  assert.ok(geometry.scrollHeight <= geometry.height + 1, `${label}: vertical scroll ${JSON.stringify(geometry)}`);
  assert.ok(geometry.scrollWidth <= geometry.width, `${label}: horizontal scroll`);
  for (const box of geometry.boxes) {
    assert.ok(box.width > 0 && box.height > 0 && box.x >= -1 && box.y >= -1 &&
      box.x + box.width <= geometry.width + 1 && box.y + box.height <= geometry.height + 1,
    `${label}: content clipped ${JSON.stringify(box)}`);
  }
  for (const action of geometry.actions) {
    assert.ok(action.width >= 48 && action.height >= 48 && action.exposed,
      `${label}: unusable contact or navigation ${JSON.stringify(action)}`);
  }
}

try {
  // These are usable browser viewports, not the phone's total physical screen:
  // reduced heights include room for expanded browser bars.
  const fitPage = await browser.newPage({ viewport: { width: 390, height: 650 }, reducedMotion: "reduce" });
  await fitPage.goto(`${baseURL}/QR`);
  await fitPage.getByTestId("qr-landing").waitFor();
  await fitPage.evaluate(() => document.fonts.ready);
  await fitPage.locator(".qr-truck").evaluate(image => image.decode());
  for (const [width, height] of [[320, 568], [375, 550], [390, 650], [430, 740], [568, 320], [844, 390]]) {
    await fitPage.setViewportSize({ width, height });
    for (const language of ["es", "en"]) {
      if (await fitPage.getByTestId("qr-landing").getAttribute("lang") !== language) {
        await fitPage.locator(".qr-language").click();
      }
      await fitPage.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await checkSingleScreen(fitPage, `${width}x${height} ${language}`);
      await checkContactDrafts(fitPage, language);
      await fitPage.screenshot({ path: `${screenshotDir}/qr-fit-${width}x${height}-${language}.png` });
    }
  }
  await fitPage.close();
  console.log("PASS one-screen QR: complete content, truck, caption and 48px actions in ES/EN across six usable mobile viewports");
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
    await checkContactDrafts(page, "es");
    await page.screenshot({ path: `${screenshotDir}/qr-${width}-es.png`, fullPage: true });
    await page.getByRole("button", { name: "Cambiar idioma a inglés" }).click();
    await page.getByRole("heading", { name: headings.en, exact: true }).waitFor();
    assert.equal(await page.getByTestId("qr-landing").getAttribute("lang"), "en");
    await checkContactDrafts(page, "en");
     assert.equal(await page.title(), "U-Storage Go");
    // The language choice remains shared through i18n on client-side route changes.
    await page.evaluate(() => {
      history.pushState(null, "", "/QR");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    assert.equal(await page.locator("h1").innerText(), headings.en);
     for (const action of [page.getByTestId("qr-quote"), page.getByTestId("qr-phone"), page.getByTestId("qr-whatsapp"), page.getByTestId("qr-email"), page.getByTestId("qr-landing").getByRole("button")]) {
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
     assert.equal(await page.getByTestId("qr-quote").getAttribute("href"), "/quote");
     assert.equal(await page.getByTestId("qr-quote").getAttribute("target"), null);
     assert.equal(await page.getByTestId("qr-whatsapp").getAttribute("target"), "_blank");
     assert.match(await page.getByTestId("qr-whatsapp").getAttribute("rel"), /noopener/);
     assert.match(await page.getByTestId("qr-whatsapp").getAttribute("rel"), /noreferrer/);
     assert.match(await page.getByTestId("qr-whatsapp").innerText(), /\+52 55 4485 5947/);
     assert.match(await page.getByTestId("qr-email").innerText(), /hola@u-storage\.com\.mx/);
     assert.equal(await page.getByTestId("qr-landing").locator("nav").count(), 1);
     assert.deepEqual(await page.getByTestId("qr-landing").locator("a").evaluateAll((links) => links.map((link) => link.dataset.testid)), ["qr-home", "qr-quote", "qr-phone", "qr-whatsapp", "qr-email"]);
     assert.doesNotMatch(await page.getByTestId("qr-landing").innerText(), /Próximamente|Coming soon/i);
     for (const name of ["description", "og:title", "og:description", "twitter:title", "twitter:description"]) {
       const content = await page.locator(`meta[name="${name}"], meta[property="${name}"]`).getAttribute("content");
       assert.ok(content);
       assert.doesNotMatch(content, /Próximamente|Coming soon/i);
     }
    assert.equal(artworkRequests.some((url) => new URL(url).hostname === "u-storage-go.com.mx"), false, "no runtime production artwork dependency");
     // Real keyboard traversal follows visual action order; don't activate native apps.
     await page.getByTestId("qr-landing").getByRole("button").focus();
     await page.keyboard.press("Shift+Tab");
     assert.equal(await page.getByTestId("qr-home").evaluate((el) => el === document.activeElement), true);
     assert.equal(await page.getByTestId("qr-home").evaluate((el) => getComputedStyle(el).outlineStyle), "solid");
     await page.keyboard.press("Tab");
     assert.equal(await page.getByTestId("qr-landing").getByRole("button").evaluate((el) => el === document.activeElement), true);
     for (const id of ["qr-quote", "qr-phone", "qr-whatsapp", "qr-email"]) {
       await page.keyboard.press("Tab");
       assert.equal(await page.getByTestId(id).evaluate((el) => el === document.activeElement), true);
       assert.notEqual(await page.getByTestId(id).evaluate((el) => getComputedStyle(el).outlineStyle), "none");
     }
     assert.equal(await page.locator(".qr-copy").evaluate(el => getComputedStyle(el).animationName), "none");
     // Text-only zoom: enlarge all text without widening the layout viewport.
     for (const lang of ["en", "es"]) {
       if (lang === "en") await page.getByTestId("qr-landing").getByRole("button").click();
       const originalStyles = await page.getByTestId("qr-landing").evaluate(el => {
         const nodes = [...el.querySelectorAll("h1, p, a, a span, strong, button, button span")];
         const sizes = nodes.map(node => parseFloat(getComputedStyle(node).fontSize));
         return nodes.map((node, i) => {
           const original = node.getAttribute("style");
           node.style.fontSize = `${sizes[i] * 2}px`;
           return original;
         });
       });
       assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `enlarged ${lang} text overflow at ${width}`);
       for (const id of ["qr-quote", "qr-phone", "qr-whatsapp", "qr-email"]) {
         const box = await page.getByTestId(id).boundingBox();
         assert.ok(box.x >= 0 && box.x + box.width <= width, `enlarged ${id} within viewport`);
       }
       await page.screenshot({ path: `${screenshotDir}/qr-${width}-${lang}-enlarged.png`, fullPage: true });
       await page.getByTestId("qr-landing").evaluate((el, styles) => {
         [...el.querySelectorAll("h1, p, a, a span, strong, button, button span")].forEach((node, i) => {
           if (styles[i] === null) node.removeAttribute("style");
           else node.setAttribute("style", styles[i]);
         });
       }, originalStyles);
       if (lang === "en") await page.getByTestId("qr-landing").getByRole("button").click();
     }
     // Activate only internal navigation, never contact apps or calls.
     for (const language of ["es", "en"]) {
       if (language === "en") await page.getByTestId("qr-landing").getByRole("button").click();
       if (language === "es") {
         await page.getByTestId("qr-home").click();
       } else {
         await page.getByTestId("qr-home").focus();
         await page.keyboard.press("Enter");
       }
       await page.waitForURL((url) => url.pathname === "/");
       await page.getByTestId("text-hero-brand").waitFor();
       assert.equal(await page.getByTestId("qr-landing").count(), 0, "Home really rendered");
       assert.equal(page.context().pages().length, 1, "home opens in the same tab");
       await page.goBack();
       await page.getByTestId("qr-landing").waitFor();
       assert.equal(await page.getByTestId("qr-landing").getAttribute("lang"), language, "home navigation preserves language");
     }
     assert.deepEqual(errors, [], `browser errors at ${width}`);
    if (providerErrors.length) console.warn(`NOTE ${providerErrors.length} external Clerk development network errors at ${width}; hosted auth is outside this frontend-only check.`);
     console.log(`PASS QR aliases/refresh, both Spanish drafts in both languages, local artwork/QR, metadata, contact destinations, same-tab Home click/keyboard navigation, touch targets, keyboard focus, reduced motion and enlarged text: ${width}px`);
    await page.close();
  }
} finally {
  await browser.close();
}
