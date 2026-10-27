import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("relationship choices and final confirmations retain authorized account identities and stable IDs", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "identity-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__identity", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/accountIdentityBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  let privileged = true;
  const errors: string[] = [], applied: any[] = [];
  await context.route("**/__fixture/provider-session", route => route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "identity-fixture" } }));
  await context.route("**/api/**", route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "operator", activePlatformRole: privileged ? "super_admin" : "operations",
      platformRoles: [privileged ? "super_admin" : "operations"], effectivePermissions: privileged ? ["*"] : ["module:quotes"] } } });
    if (pathname.endsWith("/organization/users") || pathname.endsWith("/organization/mover-owners")) return route.fulfill({ json: { users: [
      { id: "one", fullName: "Same Name", email: "one@example.test" },
      { id: "two", fullName: "Same Name", email: "two@example.test" },
      { id: "noemail", fullName: "Missing Email", email: null },
      { id: "noname", fullName: null, email: "noname@example.test" },
    ] } });
    if (pathname.endsWith("/organization/companies")) return route.fulfill({ json: { organizations: [{ id: "destination", name: "Destination", classification: "both" }] } });
    if (pathname.endsWith("/relationships/preview")) {
      const { change } = route.request().postDataJSON();
      return route.fulfill({ json: { readOnly: true, fingerprint: "reviewed", operation: change.operation,
        source: { id: "company", name: "Business name" }, destination: { id: "destination", name: "Destination" },
        user: change.operation === "transfer" ? { id: "member", name: "Same Name", email: "member@example.test" }
          : change.operation === "add" ? { id: change.userId, name: "Same Name", email: `${change.userId}@example.test` }
          : { id: "member", name: "Same Name", email: "member@example.test" },
        previousOwner: change.operation === "transfer" ? { id: "owner", fullName: "Same Name", email: "owner@example.test" } : null,
        warnings: [] } });
    }
    if (pathname.endsWith("/relationships/apply")) {
      applied.push(route.request().postDataJSON());
      return route.fulfill({ json: { success: true } });
    }
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  try {
    for (const lang of ["en", "es"]) {
      await page.setViewportSize({ width: lang === "es" ? 320 : 1280, height: 900 });
      await page.goto(`http://127.0.0.1:${address.port}/__identity?lang=${lang}`);
      await page.getByRole("button", { name: /Preview change|Previsualizar cambio/ }).waitFor();
      const existingUser = page.getByRole("combobox", { name: /^(Existing user|Usuario existente)$/ });
      const operationPicker = page.getByRole("combobox", { name: /^(Operation|Operación)$/ });
      await selectPlatformOption(existingUser, "noemail");
      await page.getByText(lang === "es" ? "Correo de cuenta no disponible" : "Account email unavailable", { exact: true }).last().waitFor();
      await selectPlatformOption(existingUser, "noname");
      await page.getByText("noname@example.test", { exact: true }).last().waitFor();
      await page.getByText(lang === "es" ? "Sin nombre" : "No name", { exact: true }).last().waitFor();
      await page.getByRole("textbox", { name: /Search account|Buscar cuenta/ }).fill("two@example.test");
      await selectPlatformOption(existingUser, "two");
      await page.getByText("two@example.test", { exact: true }).waitFor();
      assert.equal((await platformOptions(existingUser)).length, 2);
      const previewAndConfirm = async (email: string) => {
        await page.getByRole("button", { name: /Preview change|Previsualizar cambio/ }).click();
        await page.getByRole("button", { name: /Review and confirm|Revisar y confirmar/ }).click();
        const dialog = page.getByRole("alertdialog");
        await dialog.getByText(email, { exact: true }).waitFor();
        assert.equal(await dialog.evaluate(el => el.scrollWidth > el.clientWidth + 2), false);
        await dialog.getByRole("button", { name: /Confirm change|Confirmar cambio/ }).click();
        await dialog.waitFor({ state: "hidden" });
      };
      await previewAndConfirm("two@example.test");
      assert.equal(applied.at(-1).change.userId, "two");
      // Current relationship authority is add/remove only. Styling must not
      // reintroduce the retired move/ownership-transfer controls from this old
      // fixture, or expose protected owner memberships.
      assert.deepEqual((await platformOptions(operationPicker)).map(option => option.value), ["add", "remove"]);
      await selectPlatformOption(operationPicker, "remove");
      const relationship = page.getByRole("combobox", { name: /^(Existing relationship|Relación existente)$/ });
      assert.ok(!(await platformOptions(relationship)).some(option => option.value === "owner-membership"));
      await selectPlatformOption(relationship, "member-membership");
      await page.locator("p").filter({ hasText: /member@example.test.*Business name/ }).waitFor();
      await previewAndConfirm("member@example.test");
      assert.equal(applied.at(-1).change.membershipId, "member-membership");
    }
    privileged = false;
    await page.reload();
    await page.getByText("nameless@example.test", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: /Preview change|Previsualizar cambio/ }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
