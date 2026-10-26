import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { fallbackAncillaryServices } from "@shared/ancillaryServices";

test("public quote setup failure retains bilingual contact inputs and retries the same session", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "public-quote-saving-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get("/__public-quote-saving", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/assistedStorageBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"],
  });
  try {
    for (const language of ["es", "en"]) {
      const page = await browser.newPage();
      page.setDefaultTimeout(15_000);
      const writes: Record<string, any>[] = [], unexpected: string[] = [], errors: string[] = [];
      let unavailable = true;
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname;
        if (url.origin !== origin) return route.abort();
        if (p === "/__fixture/storage") return route.fulfill({ json: {
          language, assisted: false, skipAccountStep: false, submitBeforeAccess: true,
          draft: {
            fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
            moveAvailabilityStart: "2035-11-20", moveAvailabilityEnd: "2035-11-20",
            preferredMoveDates: ["2035-11-20"], blockedMoveDates: [], homeSize: "medium",
          },
        } });
        if (!p.startsWith("/api/") && !p.startsWith("/__fixture/")) return route.continue();
        if (p === "/api/ustorage/service-policy") return route.fulfill({ json: {
          generalMovesEnabled: true, branchMovesEnabled: true, intoStorageEnabled: true, outOfStorageEnabled: true,
        } });
        if (p === "/api/coverage/check") return route.fulfill({ json: {
          ok: true, enabled: false, revision: 0,
        } });
        if (p === "/api/addons") return route.fulfill({ json: { addOns: fallbackAncillaryServices(), ready: false } });
        if (request.method() === "GET" && [
          "/api/scheduling/cities", "/api/inventory-categories", "/api/inventory-rooms",
          "/api/inventory-catalog", "/api/preset-inventories",
        ].includes(p)) return route.fulfill({ json: [] });
        if (p === "/api/clara/config" && request.method() === "GET")
          return route.fulfill({ json: { enabled: false } });
        if (p === "/api/quotes/partial") {
          writes.push(request.postDataJSON());
          return unavailable
            ? route.fulfill({ status: 503, json: { code: "QUOTE_SAVING_UNAVAILABLE", outcome: "not_saved",
              supportReference: "synthetic-support-reference", message: "Failed query SELECT private@example.test" } })
            : route.fulfill({ json: { quote: { id: "synthetic-public-quote" } } });
        }
        unexpected.push(`${request.method()} ${p}`);
        return route.abort();
      });
      await page.goto(`${origin}/__public-quote-saving`);
      await page.getByTestId("button-next").click();
      const name = page.getByTestId("input-contact-name");
      const email = page.getByTestId("input-contact-email");
      const phone = page.getByTestId("input-contact-phone");
      await name.fill("Synthetic public client");
      await email.fill("synthetic-public@example.test");
      await phone.fill("5550000011");
      await page.getByTestId("button-next").click();
      const alert = page.getByTestId("alert-quote-save-error");
      await alert.waitFor();
      assert.match(await alert.innerText(), language === "es"
        ? /No podemos guardar tu cotización temporalmente\. Tus datos siguen en este formulario/
        : /Quote saving is temporarily unavailable\. Your details are still in this form/);
      assert.doesNotMatch(await alert.innerText(), /SELECT|private@example/);
      assert.equal(await name.inputValue(), "Synthetic public client");
      assert.equal(await email.inputValue(), "synthetic-public@example.test");
      assert.equal(await phone.inputValue(), "5550000011");
      assert.equal(writes.length, 1);
      unavailable = false;
      await page.getByTestId("button-next").click();
      await name.waitFor({ state: "detached" });
      assert.equal(writes.length, 2);
      assert.equal(writes[0].quoteSessionId, writes[1].quoteSessionId);
      assert.match(writes[1].quoteSessionId, /^qs_/);
      for (const key of ["contactName", "contactEmail", "contactPhone", "fromAddress", "toAddress"])
        assert.equal(writes[1][key], writes[0][key], key);
      assert.deepEqual(unexpected, []);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
