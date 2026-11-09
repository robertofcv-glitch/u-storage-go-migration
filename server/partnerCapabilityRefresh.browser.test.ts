import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("open Mover capabilities refresh without profile saves and retire drafts on permissions, activation and identity changes", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "partner-capability-refresh-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "cache"),
    plugins: [{ name: "synthetic-partner-identity", enforce: "pre",
      resolveId(source) {
        if (source === "@/hooks/useAuth" || /\/hooks\/useAuth(?:\.tsx?)?$/.test(source))
          return "\0synthetic-partner-identity";
      },
      load(id) {
        if (id !== "\0synthetic-partner-identity") return;
        return `import {useSyncExternalStore} from "react";
          let state={sessionId:"synthetic-session",queryKey:["synthetic-identity"],data:{user:{id:"synthetic-owner",activePlatformRole:"mover"},isImpersonated:false}};
          const listeners=new Set();
          window.changeIdentity=()=>{state={...state,sessionId:"new-session",data:{...state.data,user:{id:"other-user",activePlatformRole:"mover"}}};listeners.forEach(fn=>fn())};
          export const useCurrentIdentity=()=>useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>state);`;
      },
    }, (await import("@vitejs/plugin-react")).default()],
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.use(async (req, res, next) => {
    if (!req.headers.accept?.includes("text/html")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/partnerCapabilityRefreshBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => console.error("Capability fixture:", error.message));
    let status = "active", override = false, method = "direct and bidding", permission = true, denied = false;
    let companyReads = 0, workReads = 0, writes = 0;
    await page.route("**/api/**", async route => {
      const request = route.request(), url = new URL(request.url());
      if (request.method() !== "GET") { writes++; return route.fulfill({ status: 500 }); }
      const membership = { id: "synthetic-member", role: "owner", status: "active" };
      const company = { id: "synthetic-company", companyName: "", partnerStatus: status,
        onboardingComplete: false, operatingToolsOverride: override };
      const permissions = permission ? ["company:read", "fleet:manage"] : ["company:read"];
      if (url.pathname === "/api/partner/companies") {
        companyReads++;
        return route.fulfill({ json: { activeCompanyId: company.id, companies: denied ? [] : [{ company, membership, permissions }] } });
      }
      if (url.pathname === "/api/partner/company") return route.fulfill({ json: { company, membership, permissions } });
      if (url.pathname === "/api/partner/work") { workReads++; return route.fulfill({ json: { method } }); }
      return route.fulfill({ status: 404 });
    });
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}/mover/dashboard/fleet?partnerCompany=synthetic-company`);
    await page.getByText("Can edit: false", { exact: true }).waitFor();
    await page.getByText("Method: direct and bidding", { exact: true }).waitFor();
    await page.getByLabel("Unsaved draft").fill("old activation draft");
    const refresh = async () => {
      const before = companyReads;
      await Promise.all([
        page.waitForResponse(r => r.url().includes("/api/partner/companies") && r.ok()),
        page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))),
      ]);
      assert.ok(companyReads > before);
    };
    override = true;
    await refresh();
    await page.getByText("Can edit: true", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Unsaved draft").inputValue(), "");
    await page.getByLabel("Unsaved draft").fill("keep ordinary draft");
    const beforeWork = workReads;
    method = "bidding only";
    await refresh();
    await page.getByText("Method: bidding only", { exact: true }).waitFor();
    assert.ok(workReads > beforeWork);
    assert.equal(await page.getByLabel("Unsaved draft").inputValue(), "keep ordinary draft");
    permission = false;
    await refresh();
    await page.getByText("Can edit: false", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Unsaved draft").inputValue(), "");
    await page.getByLabel("Unsaved draft").fill("retire on identity");
    denied = true;
    await page.evaluate(() => (window as any).changeIdentity());
    await page.getByText("No authorized company", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Unsaved draft").count(), 0);
    assert.equal(writes, 0, "refresh never saves a profile, activates a company or changes participation");
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
