import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";

test("list and detail manual loss actions validate fields, remain keyboard-accessible, and replay the exact idempotent request", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "loss-closure-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/LossClosure.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const posted: Array<Record<string, unknown>> = [];
  let listStage = "under_review";
  let failedOnce = false;
  await context.route("**/api/admin/quotes/**/commercial", async route => {
    const quoteId = route.request().url().includes("list-504") ? "list-504" : "detail-504";
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { stage: quoteId === "list-504" ? listStage : "sent", version: 17, lossClosure: null } });
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    posted.push(body);
    if (!failedOnce) {
      failedOnce = true;
      listStage = "lost";
      return route.fulfill({ status: 503, json: { message: "Loss closure setup is incomplete. No changes were saved." } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const base = `http://127.0.0.1:${address.port}/`;
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    const trigger = page.getByTestId("close-lost-list-504");
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await dialog.getByText("MS-504-A").waitFor();
    await dialog.getByText("Marina Solís").waitFor();
    const confirm = dialog.getByRole("button", { name: "Confirm loss" });
    assert.equal(await confirm.isDisabled(), true, "category and explanation are both mandatory");
    await dialog.getByRole("combobox", { name: "Reason category (required)" }).click();
    await page.getByRole("option", { name: "Unable to contact customer" }).click();
    await dialog.getByLabel("Case-specific explanation (required)").fill("Called and emailed Marina twice this week; no response.");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await trigger.evaluate(element => element === document.activeElement), true, "Escape restores focus to the list-row action");
    assert.equal(posted.length, 0, "closing the dialog does not submit");

    await trigger.click();
    await dialog.getByRole("combobox", { name: "Reason category (required)" }).click();
    await page.getByRole("option", { name: "Unable to contact customer" }).click();
    await dialog.getByLabel("Case-specific explanation (required)").fill("Called and emailed Marina twice this week; no response.");
    await confirm.click();
    await dialog.getByText(/setup is incomplete/i).waitFor();
    assert.equal(posted.length, 1);
    const first = posted[0];
    assert.equal(first.command, "close_lost");
    assert.equal(first.reasonCode, "customer_unreachable");
    assert.equal(first.expectedVersion, 17);
    await dialog.getByRole("button", { name: "Retry same request" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(posted.length, 2);
    assert.deepEqual(posted[1], first, "ambiguous retry retains the exact payload, version, and idempotency key after current stage changes to Lost");

    await page.getByTestId("close-lost-detail-504").click();
    const detailDialog = page.getByRole("dialog");
    await detailDialog.getByText("MS-504-B").waitFor();
    assert.equal(await detailDialog.getByRole("combobox", { name: "Reason category (required)" }).count(), 1, "detail action uses the same required category workflow");
    await page.setViewportSize({ width: 320, height: 740 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "mobile list/detail actions and dialog fit the viewport");
    await detailDialog.getByRole("button", { name: "Back" }).click();
    assert.deepEqual(errors, []);
    listStage = "under_review";
    await page.goto(`${base}?lang=es`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("close-lost-list-504").click();
    await page.getByRole("dialog").getByText("Cerrar oportunidad como perdida").waitFor();
    await page.getByRole("combobox", { name: "Categoría del motivo (obligatoria)" }).click();
    await page.getByRole("option", { name: "Otro motivo" }).click();
    await page.getByLabel("Explicación específica (obligatoria)").fill("El cliente confirmó que la solicitud se registró por duplicado.");
    assert.equal(await page.getByRole("button", { name: "Confirmar pérdida" }).isEnabled(), true);
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
