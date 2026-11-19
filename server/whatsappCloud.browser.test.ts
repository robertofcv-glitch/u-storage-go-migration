import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { WHATSAPP_CLOUD_SETTINGS as settings, WHATSAPP_CLOUD_TARGET as target } from "@shared/whatsappCloud";

test("authorized admin opens the existing inbox and checks Meta without enabling replies", { timeout: 120_000 }, async () => {
  const temp = await mkdtemp(join(tmpdir(), "whatsapp-cloud-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: join(temp, "vite"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.use(async (req, res, next) => {
    if (!req.headers.accept?.includes("text/html")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><body><div id="root"></div><script type="module" src="/@fs/${resolve("server/testSupport/communicationSettingsBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const inboxApi = "/api/admin/whatsapp/conversations";
  const identity = { id: "fixture-admin", fullName: "Synthetic Admin", userType: "admin", email: "admin@example.test",
    roles: [{ role: "admin" }], activePlatformRole: "superadmin", platformRoles: ["superadmin"], effectivePermissions: ["*"] };
  const thread = { id: "synthetic-thread", contactPhone: "5215550000100", contactName: "Synthetic customer",
    status: "open", unreadCount: 1, createdAt: new Date().toISOString(), lastMessagePreview: "Synthetic inbound", assignedAgentId: null };
  let provider: "twilio" | "meta_cloud" = "twilio";
  let checked = false;
  const mutations: [string, string][] = [];
  const status = () => ({
    provider, metaAppId: provider === "twilio" ? null : target.metaAppId,
    metaWabaId: provider === "twilio" ? null : target.metaWabaId, metaPhoneId: provider === "twilio" ? null : target.metaPhoneId,
    metaGraphVersion: null, defaultGraphVersion: "v27.0", schemaReady: true, identity: "synthetic",
    cloud: { connectionReason: checked ? "wa_cloud_connected" : "wa_cloud_check_required",
      lastSuccessfulCheck: checked ? { phoneId: target.metaPhoneId, displayPhoneNumber: target.displayPhoneNumber,
        displayName: "Synthetic Meta display name", numberStatus: null, checkedAt: new Date().toISOString() } : null,
      receivingReason: "wa_cloud_receiving_configured", outboundEnabled: false, outboundReason: "wa_cloud_outbound_off" },
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      const path = url.pathname;
      const method = route.request().method();
      if (path === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
      if (!path.startsWith("/api/")) return route.continue();
      if (method !== "GET") mutations.push([path, method]);
      if (path === settings) {
        if (method === "PUT") {
          assert.equal(route.request().headers()["content-type"], "application/json");
          const body = route.request().postDataJSON();
          const { displayPhoneNumber: _number, ...ids } = target;
          assert.deepEqual(body, { provider: "meta_cloud", ...ids, metaGraphVersion: null });
          provider = "meta_cloud";
        }
        return route.fulfill({ json: status() });
      }
      if (path === `${settings}/check`) {
        checked = true;
        return route.fulfill({ json: status() });
      }
      if (path === "/api/impersonate/current") return route.fulfill({ json: { user: identity } });
      if (path === "/api/admin/workspace-layout") return route.fulfill({ json: { layout: [] } });
      if (path === "/api/features") return route.fulfill({ json: { features: { whatsapp: { available: false } } } });
      if (path === "/api/admin/whatsapp/unread-count") return route.fulfill({ json: { count: 1 } });
      if (path === "/api/admin/email-config") return route.fulfill({ json: {
        functionalEmailsEnabled: false, transactionalEmailsEnabled: false, marketingEmailsEnabled: false,
      } });
      if (path === inboxApi) return route.fulfill({ json: [thread] });
      if (path === `${inboxApi}/${thread.id}`) return route.fulfill({ json: { ...thread, replyReason: "wa_cloud_outbound_off", messages: [
        { id: "in", direction: "inbound", body: "Synthetic inbound text", createdAt: thread.createdAt },
        { id: "out", direction: "outbound", body: "Synthetic accepted text", createdAt: thread.createdAt, status: "accepted" },
      ] } });
      if (path === "/api/admin/whatsapp/agents") return route.fulfill({ json: [] });
      return route.fulfill({ status: 503, json: { message: "Not part of this fixture" } });
    });
    await page.goto(`${base}/admin/dashboard/communication-settings`);
    await page.getByRole("combobox", { name: "Provider" }).click();
    await page.getByRole("option", { name: "Meta Cloud API" }).click();
    assert.equal(await page.getByLabel("App ID", { exact: true }).inputValue(), target.metaAppId);
    assert.equal(await page.getByRole("button", { name: "Check connection" }).isDisabled(), true);
    await page.getByRole("button", { name: "Save provider" }).click();
    await page.getByText("Provider settings saved.").waitFor();
    await page.getByRole("button", { name: "Check connection" }).click();
    await page.getByText("Synthetic Meta display name").waitFor();
    await page.getByText("Unavailable", { exact: true }).waitFor();
    assert.equal(await page.getByRole("switch", { name: /Allow Meta replies/ }).getAttribute("aria-checked"), "false");

    await page.getByRole("link", { name: "Open WhatsApp inbox", exact: true }).click();
    await page.getByText("Synthetic customer", { exact: true }).click();
    await page.getByText("Synthetic inbound text", { exact: true }).waitFor();
    await page.getByText(/Accepted by provider/).waitFor();
    assert.equal(await page.getByTestId("input-reply").isDisabled(), true);
    assert.deepEqual(mutations, [[settings, "PUT"], [`${settings}/check`, "POST"]]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(temp, { recursive: true, force: true });
  }
});
