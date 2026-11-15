import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import sharp from "sharp";

test("customer saved request shows destination and optional origin evidence without rental actions", { timeout: 90_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "client-storage-evidence-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    plugins: [{ name: "storage-customer-session", enforce: "pre", load(id) {
      if (id.endsWith("/hooks/useAuth.tsx")) return "export const useAuth=()=>({user:{id:'fixture-customer'},isAuthenticated:true,isLoading:false}); export const useCurrentIdentity=()=>({data:{user:{id:'fixture-customer'}},isLoading:false});";
      if (id.endsWith("/layout/DashboardLayout.tsx")) return "import React from 'react';export const DashboardLayout=({children})=><main>{children}</main>;";
    } }],
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get("/dashboard/quotes/:id", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/clientStorageEvidenceBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const imageBytes = await sharp({ create: { width: 1024, height: 512, channels: 3, background: "#eeeeee" } }).png().toBuffer();
  try {
    for (const language of ["es", "en"]) for (const direction of ["into_storage", "out_of_storage"]) {
      const page = await browser.newPage({ viewport: { width: language === "es" ? 320 : 430, height: 900 } });
      const errors: string[] = [], writes: string[] = [];
      let inventory: any[] = [];
      let frozen = false;
      let withImage = false;
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        if (req.method() !== "GET") { writes.push(url.pathname); return route.abort(); }
        if (url.pathname === "/api/client/dispatch/quotes/evidence/detail") return route.fulfill({ json: { quote: {}, activeOffer: null, assignment: null } });
        if (url.pathname === "/api/client/quotes/evidence/final-offer") return route.fulfill({ json: { offer: frozen ? {
          id: "frozen", version: 1, amount: "77777", currency: "MXN", deadline: "2035-11-20T18:00:00Z",
          snapshot: { communicationVersion: 5,
            quote: { quoteNumber: "RK-SYNTHETIC", contactName: "Frozen customer",
              fromAddress: `Origen congelado ${"direccionmuyextensa".repeat(8)}`, toAddress: "Destino congelado" },
            inventory: [], serviceTimezone: "America/Mexico_City",
            ...(withImage ? { routeImage: { state: "ready",
              dataUrl: `data:image/png;base64,${imageBytes.toString("base64")}`,
              attribution: "© OpenStreetMap contributors · Powered by Geoapify" } } : {}),
          }, payable: false,
        } : null } });
        if (url.pathname === "/api/client/quotes/evidence") return route.fulfill({ json: { quote: {
          id: "evidence", quoteNumber: "RK-SYNTHETIC", userId: "fixture-customer", canAct: frozen,
          fromAddress: "Synthetic origin", toAddress: "Synthetic storage", homeSize: "medium",
          commercialStage: "under_review", workflowStatus: "intake", isPartial: false,
          inventoryItems: inventory, estimatedCost: "98765", estimatedCostHigh: "99999",
          workflowMode: frozen ? "dispatch" : null,
          storageMoveType: direction, storageContractStatus: "existing",
          storageExistingAreaM2: "5.946", storageExistingHeightM: direction === "into_storage" ? "2.75" : null,
          storageBranchName: "Synthetic branch", finalReview: {},
        } } });
        return route.fulfill({ json: [] });
      });
      await page.goto(`${origin}/dashboard/quotes/evidence?lang=${language}`);
      const assessment = page.getByTestId(direction === "into_storage" ? "existing-storage-assessment" : "optional-moveout-size");
      await assessment.waitFor();
      await page.getByText(language === "es"
        ? "Agrega artículos al inventario para calcular la precotización."
        : "Add items to the inventory to calculate the preliminary quote.", { exact: true }).waitFor();
      assert.doesNotMatch(await page.locator("body").innerText(), /98,765|99,999/, "Empty inventory hides mutable prices");
      assert.match(await assessment.innerText(), /5\.95 m²/);
      if (direction === "into_storage") {
        assert.match(await assessment.innerText(), /2\.75 m/);
        assert.match(await assessment.innerText(), language === "es" ? /Tu bodega actual/ : /Your current unit/);
        assert.match(await assessment.innerText(), language === "es" ? /No disponible/ : /Unavailable/);
      } else assert.match(await assessment.innerText(), language === "es" ? /Altura estimada no registrada/ : /Estimated height not recorded/);
      assert.equal(await assessment.locator("input").count(), 0);
      assert.equal(await page.getByTestId("button-storage-reserve").count(), 0);
      if (direction === "into_storage") {
        inventory = [{ id: "chair", itemName: "Chair", quantity: 1 }];
        await page.reload();
        await page.getByText(/98,765/).waitFor();
        inventory = []; frozen = true;
        await page.reload();
        await page.getByText(language === "es" ? "Total de la oferta" : "Offer total", { exact: true }).waitFor();
        assert.match(await page.locator("body").innerText(), /77,777/, "Frozen contractual amounts survive missing current inventory");
        assert.doesNotMatch(await page.locator("body").innerText(), /98,765|99,999/);
        await page.getByText("Imagen de ruta no disponible. Consulta las direcciones de origen y destino.", { exact: true }).waitFor();
        await page.getByText("Destino congelado", { exact: true }).first().waitFor();
        assert.equal(await page.locator("html").evaluate(el => el.scrollWidth <= window.innerWidth), true,
          "frozen customer summary and long route address fit a narrow phone");
        withImage = true;
        await page.reload();
        const routeImage = page.locator('img[alt="Ruta de servicio"], img[alt="Service route"]');
        await routeImage.waitFor();
        await routeImage.evaluate((img: HTMLImageElement) => img.decode());
        assert.equal(await routeImage.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 1024), true);
        await page.getByText(/OpenStreetMap contributors/).waitFor();
        // Image blocking never removes the written frozen route.
        await routeImage.evaluate(img => img.remove());
        await page.getByText("Destino congelado", { exact: true }).first().waitFor();
      }
      assert.deepEqual(writes, []);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
