import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("admin editing uses real inventory evidence and normalized measurements; move-out never offers rental intent", { timeout: 90_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "admin-storage-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get("/__fixture/provider-session", (_req, res) => res.json({ isLoaded: true, isSignedIn: true, sessionId: "root" }));
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/adminStorageAssessmentBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const direction of ["into_storage", "out_of_storage"]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(12_000);
      const errors: string[] = []; page.on("pageerror", error => errors.push(error.stack || error.message));
      let saved: any;
      let quote: any = { id: "storage-review", commercialStage: "under_review", workflowMode: "dispatch", isPartial: false,
        quoteReviewVersion: 1, fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
        storageMoveType: direction, storageBranchId: "selected-branch", storageContractStatus: "existing",
        storageRentalIntent: "no_reservation", storageExistingAreaM2: "10", storageExistingHeightM: "3",
        requiredVehicleVolumeM3: 1000, inventoryLoad: { volumeM3: 10, volumeComplete: true, weightKg: 20,
          weightComplete: true, missingMeasurements: [], warnings: [], items: [] },
        inventoryItems: [{ id: "chair", itemName: "Synthetic chair", quantity: 1, room: "living" }] };
      await page.route("**/api/**", async route => {
        const p = new URL(route.request().url()).pathname;
        if (p === "/api/admin/quotes/storage-review") return route.fulfill({ json: { quote } });
        if (p.endsWith("/review-workspace")) {
          if (route.request().method() === "PATCH") {
            saved = route.request().postDataJSON();
            quote = { ...quote, ...saved.intake, quoteReviewVersion: 2, updatedAt: "2035-01-02T00:00:00Z" };
            return route.fulfill({ json: { quote } });
          }
          return route.fulfill({ json: { editable: true } });
        }
        if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "under_review", version: 1,
          transitions: [], audit: [], ambiguous: false, creatorId: null, ownerId: null, ownerAtSendId: null, ownerAtConfirmationId: null } });
        if (p === "/api/ustorage/reported-sizes") return route.fulfill({ json: { branchId: "selected-branch", status: "reported", coverage: "partial", options: [{ usableSizeM2: 10, heightM: 3 }] } });
        if (p === "/api/services") return route.fulfill({ json: [] });
        if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: [] } });
        return route.fulfill({ json: { services: [], attachments: [], addOns: [], retainedSelections: [], inventory: [], items: [], partners: [], history: [], teamMembers: [] } });
      });
      await page.goto(`http://127.0.0.1:${address.port}/`);
      await page.locator('[data-record-section="editors"] > summary').click();
      await page.getByRole("button", { name: "Open intake details", exact: true }).click()
        .catch(error => { throw new Error(`${error.message}\nBrowser errors: ${errors.join("; ")}\n${page.url()}`); });
      const dialog = page.getByRole("dialog");
      const out = direction === "out_of_storage";
      const result = page.getByTestId(out ? "moveout-size-comparison" : "existing-storage-result");
      await result.waitFor();
      assert.equal(await result.getAttribute("data-tone"), "green", "Uses inventory 10, not truck requirement 1000");
      if (out) {
        assert.equal(await dialog.getByText("Rental intent", { exact: true }).count(), 0);
        assert.equal(await dialog.getByText("Storage situation", { exact: true }).count(), 0);
      }
      await (out ? page.getByTestId("moveout-size-area") : page.locator("#existing-storage-area")).fill("12,5");
      await (out ? page.getByTestId("moveout-size-height") : page.locator("#existing-storage-height")).fill("2,4");
      await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(saved.intake.storageExistingAreaM2, "12.5", "Matches the admin server's string measurement contract");
      assert.equal(saved.intake.storageExistingHeightM, "2.4");
      assert.equal(saved.intake.storageRentalIntent, "no_reservation");
      await page.getByRole("button", { name: "Open intake details", exact: true }).click();
      assert.equal(await (out ? page.getByTestId("moveout-size-area") : page.locator("#existing-storage-area")).inputValue(), "12.5");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
