import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("superadmin correction dialog shows exact folios, irreversible confirmation, blockers and safe retries", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "scheduled-correction-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } }, resolve: { alias: [
      { find: "@/hooks/useAuth", replacement: path.resolve("client/src/components/quote/ScheduledClosureCorrection.browser.auth.ts") },
      { find: "@", replacement: path.resolve("client/src") }, { find: "@shared", replacement: path.resolve("shared") },
    ] }, server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom" });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/ScheduledClosureCorrection.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.on("pageerror", error => console.error("Correction browser:", error.message));
  let blocked = false, fail = true, posts = 0, setupCode = "dependency_schema_missing";
  await page.route("**/api/**", async route => {
    if (route.request().method() === "POST") {
      posts++;
      const input = route.request().postDataJSON();
      assert.equal(input.reason, "Programada por error");
      assert.equal(input.confirmation, "ELIMINAR USG-123456");
      assert.equal(input.permanentDeletion, true);
      assert.equal(input.token, "synthetic-preview-token");
      return route.fulfill({ status: fail ? 409 : 200, json: fail ? { message: "Los registros cambiaron." } : { corrected: true } });
    }
    if (setupCode) return route.fulfill({ status: 503, json: { setupRequired: true, code: setupCode,
      message: setupCode === "dependency_schema_missing" ? "Faltan estructuras para verificar evidencia financiera u operativa. Requiere preparar el esquema administrado." :
        "Las protecciones instaladas cambiaron. Requieren revisión técnica." } });
    return route.fulfill({ json: { quoteNumber: "COT-999", serviceNumber: "USG-123456", token: "synthetic-preview-token",
      confirmation: "ELIMINAR USG-123456", blockers: blocked ? ["Existe un pago verificado."] : [],
      affected: [{ name: "service_preparations", label: "Preparación", count: 1, disposition: "delete" },
        { name: "quote_offer_revisions", label: "Ofertas originales", count: 2, disposition: "retain" }] } });
  });
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const query of ["?role=ventas", "?impersonating=1"]) {
      await page.goto(base + query);
      await page.getByRole("heading", { name: "Cerrada – Programada" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Regresar a Enviada" }).count(), 0);
    }
    await page.goto(base);
    await page.getByRole("button", { name: "Regresar a Enviada" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText(/Preparación pendiente/).waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Eliminar servicio" }).isDisabled(), true);
    assert.equal(await dialog.getByLabel("Motivo de la corrección").count(), 0);
    setupCode = "fingerprint_changed";
    await dialog.getByRole("button", { name: "Reintentar revisión" }).click();
    await dialog.getByRole("alert").filter({ hasText: "revisión técnica" }).waitFor();
    assert.equal(posts, 0, "setup retry never installs or corrects");
    setupCode = "";
    await dialog.getByRole("button", { name: "Reintentar revisión" }).click();
    await dialog.getByText("Cotización: COT-999").waitFor();
    assert.match(await dialog.innerText(), /USG-123456/);
    assert.match(await dialog.innerText(), /Preparación: 1 · eliminar/);
    assert.match(await dialog.innerText(), /Ofertas originales: 2 · conservar/);
    const remove = dialog.getByRole("button", { name: "Eliminar servicio" });
    assert.equal(await remove.isDisabled(), true);
    const fill = async () => {
      await page.getByLabel("Motivo de la corrección").fill("Programada por error");
      await page.getByLabel("Escribe ELIMINAR USG-123456").fill("ELIMINAR USG-123456");
      await page.getByRole("checkbox").check();
    };
    await fill(); await remove.click();
    await dialog.getByRole("alert").filter({ hasText: "Los registros cambiaron" }).waitFor();
    assert.equal(await remove.isDisabled(), true);
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    blocked = true;
    await page.getByRole("button", { name: "Regresar a Enviada" }).click();
    await dialog.getByText("Existe un pago verificado.").waitFor();
    assert.equal(await remove.isDisabled(), true);
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    blocked = false; fail = false;
    await page.getByRole("button", { name: "Regresar a Enviada" }).click();
    await fill(); await remove.click();
    await page.getByRole("status").filter({ hasText: "La oportunidad regresó" }).waitFor();
    assert.equal(posts, 2);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
