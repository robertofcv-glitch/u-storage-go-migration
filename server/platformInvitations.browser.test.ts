import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { PLATFORM_INVITATION_CSV_TEMPLATE, platformInvitationImportGuide } from "../shared/platformInvitationImportDownloads";

test("real invitation components save before sending, show lifecycle recovery, and accept without Clerk setup", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "invitation-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    server: { middlewareMode: true, hmr: false }, appType: "custom",
    plugins: [{ name: "isolated-invitation-identity", enforce: "pre",
    resolveId(source) { if (source === "@clerk/react") return "\0invitation-test-clerk"; },
    load(id) {
      if (id === "\0invitation-test-clerk") return `
        import React from "react";
        export function SignUp(props) { window.__signupProps=props; return React.createElement("div",{"data-testid":"clerk-signup"},"Provider registration"); }
        export function SignIn() { return React.createElement("div",{"data-testid":"clerk-signin"},"Provider sign in"); }
      `;
      if (id.includes("/client/src/hooks/useAuth.")) return `
        const root={id:"synthetic-root",email:"employee@u-storage.com.mx",roles:[{role:"client"}],platformRoles:["super_admin"],effectivePermissions:["*"]};
        const sales={...root,roles:[{role:"ventas_us"},{role:"client"}],platformRoles:["ventas_us"],effectivePermissions:["module:quotes","capability:quotes:assisted"]};
        const invitee={...root,platformRoles:[],effectivePermissions:[]};
        const existing=new URLSearchParams(location.search).get("existing");
        const user=location.pathname==="/admin-invitation"
          ? existing==="sales"?sales:existing==="legacy"?{...sales,effectivePermissions:[]}:invitee : root;
        export function useCurrentIdentity() {return {isSuccess:true,sessionId:"synthetic",data:{user,isImpersonated:new URLSearchParams(location.search).has("impersonated")}};}
        export function useAuth() {return {sessionId:"synthetic",clerkSignedIn:window.__signedIn!==false,isLoading:false,user:window.__signedIn===false?null:user,
          identityError:null,refetch:async()=>window.__workspaceUnavailable?{error:new Error("Synthetic identity unavailable")}:
            ({data:{user:{...sales,effectivePermissions:window.__workspaceRevoked?[]:sales.effectivePermissions}}})};}
        export function currentIdentityQueryKey(id){return ["/api/impersonate/current",id];}
      `;
    } }] });
  app.get(["/__invitation-manager", "/admin-invitation", "/__role-recovery", "/mover/invitations/:token",
    "/accept-company-invitation/:token", "/sign-up", "/sign-in"], async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/platformInvitationsBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const calls: Array<{ path: string; body: any }> = [];
  const mutationRequests: string[] = [];
  let rows: any[] = [];
  let recipientStatus = "pending";
  let loadState = "ready";
  let createFailure = 0;
  let deliveryReady = true;
  let sendFailure = 0;
  let sendGate: { started: () => void; wait: Promise<void> } | undefined;
  let loads = 0;
  await context.route("**/api/**", async route => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    if (!["GET", "HEAD"].includes(req.method())) mutationRequests.push(`${req.method()} ${pathname}`);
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
      json = body ? { invitation: rows.at(-1) } : { invitations: rows, delivery: { ready: deliveryReady, reason: null }, roles: loadState === "empty" ? [] : [
        { slug: "quotes", name: "Quotes only" }, { slug: "operations", name: "Operations" }] };
    } else if (pathname.includes("/platform-invitations/")) {
      if (pathname.endsWith("/send") && sendGate) {
        const gate = sendGate;
        gate.started();
        await gate.wait;
      }
      if (pathname.endsWith("/send") && sendFailure) return route.fulfill({ status: sendFailure, json: { code: "SYNTHETIC_SEND_FAILURE" } });
      const index = rows.findIndex(row => pathname.includes(`/${row.id}/`));
      rows[index] = { ...rows[index], version: rows[index].version + 1,
        status: pathname.endsWith("/revoke") ? "revoked" : "pending",
        deliveryStatus: pathname.endsWith("/resend") ? "uncertain" : "provider_accepted" };
      json = { invitation: rows[index] };
    } else if (pathname === "/api/admin/active-platform-role") json = { activePlatformRole: "operations", effectivePermissions: ["module:quotes"] };
    else if (pathname.endsWith("/status")) json = { status: recipientStatus, canAccept: recipientStatus === "pending", canContinue: recipientStatus === "accepted", roleName: "Quotes only" };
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
      const mutationsBefore = mutationRequests.length;
      const save = dialog.getByRole("button", { name: language === "es" ? "Guardar borradores válidos" : "Save valid drafts", exact: true });
      const templateButton = dialog.getByRole("button", { name: language === "es" ? "Descargar plantilla CSV" : "Download CSV template", exact: true });
      const guideButton = dialog.getByRole("button", { name: language === "es" ? "Descargar instrucciones (.md)" : "Download instructions (.md)", exact: true });
      const download = async (button: typeof templateButton) => {
        await button.focus();
        assert.equal(await button.evaluate(element => element === document.activeElement), true);
        const pendingDownload = page.waitForEvent("download");
        await button.press("Enter");
        const file = await pendingDownload;
        const filename = file.suggestedFilename();
        const filePath = await file.path();
        assert.ok(filePath);
        return { filename, content: await readFile(filePath, "utf8") };
      };
      assert.equal(await save.isDisabled(), true);
      assert.equal(await dialog.locator('input[type="file"]').evaluate((element: HTMLInputElement) => element.files?.length), 0);
      const template = await download(templateButton);
      assert.equal(template.filename, language === "es" ? "plantilla-invitaciones.csv" : "invitation-template.csv");
      assert.equal(template.content, PLATFORM_INVITATION_CSV_TEMPLATE);
      const guide = await download(guideButton);
      assert.equal(guide.filename, language === "es" ? "guia-invitaciones.md" : "invitation-guide.md");
      assert.equal(guide.content, platformInvitationImportGuide([
        { slug: "quotes", name: "Quotes only" }, { slug: "operations", name: "Operations" },
      ], language));
      assert.equal(await save.isDisabled(), true);
      assert.equal(await dialog.getByRole("region").count(), 0);
      assert.equal(mutationRequests.length, mutationsBefore, "downloads make no account, save or send requests");
      assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true);
      for (const control of [templateButton, guideButton]) {
        const box = await control.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= page.viewportSize()!.width);
      }
      await dialog.locator('input[type="file"]').setInputFiles({
        name: "filled-template.csv", mimeType: "text/csv",
        buffer: Buffer.from(template.content + '"José, ""Sintético""",filled@u-storage.com.mx,operations\r\n', "utf8"),
      });
      await dialog.getByText(language === "es" ? "1 filas · 1 válidas" : "1 rows · 1 valid", { exact: true }).waitFor();
      await dialog.getByText('José, "Sintético"', { exact: true }).waitFor();
      assert.equal(await save.isDisabled(), false);
      await download(templateButton);
      await download(guideButton);
      await dialog.getByText("filled-template.csv", { exact: true }).waitFor();
      await dialog.getByText(language === "es" ? "1 filas · 1 válidas" : "1 rows · 1 valid", { exact: true }).waitFor();
      assert.equal(await save.isDisabled(), false);
      assert.equal(mutationRequests.length, mutationsBefore, "filled-template preview and downloads remain local");
      await dialog.locator('input[type="file"]').setInputFiles({
        name: "admins.csv", mimeType: "text/csv",
        buffer: Buffer.from("fullName,email,roleSlug\nFirst Person,first@u-storage.com.mx,quotes\nSecond Person,second@u-storage.com.mx,operations\nInvalid Person,other@example.test,quotes\nDuplicate One,dup@u-storage.com.mx,quotes\nDuplicate Two,dup@u-storage.com.mx,quotes"),
      });
      await dialog.getByText(language === "es" ? "5 filas · 2 válidas" : "5 rows · 2 valid", { exact: true }).waitFor();
      assert.equal(calls.length, before);
      await save.click();
      await dialog.getByText(language === "es" ? "2 borradores guardados" : "2 drafts saved", { exact: true }).waitFor();
      assert.equal(rows.length, 2);
      assert.equal(calls.slice(before).filter(call => call.path.endsWith("/send")).length, 0);
      assert.equal(await save.isDisabled(), true, "saved rows cannot be created again by the batch");
      const send = dialog.getByRole("button", { name: language === "es" ? "Enviar 2 borradores guardados" : "Send 2 saved drafts", exact: true });
      assert.equal(await send.isDisabled(), true);
      await dialog.getByRole("checkbox").check();
      const savedMutations = mutationRequests.length;
      await download(templateButton);
      await download(guideButton);
      assert.equal(mutationRequests.length, savedMutations);
      assert.equal(await dialog.getByRole("checkbox").isChecked(), true, "downloads preserve send confirmation");
      assert.equal(await save.isDisabled(), true, "downloads preserve saved draft state");
      assert.equal(await send.isDisabled(), false);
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
    // Revisit saved drafts without re-importing: review and explicit confirmation
    // are required; already sent and uncertain records are never bulk-resend targets.
    const draft = (id: string, deliveryStatus = "not_sent", status = "draft") => ({
      id, fullName: `Synthetic ${id}`, email: `${id}@u-storage.com.mx`, roleSlug: "operations",
      roleName: "Operations", version: 7, status, deliveryStatus,
    });
    for (const language of ["en", "es"]) {
      const es = language === "es";
      rows = [draft("bulk-one"), draft("bulk-two", "blocked"), draft("sent", "provider_accepted", "pending"),
        draft("queued", "queued", "pending"), draft("uncertain", "uncertain"), draft("failed", "failed", "pending"),
        draft("revoked", "not_sent", "revoked"), { ...draft("old-role"), roleSlug: "retired_role" }];
      await page.setViewportSize(es ? { width: 390, height: 844 } : { width: 1280, height: 900 });
      await page.goto(base + "/__invitation-manager?lang=" + language);
      const bulk = page.getByRole("button", { name: es ? "Enviar invitaciones no enviadas (2)" : "Send unsent invitations (2)", exact: true });
      const before = calls.length;
      await bulk.click();
      let dialog = page.getByRole("dialog");
      const recipients = dialog.getByRole("region", { name: es ? "Destinatarios del lote" : "Batch recipients" });
      assert.equal(await recipients.getByRole("checkbox").count(), 2);
      assert.equal(await recipients.getByText(/sent@|queued@|uncertain@|failed@|revoked@|old-role@/).count(), 0);
      const send = dialog.getByRole("button", { name: es ? "Enviar 2 invitaciones" : "Send 2 invitations", exact: true });
      assert.equal(await send.isDisabled(), true);
      assert.equal(calls.length, before, "opening review does not send");
      if (es) {
        await dialog.evaluate(element => Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)));
        await page.screenshot({ path: "/tmp/invitation-bulk-mobile.png" });
      }
      await dialog.getByRole("button", { name: es ? "Cerrar" : "Close", exact: true }).first().click();
      assert.equal(calls.length, before, "closing review does not send");
      await bulk.click();
      dialog = page.getByRole("dialog");
      await dialog.locator("#bulk-invitations-confirm").check();
      await dialog.getByRole("region").getByRole("checkbox").last().uncheck();
      assert.equal(await dialog.locator("#bulk-invitations-confirm").isChecked(), false, "selection changes require fresh confirmation");
      assert.equal(await dialog.getByRole("button", { name: es ? "Enviar 1 invitaciones" : "Send 1 invitations", exact: true }).isDisabled(), true);
      await dialog.getByRole("region").getByRole("checkbox").last().check();
      await dialog.locator("#bulk-invitations-confirm").check();
      await send.dblclick();
      await dialog.getByText(es ? /Lote terminado/ : /Batch finished/).waitFor();
      assert.deepEqual(calls.slice(before).map(call => [call.path, call.body]), [
        ["/api/admin/platform-invitations/bulk-one/send", { version: 7 }],
        ["/api/admin/platform-invitations/bulk-two/send", { version: 7 }],
      ]);
      assert.equal(await dialog.getByText(es ? "Proveedor aceptó la solicitud; no confirma entrega." : "Provider accepted the request; delivery is not confirmed.", { exact: true }).count(), 2);
      assert.equal(await send.isDisabled(), true);
      assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true);
      await dialog.getByRole("button", { name: es ? "Cerrar" : "Close", exact: true }).first().click();
      assert.equal(await page.getByRole("button", { name: es ? "Enviar invitaciones no enviadas (0)" : "Send unsent invitations (0)", exact: true }).isDisabled(), true);
    }
    for (const failure of [401, 403, 409, 503]) {
      rows = [draft("bulk-error"), draft("bulk-remaining")];
      sendFailure = failure;
      await page.goto(base + "/__invitation-manager");
      await page.getByRole("button", { name: "Send unsent invitations (2)", exact: true }).click();
      const dialog = page.getByRole("dialog");
      const before = calls.length;
      await dialog.locator("#bulk-invitations-confirm").check();
      await dialog.getByRole("button", { name: "Send 2 invitations", exact: true }).click();
      await dialog.getByText(/Batch stopped; remaining drafts/).waitFor();
      assert.equal(calls.length, before + 1, "all failures stop before the next recipient");
      assert.equal(calls.at(-1)?.path, "/api/admin/platform-invitations/bulk-error/send");
      await dialog.getByText("Send was not attempted.", { exact: true }).waitFor();
      assert.equal(await dialog.getByRole("button", { name: "Send 2 invitations", exact: true }).isDisabled(), true);
      await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
      await page.getByRole("button", { name: "Send unsent invitations (1)", exact: true }).click();
      assert.equal(await page.getByRole("dialog").getByText(/bulk-error@/).count(), 0, "attempted versions cannot be blindly replayed");
      await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).first().click();
    }
    sendFailure = 0;
    for (const changed of ["paused", "denied"]) {
      rows = [draft("in-flight"), draft("must-not-send")];
      await page.goto(base + "/__invitation-manager");
      await page.getByRole("button", { name: "Send unsent invitations (2)", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.locator("#bulk-invitations-confirm").check();
      let release!: () => void, started!: () => void;
      const firstStarted = new Promise<void>(resolve => { started = resolve; });
      sendGate = { started, wait: new Promise<void>(resolve => { release = resolve; }) };
      const before = calls.length;
      await dialog.getByRole("button", { name: "Send 2 invitations", exact: true }).click();
      await firstStarted;
      if (changed === "paused") deliveryReady = false;
      else loadState = "denied";
      await page.evaluate(() => window.dispatchEvent(new Event("invitation-test-refresh")));
      await page.getByText(changed === "paused" ? /Invitation sending is paused/ : /Access denied/).waitFor();
      release();
      sendGate = undefined;
      if (changed === "paused") {
        await dialog.getByText(/Batch stopped: access, readiness/).waitFor();
        await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
      } else {
        assert.equal(await page.getByRole("dialog").count(), 0, "access loss retires the batch dialog");
      }
      // Drain browser work after resolving the in-flight request, without sleeps.
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      assert.equal(calls.length, before + 1, "readiness/access loss prevents the next recipient from sending");
      deliveryReady = true;
      loadState = "ready";
    }
    rows = Array.from({ length: 101 }, (_, index) => draft(`bounded-${index}`));
    await page.goto(base + "/__invitation-manager");
    await page.getByRole("button", { name: "Send unsent invitations (101)", exact: true }).click();
    assert.equal(await page.getByRole("dialog").getByRole("region").getByRole("checkbox", { checked: true }).count(), 100);
    assert.equal(await page.getByRole("dialog").getByRole("region").getByRole("checkbox").last().isDisabled(), true);
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).first().click();
    deliveryReady = false;
    await page.reload();
    assert.equal(await page.getByRole("button", { name: "Send unsent invitations (101)", exact: true }).isDisabled(), true, "paused sending cannot start a batch");
    deliveryReady = true;
    const token = "11111111-1111-4111-8111-111111111111." + "s".repeat(43);
    await page.goto(base + "/admin-invitation#" + token);
    await page.getByTestId("destination").waitFor();
    assert.equal(new URL(page.url()).hash, "");
    assert.deepEqual(calls.filter(c => c.path.endsWith("/context")).map(c => c.body), [{ token }]);
    assert.equal(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes("ssssssss")), false);
    assert.equal(await page.getByRole("button", { name: "Accept invitation", exact: true }).count(), 0);
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes");
    assert.equal(calls.filter(c => c.path.endsWith("/accept")).length, 1);
    for (const lang of ["es", "en"]) {
      for (const invitationState of ["pending", "expired", "revoked", "accepted"]) {
        recipientStatus = invitationState;
        const acceptedBefore = calls.filter(c => c.path.endsWith("/accept")).length;
        const mutationsBefore = mutationRequests.length;
        await page.goto(base + "/admin-invitation?existing=sales&lang=" + lang);
        await page.getByTestId("existing-staff-workspace").waitFor();
        await page.evaluate(() => sessionStorage.setItem("launch_return_to", "/admin-invitation"));
        assert.equal(await page.getByRole("button", { name: "Accept invitation", exact: true }).count(), 0);
        if (invitationState === "pending") {
          await page.evaluate(() => { (window as any).__workspaceRevoked = true; });
          await page.getByRole("button", { name: lang === "es" ? "Abrir mi espacio" : "Open my workspace", exact: true }).click();
          await page.getByRole("alert").waitFor();
          assert.equal(new URL(page.url()).pathname, "/admin-invitation", "revoked current permissions cannot enter");
          assert.equal(await page.evaluate(() => sessionStorage.getItem("launch_return_to")), "/admin-invitation");
          await page.evaluate(() => { (window as any).__workspaceRevoked = false; (window as any).__workspaceUnavailable = true; });
          await page.getByRole("button", { name: lang === "es" ? "Abrir mi espacio" : "Open my workspace", exact: true }).click();
          await page.getByRole("alert").waitFor();
          assert.equal(new URL(page.url()).pathname, "/admin-invitation", "identity failures do not use stale permission");
          await page.evaluate(() => { (window as any).__workspaceUnavailable = false; });
        }
        await page.getByRole("button", { name: lang === "es" ? "Abrir mi espacio" : "Open my workspace", exact: true }).click();
        await page.getByTestId("destination").waitFor();
        assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes", "Ventas enters only its permitted workspace");
        assert.equal(await page.evaluate(() => sessionStorage.getItem("launch_return_to")), null);
        assert.equal(calls.filter(c => c.path.endsWith("/accept")).length, acceptedBefore, "existing access never accepts or replays an invitation");
        assert.equal(mutationRequests.length, mutationsBefore, "workspace entry does not send or mutate grants");
      }
      recipientStatus = "expired";
      await page.goto(base + "/admin-invitation?existing=legacy&lang=" + lang);
      await page.getByText(lang === "es" ? "Invitación vencida" : "Invitation expired", { exact: true }).first().waitFor();
      assert.equal(await page.getByTestId("existing-staff-workspace").count(), 0, "legacy labels with no effective permissions cannot enter");
    }
    recipientStatus = "expired";
    await page.goto(base + "/admin-invitation");
    await page.getByText("Invitation expired", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Accept invitation", exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    recipientStatus = "pending";
    for (const lang of ["es", "en"]) {
      const registration = await context.newPage();
      await registration.addInitScript(() => { (window as any).__signedIn = false; });
      try {
        for (const invitationPath of ["/admin-invitation", "/mover/invitations/synthetic-token", "/accept-company-invitation/synthetic-token"]) {
          const before = mutationRequests.length;
          const returnPath = invitationPath + `?lang=${lang}`;
          await registration.goto(base + returnPath);
          const create = registration.getByRole("button", { name: lang === "es" ? "Crear cuenta" : "Create account", exact: true });
          await create.waitFor();
          assert.equal(await registration.getByRole("button", { name: /^(Aceptar invitación|Accept invitation)$/ }).count(), 0,
            "registration does not accept access or create accounts automatically");
          await registration.getByText(lang === "es" ? /elige tu propia contraseña/ : /choose your own password/).waitFor();
          assert.ok(!(await create.getAttribute("class"))?.includes("border-input"), "registration is the primary action");
          await create.click();
          assert.equal(new URL(registration.url()).pathname, "/sign-up");
          assert.equal(await registration.evaluate(() => sessionStorage.getItem("launch_return_to")),
            invitationPath === "/admin-invitation" ? invitationPath : returnPath);
          if (invitationPath !== "/admin-invitation") {
            await registration.locator("#signup-first-name").fill("Synthetic");
            await registration.locator("#signup-last-name").fill("Invitee");
            await registration.getByRole("button", { name: /^(Continuar|Continue)$/ }).click();
          } else assert.equal(await registration.locator("#signup-first-name").count(), 0);
          await registration.getByTestId("clerk-signup").waitFor();
          assert.equal(await registration.getByTestId("clerk-signin").count(), 0);
          assert.equal(await registration.evaluate(() => (window as any).__signupProps.forceRedirectUrl),
            invitationPath === "/admin-invitation" ? "/auth/continue?invitation=admin" : "/auth/continue");
          assert.equal(mutationRequests.length, before, "auth navigation never accepts, saves or sends invitations");
          await registration.goto(base + returnPath);
          await registration.getByRole("button", { name: lang === "es" ? "Ya tengo cuenta · Iniciar sesión" : "Already have an account · Sign in", exact: true }).click();
          await registration.getByTestId("clerk-signin").waitFor();
          assert.equal(new URL(registration.url()).pathname, "/sign-in");
        }
      } finally { await registration.close(); }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
