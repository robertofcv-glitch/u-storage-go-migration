import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("receipt handoff: bilingual success, refresh, explicit new tab, blocked popups, stale units, retries and restart", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "submitted-storage-browser-"));
  const app = express(), server = createServer(app);
  app.get("/__fixture/provider-session", (_req, res) => res.json({ isLoaded: true, isSignedIn: true, sessionId: "root" }));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    resolve: { alias: [
      { find: "@/components/quote/QuoteWizard", replacement: path.resolve("server/testSupport/submittedStorageWizardStub.tsx") },
      { find: "@/components/layout/DashboardLayout", replacement: path.resolve("server/testSupport/submittedStorageDashboardStub.tsx") },
      { find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") },
    ] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get(["/__submitted", "/admin/dashboard/quotes/assisted/saved-id", "/admin/dashboard/quotes/assisted", "/admin/dashboard/quotes"], async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/submittedStorageBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const surface of ["public", "assisted"]) for (const lang of ["es", "en"]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(10_000);
      let mode = "success", openCalls = 0, summaryCalls = 0;
      let area: unknown = 6.6000000000000005;
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.addInitScript(`(() => {
        if (!location.search.includes("restarted=true")) sessionStorage.setItem("quote_storage_receipt_RK-SAVED", "synthetic-receipt");
        window.opened = [];
        window.open = () => {
          if (window.blockPopup) return null;
          const tab = { opener: window, document: { body: { textContent: "" } }, closed: false,
            location: { replace: (url) => { window.opened.push(url); } },
            close() { this.closed = true; } };
          return tab;
        };
      })()`);
      await page.route("**/api/**", async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (!pathname.endsWith("storage-handoff") && pathname !== "/api/ustorage/reservation-handoff")
          return route.fulfill({ status: 404, json: {} });
        const body = route.request().postDataJSON();
        if (surface === "public") assert.equal(body.receipt, "synthetic-receipt");
        assert.equal(body.branchId, undefined); assert.equal(body.code, undefined);
        if (body.open) openCalls++; else summaryCalls++;
        if (mode === "load-error" || body.open && mode === "stale") return route.fulfill({ status: 409, json: { status: "no_availability" } });
        if (mode === "ineligible") return route.fulfill({ json: { eligible: false } });
        return route.fulfill({ json: { eligible: true, branchName: "Official selected branch", code: "chosen",
          unit: { usableSizeM2: area }, ...(body.open ? { reservationUrl: mode === "unsafe" ? "https://evil.test/?code=chosen" : "https://u-storage.com.mx/sucursal/selected?code=chosen" } : {}) } });
      });
      await page.goto(`${base}/__submitted?surface=${surface}&lang=${lang}`);
      const button = page.getByTestId("button-storage-reserve");
      await button.waitFor();
      const receiptSummary = page.getByTestId("submitted-storage");
      assert.ok((await receiptSummary.innerText()).includes("6.6 m²"));
      const receiptText = await receiptSummary.innerText();
      assert.ok(receiptText.includes(lang === "es" ? "Enviamos tu solicitud de cotización de mudanza." : "Your moving quote request has been sent."));
      assert.ok(receiptText.includes(lang === "es" ? "Nuestro equipo se pondrá en contacto contigo." : "Our team will contact you."));
      assert.ok(receiptText.includes(lang === "es" ? "no olvides reservar tu bodega en U-Storage." : "don’t forget to reserve your storage unit with U-Storage."));
      assert.ok(receiptText.includes("Official selected branch") && receiptText.includes("chosen"));
      if (surface === "public") assert.equal(await page.getByTestId("submitted-storage").evaluate(storage =>
        !!(storage.compareDocumentPosition(document.querySelector('[data-testid="quote-reference-access"]')!) & Node.DOCUMENT_POSITION_FOLLOWING)), true,
      "The selected storage reservation must appear before quote reference/access information");
      for (const [raw, display] of [[6.678, "6.68"], ["6.678", "6.68"], [9.999, "10"], [0, "0"], [6, "6"], [null, null], ["bad", null]] as const) {
        area = raw;
        await page.reload(); await button.waitFor();
        const text = await receiptSummary.innerText();
        assert.equal(text.includes("m²"), display !== null);
        if (display !== null) assert.ok(text.includes(`${display} m²`));
        assert.doesNotMatch(text, /NaN|Infinity|6\.6000000000000005/);
      }
      area = 6.6000000000000005;
      assert.equal(await button.innerText(), lang === "es" ? "Reservar bodega en U-Storage" : "Reserve storage at U-Storage");
      assert.equal(openCalls, 0);
      assert.equal(await page.evaluate(() => (window as any).opened.length), 0);
      await page.reload(); await button.waitFor();
      assert.ok(summaryCalls >= 2); assert.equal(openCalls, 0);
      await page.evaluate(() => { (window as any).blockPopup = true; });
      await button.click(); await page.getByRole("alert").waitFor();
      assert.equal(openCalls, 0);
      await page.evaluate(() => { (window as any).blockPopup = false; });
      mode = "stale"; await button.click();
      await page.getByRole("alert").filter({ hasText: lang === "es" ? "sigue guardada" : "still saved" }).waitFor().catch(async error => {
        throw new Error(`${surface}/${lang} openCalls=${openCalls} errors=${errors.join(";")} body=${await page.locator("body").innerText()}: ${error.message}`);
      });
      assert.equal(await page.evaluate(() => (window as any).opened.length), 0);
      mode = "unsafe"; await button.click();
      await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-testid="button-storage-reserve"]')?.disabled);
      assert.equal(await page.evaluate(() => (window as any).opened.length), 0);
      mode = "success"; await button.click();
      await page.waitForFunction(() => (window as any).opened.length === 1);
      assert.deepEqual(await page.evaluate(() => (window as any).opened), ["https://u-storage.com.mx/sucursal/selected?code=chosen"]);
      mode = "load-error"; await page.reload();
      await page.getByRole("alert").waitFor();
      mode = "success"; await page.getByRole("button", { name: lang === "es" ? "Intentar de nuevo" : "Retry", exact: true }).click();
      await button.waitFor();
      mode = "ineligible"; await page.reload();
      await page.waitForFunction(() => !document.querySelector('[data-testid="submitted-storage"]'));
      assert.equal(await button.count(), 0);
      if (surface === "public") {
        await page.getByTestId("button-another-quote").click();
        assert.equal(await page.evaluate(() => sessionStorage.getItem("quote_storage_receipt_RK-SAVED")), null);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    const flowErrors: string[] = [];
    page.on("pageerror", error => flowErrors.push(error.message));
    let saved = false, finalizations = 0, patches = 0, summaries = 0, immediateSuccess = false;
    let releaseFinalize: (() => void) | undefined;
    const held = new Promise<void>(resolve => { releaseFinalize = resolve; });
    await page.route("**/api/**", async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.endsWith("/completion")) return route.fulfill({ json: { submitted: saved, id: "saved-id", reference: "RK-SAVED" } });
      if (pathname.endsWith("/resume")) return route.fulfill({ json: { quote: { id: "saved-id", contactName: "Synthetic customer" } } });
      if (pathname.endsWith("/storage-handoff")) { summaries++; return route.fulfill({ json: { eligible: true, branchName: "Selected branch", code: "chosen" } }); }
      if (route.request().method() === "PATCH") { patches++; return route.fulfill({ json: { quote: { id: "saved-id" } } }); }
      if (pathname.endsWith("/finalize")) {
        finalizations++;
        if (immediateSuccess) {
          saved = true;
          return route.fulfill({ json: { quote: { id: "saved-id", quoteNumber: "RK-ASSISTED" } } });
        }
        if (finalizations === 1) {
          await held;
          return route.fulfill({ status: 503, json: {} });
        }
        saved = true;
        return route.abort("failed"); // Server saved, browser lost the response.
      }
      return route.fulfill({ json: {} });
    });
    await page.goto(`${base}/admin/dashboard/quotes/assisted/saved-id?surface=assisted-flow&lang=es&cacheFailure=1`);
    const submit = page.getByTestId("fixture-submit");
    await submit.waitFor().catch(error => { throw new Error(`${error.message}\nBrowser errors: ${flowErrors.join("; ")}\n${page.url()}`); });
    await submit.click();
    await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-testid="fixture-submit"]')?.disabled);
    assert.equal(summaries, 0);
    assert.equal(await page.getByTestId("button-storage-reserve").count(), 0);
    assert.equal(finalizations, 1);
    releaseFinalize!();
    await submit.waitFor({ state: "visible" });
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-testid="fixture-submit"]')?.disabled);
    assert.equal(await page.getByTestId("button-storage-reserve").count(), 0);
    await submit.click();
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-testid="fixture-submit"]')?.disabled);
    assert.equal(finalizations, 2);
    assert.equal(await page.getByTestId("button-storage-reserve").count(), 0);
    // A new page entry must not recover another entry's pending submission.
    await page.evaluate(() => {
      history.pushState({}, "", "/admin/dashboard/quotes/assisted?surface=assisted-flow&lang=es");
    });
    await page.reload();
    await page.locator("input").first().waitFor();
    assert.equal(await page.getByTestId("fixture-submit").count(), 0);
    assert.equal(await page.getByTestId("button-storage-reserve").count(), 0);
    await page.goBack();
    await page.getByTestId("button-storage-reserve").waitFor();
    assert.equal(finalizations, 2, "Refresh on the original entry recovers its saved request");
    // Return to the original uncertain-response state to exercise explicit retry.
    await page.evaluate(() => {
      history.replaceState({ assistedPendingCompletion: { id: "saved-id", path: location.pathname } }, "");
    });
    saved = false;
    await page.reload();
    await page.getByTestId("fixture-submit").waitFor();
    saved = true;
    const retry = page.getByTestId("fixture-submit");
    await retry.click();
    await page.getByTestId("button-storage-reserve").waitFor();
    assert.equal(finalizations, 2, "Retry checks saved completion before repeating finalization");
    assert.equal(patches, 2, "An already submitted quote is never patched again");
    assert.ok(page.url().includes("/assisted/saved-id"), "Completion remains on the assisted flow");
    await page.reload();
    await page.getByTestId("button-storage-reserve").waitFor();
    assert.equal(finalizations, 2);
    await page.getByRole("button", { name: "Volver", exact: true }).click();
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard/assisted-sales");
    assert.equal(await page.evaluate(() => history.state?.assistedStorageReceipt ?? null), null);
    saved = false; immediateSuccess = true;
    await page.goto(`${base}/admin/dashboard/quotes/assisted/saved-id?surface=assisted-flow&lang=es&cacheFailure=1`);
    const filteredOrigin = "/admin/dashboard/quotes?stage=draft&view=board&search=SYN-SAVED";
    await page.evaluate(returnTo => history.replaceState({ ...history.state, assistedCaptureReturn: returnTo }, ""), filteredOrigin);
    await page.getByTestId("fixture-submit").click();
    await page.getByTestId("button-storage-reserve").waitFor();
    await page.getByText("La cotización está guardada. Actualiza Cotizaciones para ver la lista vigente.").waitFor();
    assert.equal(finalizations, 3, "A cache refresh error does not repeat finalization");
    assert.equal(await page.getByTestId("fixture-submit").count(), 0);
    await page.reload();
    await page.getByTestId("button-storage-reserve").waitFor();
    await page.getByRole("button", { name: "Volver", exact: true }).click();
    assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, filteredOrigin, "submission receipt and refresh retain the actual filtered origin");
    await page.close();
    for (const surface of ["client-new", "client-dashboard"]) {
      const clientPage = await browser.newPage();
      clientPage.setDefaultTimeout(10_000);
      let fail = true, submissions = 0;
      const errors: string[] = [];
      clientPage.on("pageerror", error => errors.push(error.message));
      await clientPage.route("**/*", async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === "/__fixture/provider-session") return route.fulfill({ json: {
          isLoaded: true, isSignedIn: true, sessionId: "synthetic-client",
        } });
        if (!pathname.startsWith("/api/")) return route.continue();
        if (pathname === "/api/impersonate/current") return route.fulfill({ json: {
          user: { id: "synthetic-client", email: "client@example.test", fullName: "Synthetic Client", roles: [{ role: "client" }] },
          isImpersonated: false,
        } });
        if (pathname.endsWith("/link-user")) {
          submissions++;
          return route.fulfill({ status: fail ? 503 : 200, json: fail ? { message: "Synthetic submission failure" }
            : { reference: "RK-CLIENT", storageReceipt: "client-receipt" } });
        }
        if (pathname === "/api/ustorage/reservation-handoff") {
          assert.equal(route.request().postDataJSON().receipt, "client-receipt");
          return route.fulfill({ json: { eligible: true, branchName: "Client selected branch", code: "chosen" } });
        }
        return route.fulfill({ json: {} });
      });
      const url = `${base}/__submitted?surface=${surface}&lang=en`;
      await clientPage.goto(url);
      if (surface === "client-dashboard") await clientPage.getByTestId("button-get-quote").click();
      const submit = clientPage.getByTestId("fixture-submit");
      await submit.click();
      await clientPage.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-testid="fixture-submit"]')?.disabled);
      assert.equal(await clientPage.getByTestId("button-storage-reserve").count(), 0);
      fail = false; await submit.click();
      await clientPage.getByTestId("button-storage-reserve").waitFor();
      assert.equal(submissions, 2);
      assert.equal(new URL(clientPage.url()).pathname, "/__submitted", "Signed-in success stays on its receipt");
      await clientPage.reload();
      await clientPage.getByTestId("button-storage-reserve").waitFor();
      assert.equal(submissions, 2);
      assert.deepEqual(errors, []);
      await clientPage.close();
    }
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});
