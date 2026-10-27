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
  const { createServer: createVite, loadConfigFromFile, mergeConfig } = await import("vite");
  const loaded = await loadConfigFromFile({ command: "serve", mode: "development" });
  assert.ok(loaded);
  // This fixture asserts runtime errors itself. The interactive dev overlay
  // treats browser-only ResizeObserver notifications (no Error object) as an
  // unknown exception and blocks later clicks. Do not change the app's plugins.
  const fixtureConfig = { ...loaded.config,
    plugins: loaded.config.plugins?.flat().filter(plugin => (plugin as any)?.name !== "runtime-error-plugin") };
  const vite = await createVite(mergeConfig(fixtureConfig, { configFile: false, cacheDir: path.join(dir, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom" }));
  app.get("/__mover-fixture", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/adminMoverBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  await context.addInitScript(() => {
    window.addEventListener("error", event => {
      console.warn("Synthetic window error:", event.message);
    });
  });
  const owners = [
    { id: "owner-a", fullName: "Ana Existing Mover Owner", email: "ana@example.test" },
    { id: "owner-b", fullName: `Long ${"Identity".repeat(20)}`, email: `${"longemail".repeat(18)}@example.test` },
  ];
  let ownerFailure = false, ownerDelay = false, ownerReads = 0, created: any[] = [], companyReads = 0;
  let ownerRefreshGate: Promise<void> | undefined;
  let releaseOwnerRefresh: (() => void) | undefined;
  let createFailure = "", createDelay = false, staleOwner = false, writes: any[] = [];
  let deletionEnabled = false;
  await context.route("**/*", async route => {
    const p = new URL(route.request().url()).pathname;
    const send = (json: unknown, status = 200) => route.fulfill({ status, json });
    if (p === "/__fixture/provider-session") return send({ isLoaded: true, isSignedIn: true, sessionId: "synthetic-mover-session" });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/impersonate/current") return send({ user: { id: "admin", fullName: "Synthetic Admin",
      roles: [], activePlatformRole: "super_admin", platformRoles: ["super_admin"], effectivePermissions: ["*"] }, isImpersonated: false });
    if (p === "/api/admin/deletion-capabilities") return send({ canDelete: deletionEnabled, reason: deletionEnabled ? "authorized" : "denied" });
    if (p === "/api/admin/deletions/users/owner-b") {
      if (route.request().method() === "DELETE") {
        staleOwner = true;
        return send({ deleted: true, kind: "users", id: "owner-b" });
      }
      return send({ kind: "users", id: "owner-b", account: owners[1], blockers: [],
        linkedQuotes: [], linkedCompanies: [], affected: [], canDelete: true,
        confirmationText: "DELETE owner-b", previewToken: "synthetic-token", retainedAudit: true });
    }
    if (p === "/api/admin/organization/mover-owners") {
      ownerReads++;
      if (ownerRefreshGate) await ownerRefreshGate;
      else if (ownerDelay) await new Promise(resolve => setTimeout(resolve, 650));
      return ownerFailure ? send({ message: "private SQL payload" }, 503) : send({ users: staleOwner ? owners.slice(0, 1) : owners });
    }
    if (p === "/api/admin/organization/companies") { companyReads++; return send({ organizations: created }); }
    if (p === "/api/admin/organization/users") return send({ users: deletionEnabled
      ? (staleOwner ? [] : [owners[1]])
      : [{ id: "not-an-owner", fullName: "Historical Deleted Account", email: "deleted@example.test" }] });
    if (p === "/api/admin/organization/reconciliation") return send({ parity: "ok" });
    if (p === "/api/admin/companies" && route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (createDelay) await new Promise(resolve => setTimeout(resolve, 500));
      if (createFailure) return send({ code: createFailure, message: "INSERT raw SQL private account params",
        supportRef: "11111111-1111-4111-8111-111111111111" }, 500);
      created.push({ id: `new-company-${created.length}`, name: body.name, classification: body.classification, owner: owners.find(u => u.id === body.ownerUserId), memberCount: 1 });
      return send(created.at(-1), 201);
    }
    return send({});
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    const prefix = "Synthetic window error:";
    if (!message.text().startsWith(prefix)) return;
    const text = message.text().slice(prefix.length).trim();
    // Chromium defers these resize observations to the next frame. They are not
    // JavaScript exceptions; every other window error remains a test failure.
    if (text !== "ResizeObserver loop completed with undelivered notifications.") errors.push(text);
  });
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
    // Exercise the actual routed shared dialog for BOTH company types, not a
    // second mock component. Warm cache -> delayed refresh may not offer old rows.
    for (const kind of ["client", "partner"]) {
      staleOwner = false; ownerDelay = false; createDelay = false;
      const label = kind === "client" ? "Create client" : "Create Mover";
      const modal = () => page.getByRole("dialog", { name: kind === "client" ? "Create client company" : "Create Mover", exact: true });
      const picker = () => modal().getByRole("combobox", { name: "Owner", exact: true });
      await page.getByRole("button", { name: label, exact: true }).click();
      await picker().click();
      await page.getByRole("option", { name: /Long Identity/ }).click();
      await modal().getByRole("button", { name: "Cancel", exact: true }).click();
      ownerDelay = true; staleOwner = true;
      // Hold the refresh until the stale-cache assertion has run. A fixed
      // delay can elapse between browser commands on a loaded validation host.
      ownerRefreshGate = new Promise<void>(resolve => { releaseOwnerRefresh = resolve; });
      await page.getByRole("button", { name: label, exact: true }).click();
      await picker().click();
      await page.getByText("Loading accounts...", { exact: true }).waitFor();
      assert.equal(await page.getByRole("option").count(), 0, "No stale cached options during reopen");
      releaseOwnerRefresh!();
      ownerRefreshGate = undefined;
      await page.getByRole("option", { name: /Ana Existing/ }).waitFor();
      assert.equal(await page.getByRole("option", { name: /Long Identity/ }).count(), 0);
      await page.keyboard.press("Escape");
      await modal().getByRole("button", { name: "Cancel", exact: true }).click();

      // Another tab deletes the already selected account. Server rejects it,
      // the UI clears selection immediately, preserves name, and refreshes.
      ownerDelay = false; staleOwner = false;
      await page.getByRole("button", { name: label, exact: true }).click();
      await modal().getByLabel("Company name", { exact: true }).fill(`Race ${kind}`);
      await picker().click();
      await page.getByRole("option", { name: /Long Identity/ }).click();
      const otherTab = await context.newPage();
      await otherTab.goto(`http://127.0.0.1:${(server.address() as any).port}/__mover-fixture`);
      await otherTab.evaluate(async () => { await fetch("/api/admin/deletions/users/owner-b", { method: "DELETE" }); });
      await otherTab.close();
      createFailure = "OWNER_UNAVAILABLE"; ownerDelay = true;
      const beforeWrites = writes.length;
      await modal().getByRole("button", { name: label, exact: true }).click();
      await wait(async () => writes.length === beforeWrites + 1 && (await picker().innerText()).includes("Select owner"));
      assert.equal(await modal().getByLabel("Company name", { exact: true }).inputValue(), `Race ${kind}`);
      assert.equal(await modal().getByRole("button", { name: label, exact: true }).isDisabled(), true);
      await picker().click();
      await page.getByRole("option", { name: /Ana Existing/ }).waitFor();
      assert.equal(await page.getByRole("option", { name: /Long Identity/ }).count(), 0);
      await page.getByRole("option", { name: /Ana Existing/ }).click();
      createFailure = ""; ownerDelay = false; createDelay = true;
      await modal().getByRole("button", { name: label, exact: true }).dblclick();
      await wait(async () => await modal().count() === 0);
      assert.equal(writes.length, beforeWrites + 2, "Only one request for duplicate clicks");
      assert.equal(writes.at(-1).classification, kind);

      // Current-session deletion uses SuperAdminDelete and its real query
      // invalidation helper. Warm choices first; delete via Users; reopen.
      staleOwner = false; deletionEnabled = true; createDelay = false;
      await page.reload();
      await page.getByRole("button", { name: label, exact: true }).click();
      await picker().click();
      await page.getByRole("option", { name: /Long Identity/ }).waitFor();
      await page.keyboard.press("Escape");
      await modal().getByRole("button", { name: "Cancel", exact: true }).click();
      await page.getByRole("tab", { name: "Users", exact: true }).click();
      await page.getByRole("button", { name: "Permanently delete user", exact: true }).click();
      const deletion = page.getByRole("dialog", { name: "Permanently delete user", exact: true });
      await deletion.getByLabel(/Type/).fill("DELETE owner-b");
      await deletion.getByLabel("Reason required for the audit record").fill("Synthetic lifecycle test");
      await deletion.getByRole("button", { name: "Delete permanently", exact: true }).click();
      await wait(async () => await deletion.count() === 0);
      await page.getByRole("tab", { name: "Companies", exact: true }).click();
      const previousReads = ownerReads;
      ownerDelay = true;
      await page.getByRole("button", { name: label, exact: true }).click();
      await picker().click();
      assert.equal(await page.getByRole("option", { name: /Long Identity/ }).count(), 0);
      await page.getByRole("option", { name: /Ana Existing/ }).waitFor();
      assert.ok(ownerReads > previousReads);
      await page.keyboard.press("Escape");
      await modal().getByRole("button", { name: "Cancel", exact: true }).click();
      ownerDelay = false; deletionEnabled = false;
    }
    assert.deepEqual(errors, []);
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}/__mover-fixture?tab=movers&lang=es`);
    await page.getByRole("button", { name: "Crear Mover", exact: true }).click();
    await dialog().getByLabel("Nombre de empresa", { exact: true }).waitFor();
    await dialog().getByRole("combobox", { name: "Propietario", exact: true }).waitFor();
  } catch (error) {
    // Keep synthetic runtime errors observable rather than masking them as a
    // locator timeout when Vite's runtime overlay intercepts the next click.
    console.error("Synthetic browser runtime errors:", errors);
    console.error("Synthetic browser overlay:", await page.locator("vite-error-overlay").evaluateAll(elements =>
      elements.map(element => element.shadowRoot?.querySelector(".message")?.textContent || element.textContent)));
    await mkdir("generated-artifacts/mover-creation", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/mover-creation/failure.png", animations: "disabled" });
    throw error;
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
