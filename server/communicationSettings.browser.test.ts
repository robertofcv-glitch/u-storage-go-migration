import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { emailDeliveryReadiness } from "@shared/emailDeliveryReadiness";
import { EMAIL_DELIVERY_PATHS } from "@shared/emailDeliveryInventory";
import { defaultEditorial, editorialKeys } from "./services/communicationEditorial";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME, type MailboxStatus } from "@shared/emailInbox";

test("desktop, mobile and enlarged-text routes expose only authorized communication surfaces without mutations", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "communication-settings-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.use(async (req, res, next) => {
    if (!req.headers.accept?.includes("text/html")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/communicationSettingsBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const status: MailboxStatus = {
    approvedAddress: SUPPORT_MAILBOX, senderName: SUPPORT_SENDER_NAME, from: SUPPORT_MAILBOX, replyTo: SUPPORT_MAILBOX,
    configured: false, connectionId: null, environment: "development", readReady: false, sendReady: false,
    identityVerified: false, readEnabled: false, sendEnabled: false, cutoff: null, labelId: null,
    lastSyncedAt: null, syncError: null, retryAt: null, generation: null, transactionalPolicy: "pause",
    controlledRecipient: null, roundTripVerified: false, generalReleaseApproved: false, reason: "production_only_paused",
    ownerCanConfigure: false, shared: false, storeReady: false,
  };
  const readiness = emailDeliveryReadiness({ environment: "development", outboundPaused: true,
    providerActivationAllowed: false, mailbox: status, binding: "production-only-paused", invitationOnlyConfigured: false });
  try {
    for (const actor of ["root", "content", "inbox", "settings"]) {
      for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        const errors: string[] = [], requests: string[] = [], mutations: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        const permissions = actor === "root" ? ["*"] : [`module:${actor === "settings" ? "communication_settings" : `communications_${actor}`}`];
        await context.route("**/*", route => {
          const p = new URL(route.request().url()).pathname;
          if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
          if (!p.startsWith("/api/")) return route.continue();
          requests.push(p);
          if (route.request().method() !== "GET") mutations.push(p);
          if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "synthetic-staff", fullName: "Staff fixture", userType: "admin",
            email: "fixture@example.test", roles: [{ role: "admin" }], activePlatformRole: actor, platformRoles: [actor], effectivePermissions: permissions } } });
          if (p === "/api/admin/email-inbox/status") return route.fulfill({ json: { ...status, ownerCanConfigure: actor === "root" } });
          if (p === "/api/admin/communication-readiness") return route.fulfill({ json: readiness });
          if (p === "/api/admin/communication-workspace") return route.fulfill({ json: {
            paths: EMAIL_DELIVERY_PATHS, templates: [], triggers: [],
            editorial: Object.fromEntries(editorialKeys.map(key => [key, defaultEditorial])),
            availability: { ready: false, reason: "outbound_paused" },
          } });
          if (p === "/api/admin/email-config") return route.fulfill({ json: { functionalEmailsEnabled: true, transactionalEmailsEnabled: false, marketingEmailsEnabled: false } });
          if (p === "/api/admin/service-readiness") return route.fulfill({ json: { outboundPaused: true, services: {} } });
          if (p === "/api/features") return route.fulfill({ json: { outboundPaused: true, features: {} } });
          if (p === "/api/admin/workspace-layout") return route.fulfill({ json: { layout: [] } });
          if (p === "/api/admin/email-stats") return route.fulfill({ json: { total: 0, sent: 0, pending: 0, failed: 0, delivered: 0, read: 0 } });
          if (p === "/api/admin/email-delivery-inventory") return route.fulfill({ status: 503, json: { message: "Synthetic unavailable" } });
          return route.fulfill({ json: [] });
        });
        const settings = actor === "settings";
        await page.goto(base + (settings ? "/admin/dashboard/communication-settings" : "/admin/dashboard/communications"));
        await page.getByRole("heading", { name: settings ? "Communications settings" : actor === "inbox" ? "Unified inbox" : "Messages, under control", exact: true }).first().waitFor();
        await page.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
        if (settings) {
          await page.getByRole("status").filter({ hasText: "Preview does not access tickets" }).waitFor();
          await page.getByRole("button", { name: "Save policy" }).waitFor();
          const summary = page.locator("summary").filter({ hasText: "Connection, mailbox" });
          await summary.focus();
          await page.keyboard.press("Enter");
          await page.getByText("does not query Gmail", { exact: false }).waitFor();
          // Match the owner's production screenshot: sender ready, no inbox read approval.
          await context.route("**/api/admin/email-inbox/status", route => route.fulfill({ json: {
            ...status, environment: "production", identityVerified: true, sendReady: true,
            sendEnabled: true, reason: "outgoing_sender_ready", ownerCanConfigure: false,
          } }));
          await page.reload();
          await page.getByText("Sending available", { exact: true }).waitFor();
          await page.getByText("Platform sender verified for sending; mailbox reading is not enabled.", { exact: true }).waitFor();
          await page.getByText("Sending: Available · Reading: Not enabled", { exact: true }).waitFor();
          assert.equal(await page.getByText("Pending / paused", { exact: true }).count(), 0);
          assert.equal(await page.getByText("This environment does not confirm an active binding.", { exact: true }).count(), 0);
          assert.equal(requests.some(p => /email-(templates|campaigns|logs|stats|senders|triggers)/.test(p)), false);
          assert.equal(requests.some(p => /email-inbox\/(?:tickets|staff|connections)/.test(p)), false);
        } else {
          assert.equal(await page.getByRole("tab", { name: "Connection", exact: true }).count(), 0);
          assert.equal(requests.includes("/api/admin/email-config"), false);
          assert.equal(requests.includes("/api/admin/service-readiness"), false);
          if (actor === "inbox") {
            await page.getByRole("heading", { name: "Unified inbox", exact: true }).first().waitFor();
            await page.getByText("Preview is inactive", { exact: true }).first().waitFor();
            assert.equal(await page.getByRole("link", { name: "Technical settings" }).count(), 0);
            assert.equal(requests.some(p => /email-(templates|campaigns|logs|stats|senders|triggers)/.test(p)), false);
          } else if (actor === "content") {
            assert.equal(await page.getByRole("heading", { name: "Unified inbox" }).count(), 0);
            assert.equal(requests.includes("/api/admin/email-inbox/status"), false);
          } else {
            const link = page.getByRole("link", { name: "Technical settings", exact: true }).first();
            await link.focus(); await page.keyboard.press("Enter");
            await page.getByRole("heading", { name: "Communications settings", exact: true }).waitFor();
          }
        }
        const overflow = await page.evaluate(() => {
          const elements = [];
          for (const element of document.querySelectorAll("main *")) {
            const rect = element.getBoundingClientRect();
            if (rect.right > innerWidth + 2 && rect.width > 0) elements.push({ tag: element.tagName, cls: element.className, text: element.textContent?.slice(0, 70), right: rect.right });
          }
          return { overflow: document.documentElement.scrollWidth > innerWidth + 2, elements: elements.slice(-12) };
        });
        assert.equal(overflow.overflow, false, `${actor} ${viewport.width} overflow ${JSON.stringify(overflow.elements)}`);
        assert.deepEqual(mutations, []);
        assert.deepEqual(errors, []);
        // Old connection URLs use the settings authority before the content guard.
        await page.goto(base + "/admin/dashboard/communications?tab=connection");
        if (actor === "root" || actor === "settings")
          await page.getByRole("heading", { name: "Communications settings", exact: true }).waitFor();
        else {
          // Current route recovery returns staff to their permitted module,
          // rather than exposing settings or rendering a dead-end denial.
          await page.getByRole("heading", { name: actor === "inbox" ? "Unified inbox" : "Messages, under control", exact: true }).first().waitFor();
          assert.equal(await page.getByRole("heading", { name: "Communications settings", exact: true }).count(), 0);
          assert.equal(requests.includes("/api/admin/email-config"), false);
        }
        await context.close();
      }
    }
  } finally {
    await browser.close(); await vite.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
