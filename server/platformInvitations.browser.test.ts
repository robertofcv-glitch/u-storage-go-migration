import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("real invitation components save before sending, show lifecycle recovery, and accept without Clerk setup", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "invitation-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    server: { middlewareMode: true, hmr: false }, appType: "custom",
    plugins: [{ name: "isolated-invitation-identity", enforce: "pre", load(id) {
      if (id.includes("/client/src/hooks/useAuth.")) return `
        const user={id:"synthetic-root",email:"employee@u-storage.com.mx",roles:[{role:"client"}],platformRoles:["super_admin"],effectivePermissions:["*"]};
        export function useCurrentIdentity() {return {isSuccess:true,sessionId:"synthetic",data:{user,isImpersonated:new URLSearchParams(location.search).has("impersonated")}};}
        export function useAuth() {return {sessionId:"synthetic",clerkSignedIn:window.__signedIn!==false,isLoading:false,user,
          identityError:null,refetch:async()=>({data:{user:{...user,roles:[{role:"admin"},{role:"client"}],platformRoles:["quotes"],effectivePermissions:["module:quotes"]}}})};}
        export function currentIdentityQueryKey(id){return ["/api/impersonate/current",id];}
      `;
    } }] });
  app.get(["/__invitation-manager", "/admin-invitation", "/__role-recovery"], async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/platformInvitationsBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const calls: Array<{ path: string; body: any }> = [];
  let rows: any[] = [];
  let recipientStatus = "pending";
  let loadState = "ready";
  let createFailure = 0;
  let loads = 0;
  await context.route("**/api/**", async route => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    const body = req.method() === "GET" ? undefined : req.postDataJSON();
    if (body) calls.push({ path: pathname, body });
    let json: any = {};
    if (pathname === "/api/admin/platform-invitations") {
      if (!body) {
        loads++;
        if (["setup", "transient", "denied", "signedout"].includes(loadState)) return route.fulfill({
          status: loadState === "denied" ? 403 : loadState === "signedout" ? 401 : 503,
          json: { code: loadState === "setup" ? "INVITATION_SETUP_REQUIRED" : loadState === "denied" ? "SUPERADMIN_REQUIRED" : "INVITATION_UNAVAILABLE",
            message: "Contact your superadministrator. private SQL must not render",
            supportReference: "11111111-1111-4111-8111-111111111111" },
        });
      }
      if (body && createFailure) return route.fulfill({ status: createFailure, json: { code: "SYNTHETIC_REJECTION" } });
      if (body) rows.push({ ...body, id: `synthetic-invitation-${rows.length}`, status: "draft", deliveryStatus: "not_sent", version: 1 });
      json = body ? { invitation: rows.at(-1) } : { invitations: rows, delivery: { ready: true, reason: null }, roles: loadState === "empty" ? [] : [
        { slug: "quotes", name: "Quotes only" }, { slug: "operations", name: "Operations" }] };
    } else if (pathname.includes("/platform-invitations/")) {
      const index = rows.findIndex(row => pathname.includes(`/${row.id}/`));
      rows[index] = { ...rows[index], version: rows[index].version + 1,
        status: pathname.endsWith("/revoke") ? "revoked" : "pending",
        deliveryStatus: pathname.endsWith("/resend") ? "uncertain" : "provider_accepted" };
      json = { invitation: rows[index] };
    } else if (pathname === "/api/admin/active-platform-role") json = { activePlatformRole: "operations", effectivePermissions: ["module:quotes"] };
    else if (pathname.endsWith("/status")) json = { status: recipientStatus, canAccept: recipientStatus === "pending", roleName: "Quotes only" };
    else if (pathname.endsWith("/accept")) { recipientStatus = "accepted"; json = { invitation: { status: "accepted" } }; }
    return route.fulfill({ json });
  });
  const page = await context.newPage(), errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const language of ["en", "es"]) {
      const label = language === "es" ? "Operaciones" : "Operations";
      await page.goto(base + "/__invitation-manager?lang=" + language);
      await page.getByRole("button", { name: language === "es" ? "Nueva invitación" : "New invitation", exact: true }).click();
      const options = (await platformOptions(page.locator("#platform-invite-role"))).filter(option => option.value === "operations");
      assert.equal(options.length, 1);
      assert.equal(options[0].label, label);
      const previous = calls.filter(call => call.path === "/api/admin/active-platform-role").length;
      await page.goto(base + "/__role-recovery?lang=" + language);
      await page.getByRole("heading", { name: language === "es" ? "Selecciona un rol autorizado" : "Select an assigned role" }).waitFor();
      assert.equal(calls.filter(call => call.path === "/api/admin/active-platform-role").length, previous, "never automatically selects an assigned role");
      assert.equal((await platformOptions(page.locator("#recover-platform-role"))).find(option => option.value === "operations")?.label, label);
      const continueButton = page.getByRole("button", { name: language === "es" ? "Continuar" : "Continue", exact: true });
      assert.equal(await continueButton.isDisabled(), true);
      await selectPlatformOption(page.locator("#recover-platform-role"), "operations");
      await continueButton.click();
      await page.getByTestId("destination").waitFor();
      assert.deepEqual(calls.filter(call => call.path === "/api/admin/active-platform-role").at(-1)?.body, { role: "operations" });
    }
    for (const language of ["en", "es"]) {
      loadState = "setup";
      await page.goto(base + "/__invitation-manager?lang=" + language);
      const create = page.getByRole("button", { name: language === "en" ? "New invitation" : "Nueva invitación", exact: true });
      await page.getByRole("alert").filter({ hasText: language === "en" ? "setup review" : "revisión de configuración" }).waitFor();
      assert.equal(await create.isDisabled(), true);
      assert.equal(await page.getByText("private SQL", { exact: false }).count(), 0);
      await page.getByText(/11111111-1111-4111-8111-111111111111/).waitFor();
      loadState = "transient";
      await page.getByRole("button", { name: language === "en" ? "Retry" : "Reintentar", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: language === "en" ? "Roles and history could not be loaded" : "No se pudieron cargar los roles" }).waitFor();
      assert.equal(await create.isDisabled(), true);
      loadState = "empty";
      await page.getByRole("button", { name: language === "en" ? "Retry" : "Reintentar", exact: true }).click();
      await page.getByRole("note").waitFor();
      assert.equal(await create.isDisabled(), true);
      loadState = "ready";
      await page.getByRole("button", { name: language === "en" ? "Refresh" : "Actualizar", exact: true }).click();
      await create.click();
      await page.getByRole("button", { name: language === "en" ? "Cancel" : "Cancelar", exact: true }).click();
    }
    for (const state of ["denied", "signedout"]) {
      loadState = state;
      await page.goto(base + "/__invitation-manager");
      await page.getByRole("alert").filter({ hasText: state === "denied" ? "Access denied" : "Sign in again" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "New invitation", exact: true }).isDisabled(), true);
      assert.equal(await page.getByRole("button", { name: "Retry", exact: true }).count(), 0);
    }
    const previousLoads = loads;
    await page.goto(base + "/__invitation-manager?impersonated");
    await page.getByRole("alert").filter({ hasText: "non-impersonating" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Refresh", exact: true }).isDisabled(), true);
    assert.equal(loads, previousLoads);
    loadState = "ready";
    await page.goto(base + "/__invitation-manager");
    await page.getByRole("button", { name: "New invitation", exact: true }).click();
    await page.getByLabel("Full name", { exact: true }).fill("Synthetic employee");
    await page.getByLabel("Email address", { exact: true }).fill("employee@u-storage.com.mx");
    await selectPlatformOption(page.getByLabel("Platform role", { exact: true }), "quotes");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Not invited", { exact: true }).waitFor();
    assert.equal(calls.filter(c => c.path.endsWith("/send")).length, 0);
    // A background refresh failure must also retire the stale role payload.
    loadState = "transient";
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Roles and history could not be loaded" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "New invitation", exact: true }).isDisabled(), true);
    loadState = "ready";
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("Not invited", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Send invitation", exact: true }).click();
    await page.getByText("Provider accepted", { exact: true }).waitFor();
    await page.getByText("The provider accepted the send request; this does not confirm that the email was delivered.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Replace link & resend", exact: true }).click();
    await page.getByText("Uncertain", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Replace link & resend", exact: true }).count(), 0);
    page.on("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Revoke", exact: true }).click();
    await page.getByText("Revoked", { exact: true }).waitFor();
    // List onboarding reuses the individual create/send APIs. Previewing and
    // saving never send; only reviewed valid rows become drafts, not accounts.
    for (const language of ["en", "es"]) {
      rows = [];
      await page.setViewportSize(language === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 });
      await page.goto(base + "/__invitation-manager?lang=" + language);
      await page.getByRole("button", { name: language === "es" ? "Importar CSV" : "Import CSV", exact: true }).click();
      const dialog = page.getByRole("dialog");
      const before = calls.length;
      await dialog.locator('input[type="file"]').setInputFiles({
        name: "admins.csv", mimeType: "text/csv",
        buffer: Buffer.from("fullName,email,roleSlug\nFirst Person,first@u-storage.com.mx,quotes\nSecond Person,second@u-storage.com.mx,operations\nInvalid Person,other@example.test,quotes\nDuplicate One,dup@u-storage.com.mx,quotes\nDuplicate Two,dup@u-storage.com.mx,quotes"),
      });
      await dialog.getByText(language === "es" ? "5 filas · 2 válidas" : "5 rows · 2 valid", { exact: true }).waitFor();
      assert.equal(calls.length, before);
      const save = dialog.getByRole("button", { name: language === "es" ? "Guardar borradores válidos" : "Save valid drafts", exact: true });
      await save.click();
      await dialog.getByText(language === "es" ? "2 borradores guardados" : "2 drafts saved", { exact: true }).waitFor();
      assert.equal(rows.length, 2);
      assert.equal(calls.slice(before).filter(call => call.path.endsWith("/send")).length, 0);
      assert.equal(await save.isDisabled(), true, "saved rows cannot be created again by the batch");
      const send = dialog.getByRole("button", { name: language === "es" ? "Enviar 2 borradores guardados" : "Send 2 saved drafts", exact: true });
      assert.equal(await send.isDisabled(), true);
      await dialog.getByRole("checkbox").check();
      await send.click();
      await dialog.getByText(language === "es" ? "Lote de envío terminado. Consulta el historial para confirmar el estado." : "Send batch finished. Check history to confirm status.", { exact: true }).waitFor();
      assert.equal(calls.slice(before).filter(call => call.path.endsWith("/send")).length, 2);
      assert.equal(rows.every(row => row.deliveryStatus === "provider_accepted"), true);
      assert.equal(await dialog.getByText(language === "es" ? "Proveedor aceptó la solicitud; no confirma entrega." : "Provider accepted the request; delivery is not confirmed.", { exact: true }).count(), 2);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await dialog.getByRole("button", { name: language === "es" ? "Cerrar" : "Close", exact: true }).first().click();
    }
    for (const failure of [403, 503]) {
      rows = [];
      createFailure = failure;
      await page.goto(base + "/__invitation-manager");
      await page.getByRole("button", { name: "Import CSV", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.locator('input[type="file"]').setInputFiles({ name: "admins.csv", mimeType: "text/csv",
        buffer: Buffer.from("fullName,email,roleSlug\nFirst Person,first@u-storage.com.mx,quotes\nSecond Person,second@u-storage.com.mx,operations") });
      await dialog.getByText("2 rows · 2 valid", { exact: true }).waitFor();
      const before = calls.length;
      const save = dialog.getByRole("button", { name: "Save valid drafts", exact: true });
      await save.click();
      await dialog.getByText("Save finished. Drafts were not sent.", { exact: true }).waitFor();
      assert.equal(calls.slice(before).filter(call => call.path === "/api/admin/platform-invitations").length, failure === 403 ? 1 : 2);
      assert.equal(rows.length, 0);
      assert.equal(await save.isDisabled(), true, "rejected/uncertain creates cannot be blindly replayed");
      assert.equal(await dialog.getByRole("checkbox").count(), 0);
      if (failure === 503) assert.equal(await dialog.getByText(/Outcome could not be confirmed/).count(), 2);
      await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
    }
    createFailure = 0;
    const token = "11111111-1111-4111-8111-111111111111." + "s".repeat(43);
    await page.goto(base + "/admin-invitation#" + token);
    await page.getByRole("button", { name: "Accept invitation", exact: true }).waitFor();
    assert.equal(new URL(page.url()).hash, "");
    assert.deepEqual(calls.filter(c => c.path.endsWith("/context")).map(c => c.body), [{ token }]);
    assert.equal(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes("ssssssss")), false);
    await page.getByRole("button", { name: "Accept invitation", exact: true }).click();
    await page.getByTestId("destination").waitFor();
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes");
    assert.equal(calls.filter(c => c.path.endsWith("/accept")).length, 1);
    recipientStatus = "expired";
    await page.goto(base + "/admin-invitation");
    await page.getByText("Invitation expired", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Accept invitation", exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
