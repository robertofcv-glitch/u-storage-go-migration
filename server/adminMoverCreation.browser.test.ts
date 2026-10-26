import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("Create Mover dialog: searchable owner, keyboard, responsive wrapping, safe retry and directory refresh", { timeout: 180_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mover-picker-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(dir, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  app.get("/__mover-fixture", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/adminMoverBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const owners = [
    { id: "owner-a", fullName: "Ana Existing Mover Owner", email: "ana@example.test" },
    { id: "owner-b", fullName: `Long ${"Identity".repeat(20)}`, email: `${"longemail".repeat(18)}@example.test` },
  ];
  let ownerFailure = false, ownerDelay = false, ownerReads = 0, created: any[] = [], companyReads = 0;
  let createFailure = "", createDelay = false, staleOwner = false, writes: any[] = [];
  await context.route("**/*", async route => {
    const p = new URL(route.request().url()).pathname;
    const send = (json: unknown, status = 200) => route.fulfill({ status, json });
    if (p === "/__fixture/provider-session") return send({ isLoaded: true, isSignedIn: true, sessionId: "synthetic-mover-session" });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/impersonate/current") return send({ user: { id: "admin", fullName: "Synthetic Admin",
      roles: [], activePlatformRole: "super_admin", platformRoles: ["super_admin"], effectivePermissions: ["*"] }, isImpersonated: false });
    if (p === "/api/admin/deletion-capabilities") return send({ canDelete: false });
    if (p === "/api/admin/organization/mover-owners") {
      ownerReads++;
      if (ownerDelay) await new Promise(resolve => setTimeout(resolve, 650));
      return ownerFailure ? send({ message: "private SQL payload" }, 503) : send({ users: staleOwner ? owners.slice(0, 1) : owners });
    }
    if (p === "/api/admin/organization/companies") { companyReads++; return send({ organizations: created }); }
    if (p === "/api/admin/organization/users") return send({ users: [{ id: "not-an-owner", fullName: "Historical Deleted Account", email: "deleted@example.test" }] });
    if (p === "/api/admin/organization/reconciliation") return send({ parity: "ok" });
    if (p === "/api/admin/companies" && route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (createDelay) await new Promise(resolve => setTimeout(resolve, 500));
      if (createFailure) return send({ code: createFailure, message: "INSERT raw SQL private account params",
        supportRef: "11111111-1111-4111-8111-111111111111" }, 500);
      created.push({ id: "new-mover", name: body.name, classification: "partner", owner: owners.find(u => u.id === body.ownerUserId), memberCount: 1 });
      return send(created.at(-1), 201);
    }
    return send({});
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const dialog = () => page.getByRole("dialog", { name: /Create Mover|Crear Mover/ });
  const wait = async (condition: () => Promise<boolean>) => {
    for (let i = 0; i < 100; i++) { if (await condition()) return; await new Promise(resolve => setTimeout(resolve, 50)); }
    assert.fail("Expected condition did not become true");
  };
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}/__mover-fixture?tab=movers`);
    await page.getByRole("button", { name: "Create Mover", exact: true }).click();
    assert.equal(await dialog().locator("input").count(), 1);
    assert.equal(await dialog().locator("select").count(), 0);
    await dialog().getByLabel("Company name", { exact: true }).fill("Reliable Mover");
    const trigger = () => dialog().getByRole("combobox", { name: "Owner", exact: true });
    await trigger().click();
    await page.getByRole("option", { name: /Ana Existing/ }).waitFor();
    await mkdir("generated-artifacts/mover-creation", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/mover-creation/desktop.png", animations: "disabled" });
    assert.equal(await page.getByRole("option", { name: /Historical Deleted/ }).count(), 0);
    await page.getByPlaceholder("Search by name or email...").fill("no-such-account");
    await page.getByText("No accounts found.", { exact: true }).waitFor();
    await page.getByPlaceholder("Search by name or email...").fill("ana@example.test");
    await page.getByRole("option", { name: /Ana Existing/ }).waitFor();
    await wait(async () => await page.getByRole("option").count() === 1);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await wait(async () => await trigger().getAttribute("aria-expanded") === "false");
    assert.ok((await trigger().innerText()).includes("ana@example.test"));
    await trigger().focus();
    await page.keyboard.press("Enter");
    await page.getByPlaceholder("Search by name or email...").waitFor();
    await page.keyboard.press("Escape");
    await page.getByPlaceholder("Search by name or email...").waitFor({ state: "hidden" });
    assert.equal(await dialog().count(), 1, "Escape closes menu before modal");
    await page.keyboard.press("Escape");
    await wait(async () => await dialog().count() === 0);
    await page.getByRole("button", { name: "Create Mover", exact: true }).click();
    assert.equal(await dialog().getByLabel("Company name", { exact: true }).inputValue(), "");
    assert.ok((await trigger().innerText()).includes("Select owner"));
    await dialog().getByRole("button", { name: "Cancel", exact: true }).click();

    // A fresh page isolates loading/error state from cached owner results.
    ownerFailure = true; ownerDelay = true;
    await page.reload();
    await page.getByRole("button", { name: "Create Mover", exact: true }).click();
    await trigger().click();
    await page.getByText("Loading accounts...", { exact: true }).waitFor();
    await page.getByText("Accounts could not be loaded.", { exact: true }).waitFor();
    assert.ok(!(await page.locator("body").innerText()).includes("private SQL"));
    ownerFailure = false; ownerDelay = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("option", { name: /Ana Existing/ }).waitFor();
    await page.setViewportSize({ width: 360, height: 800 });
    await page.getByPlaceholder("Search by name or email...").fill("Long");
    const longOption = page.getByRole("option", { name: /Long Identity/ });
    await longOption.waitFor();
    assert.equal(await longOption.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    await page.screenshot({ path: "generated-artifacts/mover-creation/narrow.png", animations: "disabled" });
    await longOption.click();
    assert.equal(await trigger().evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    assert.equal(await dialog().evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    await dialog().getByLabel("Company name", { exact: true }).fill("Reliable Mover");
    createFailure = "MOVER_CREATE_FAILED";
    await dialog().getByRole("button", { name: "Create Mover", exact: true }).click();
    await page.getByText("Could not create Mover", { exact: true }).waitFor();
    assert.equal(await dialog().getByLabel("Company name", { exact: true }).inputValue(), "Reliable Mover");
    assert.ok((await trigger().innerText()).includes(owners[1].email));
    assert.ok(!(await page.locator("body").innerText()).includes("INSERT raw SQL"));
    await page.getByLabel("Notifications (F8)").getByText(/11111111-1111-4111-8111-111111111111/).waitFor();
    createFailure = "OWNER_UNAVAILABLE"; staleOwner = true;
    await dialog().getByRole("button", { name: "Create Mover", exact: true }).click();
    await wait(async () => writes.length === 2 && (await trigger().innerText()).includes("Select owner"));
    assert.equal(await dialog().getByLabel("Company name", { exact: true }).inputValue(), "Reliable Mover");
    assert.equal(await dialog().getByRole("button", { name: "Create Mover", exact: true }).isDisabled(), true);
    await trigger().click();
    await page.getByRole("option", { name: /Ana Existing/ }).click();
    createFailure = ""; createDelay = true;
    const beforeReads = companyReads;
    await dialog().getByRole("button", { name: "Create Mover", exact: true }).click();
    await page.keyboard.press("Escape");
    assert.equal(await dialog().count(), 1, "Pending request cannot be dismissed and accidentally duplicated");
    await wait(async () => await dialog().count() === 0);
    await page.getByText("Reliable Mover", { exact: true }).waitFor();
    assert.ok(companyReads > beforeReads);
    assert.equal(created.length, 1);
    assert.equal(writes.length, 3);
    assert.deepEqual(writes[2], { name: "Reliable Mover", classification: "partner", ownerUserId: "owner-a" });
    await page.reload();
    await page.getByText("Reliable Mover", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Create Mover", exact: true }).click();
    assert.equal(await dialog().getByLabel("Company name", { exact: true }).inputValue(), "");
    assert.ok((await trigger().innerText()).includes("Select owner"));
    assert.ok(ownerReads >= 3);
    assert.deepEqual(errors, []);
    await dialog().getByRole("button", { name: "Cancel", exact: true }).click();
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}/__mover-fixture?tab=movers&lang=es`);
    await page.getByRole("button", { name: "Crear Mover", exact: true }).click();
    await dialog().getByLabel("Nombre de empresa", { exact: true }).waitFor();
    await dialog().getByRole("combobox", { name: "Propietario", exact: true }).waitFor();
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
