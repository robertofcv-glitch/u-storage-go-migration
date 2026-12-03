import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { DEFAULT_CONTESTS, type Participant, type ContestView } from "@shared/contest";
import { calculateContest } from "./services/contestCalculation";

test("both account editors refresh scoped live names without clearing contest drafts or frozen caches", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "contest-names-browser-"));
  const app = express(), server = createServer(app);
  const entry = path.resolve("server/testSupport/contestAccountNamesBrowser.tsx");
  const vite = await (await import("vite")).createServer({
    configFile: false, cacheDir: path.join(directory, "cache"), publicDir: path.resolve("client/public"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default(), {
      name: "fixture-layout", enforce: "pre",
      resolveId(source) { if (source === "@/components/layout/DashboardLayout") return "\0fixture-layout"; },
      load(id) { if (id === "\0fixture-layout") return "export function DashboardLayout({children}) { return children; }"; },
    }],
    css: { postcss: { plugins: [] } }, optimizeDeps: { entries: [entry] },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") },
      { find: "@", replacement: path.resolve("client/src") }, { find: "@shared", replacement: path.resolve("shared") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard\/.*/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${entry}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const page = await browser.newPage();
  page.setDefaultTimeout(25000);
  let firstName = "Edgar Valentin", lastName = "Rueda Sarabia", reads = 0;
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "names-session" } });
    if (!p.startsWith("/api/")) return url.origin === base ? route.continue() : route.abort();
    const account = { id: "person", firstName, lastName, fullName: `${firstName} ${lastName}`,
      email: "fixture@names.test", isActive: true, createdAt: "2026-11-01", platformRoles: ["commercial"] };
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "admin",
      fullName: "Fixture Admin", activePlatformRole: "super_admin", platformRoles: ["super_admin"], effectivePermissions: ["*"] } } });
    if (p === "/api/admin/users/person" && route.request().method() === "PATCH") {
      ({ firstName, lastName } = route.request().postDataJSON());
      return route.fulfill({ json: { success: true, user: { ...account, firstName, lastName, fullName: `${firstName} ${lastName}` } } });
    }
    if (p === "/api/admin/admins/person") return route.fulfill({ json: { admin: account } });
    if (p === "/api/admin/users/person") return route.fulfill({ json: { user: account } });
    if (p === "/api/admin/contests") {
      reads++;
      const participant: Participant = { id: "person", userId: "person", email: account.email, name: account.fullName,
        contestId: "branches", teamKey: "branch-6", teamName: "Anzures - Polanco", kind: "competitor", matchStatus: "matched" };
      const report = calculateContest({ contests: DEFAULT_CONTESTS, participants: [participant], leads: [], overrides: [],
        asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
      const view: ContestView = { schemaReady: true, initialized: true, canManage: true, canInitialize: false, viewerId: "admin",
        report, snapshots: [], selectedSnapshotId: null, unmatched: [], unassigned: [] };
      return route.fulfill({ json: view });
    }
    return route.fulfill({ json: {} });
  });
  try {
    for (const editor of ["admins", "users"]) {
      firstName = "Edgar Valentin"; lastName = "Rueda Sarabia";
      await page.goto(`${base}/admin/dashboard/${editor}/person`);
      const live = page.getByRole("region", { name: "Live contest", exact: true });
      await live.getByText("Edgar Valentin Rueda Sarabia", { exact: true }).waitFor();
      const leaderboard = page.getByRole("region", { name: "Live leaderboard", exact: true });
      await leaderboard.getByRole("button", { name: "Individual", exact: true }).click();
      await leaderboard.getByText("Edgar Valentin Rueda Sarabia", { exact: true }).waitFor();
      await page.evaluate(() => (window as any).seedFrozenContestCache());
      const draft = live.getByLabel("Mínimo de leads", { exact: true }).first();
      await draft.fill("17");
      const cacheBefore = await page.evaluate(() => (window as any).contestCache().map((q: any) => q.key));
      await page.getByTestId(editor === "admins" ? "button-edit-admin" : "button-edit-user").click();
      await page.getByTestId("input-firstname").fill("Pablo");
      await page.getByTestId("input-lastname").fill("Cárdenas Castro");
      const before = reads;
      await page.getByTestId(editor === "admins" ? "button-save-admin" : "button-save-user").click();
      await live.getByText("Pablo Cárdenas Castro", { exact: true }).waitFor();
      await leaderboard.getByText("Pablo Cárdenas Castro", { exact: true }).waitFor();
      assert.ok(reads > before);
      assert.equal(await draft.inputValue(), "17", "live refresh preserves unsaved contest settings");
      const cacheAfter = await page.evaluate(() => (window as any).contestCache());
      assert.deepEqual(cacheAfter.filter((q: any) => q.key[0] === "/api/admin/contests").map((q: any) => q.key),
        cacheBefore.filter((key: any) => key[0] === "/api/admin/contests"), "identity scopes do not change");
      const frozenEntries = cacheAfter.filter((q: any) => ["photo", "email-photo"].includes(q.key[2]) && q.key[3] === "old");
      assert.equal(frozenEntries.length, 2);
      for (const frozen of frozenEntries) {
        assert.equal(frozen.invalidated, false);
        assert.equal(frozen.data.name, "Frozen Edgar");
      }
      await page.reload();
      await live.getByText("Pablo Cárdenas Castro", { exact: true }).waitFor();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
