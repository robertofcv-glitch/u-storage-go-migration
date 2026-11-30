import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium, type Page } from "playwright";
import { sql } from "drizzle-orm";
import { getAccountDatabase, pool, closeAccountDatabase } from "./db";
import { registerCompanyRouter } from "./companyRouter";
import { registerAdminDeletionRouter } from "./adminDeletion/router";
import { AdminDeletionService } from "./adminDeletion/service";
import { initializeAdminDeletion } from "./adminDeletion/schema";

test("routed account lifecycle uses real discovery, relationship and guarded deletion services", { timeout: 240_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.SESSION_SECRET = "synthetic-browser-lifecycle";
  pool.options.options = "-c default_transaction_read_only=on";
  const db = getAccountDatabase();
  const dir = await mkdtemp(path.join(tmpdir(), "lifecycle-browser-"));
  const app = express(), server = createServer(app);
  const providerCalls: string[] = [];
  const service = new AdminDeletionService(async subject => { providerCalls.push(subject); return { deleted: true }; });
  await db.execute(sql.raw(await readFile("migrations/admin_deletion_operations.sql", "utf8")));
  await db.execute(sql`INSERT INTO users(id,email,full_name) VALUES ('root','root@example.test','Fixture Administrator'),
    ('owner','owner@example.test','Fixture Owner')`);
  await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email)
    VALUES ('synthetic-owner','owner','owner@example.test')`);
  await db.execute(sql`INSERT INTO admin_permissions(user_id,is_super_admin) VALUES ('root',true)`);
   await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES ('root','admin'),('root','super_admin')`);
  for (let i = 0; i < 25; i++) {
    const id = `person-${String(i).padStart(2, "0")}`;
    await db.execute(sql`INSERT INTO users(id,email,full_name) VALUES (${id},${`${id}@example.test`},${`Directory Person ${String(i).padStart(2, "0")}`})`);
    await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email) VALUES (${`mapped-${id}`},${id},${`${id}@example.test`})`);
  }
  await db.execute(sql`INSERT INTO companies(id,name,classification,owner_user_id) VALUES ('business','Lifecycle Business','client','owner')`);
  await db.execute(sql`INSERT INTO company_memberships(id,company_id,user_id,role,status) VALUES ('owner-member','business','owner','owner','active')`);
  await db.execute(sql`INSERT INTO company_memberships(id,company_id,invited_email,role,status)
    VALUES ('pending-member','business','person-20@example.test','admin','invited')`);
  await db.execute(sql`INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode,user_id,company_id,is_partial)
    VALUES ('quote','LIFECYCLE-001','Origin','Destination','medium','general_move','person-24','business',false)`);
   for (const migration of ["0017_quote_commercial_foundation.sql", "0076_retained_quote_references.sql"])
     await db.execute(sql.raw(await readFile(`migrations/${migration}`, "utf8")));
  await initializeAdminDeletion();
  app.use(express.json());
  // Only authentication is synthetic. Every lifecycle route below is real.
   app.use((req: any, _res, next) => { req.clerkLocalUserId = "root"; req.session = { activePlatformRole: "super_admin" }; next(); });
  app.get("/__fixture/provider-session", (_req, res) => res.json({ isLoaded: true, isSignedIn: true, sessionId: "synthetic-lifecycle" }));
  app.get("/api/impersonate/current", (_req, res) => res.json({ isImpersonated: false, user: {
    id: "root", fullName: "Fixture Administrator", activePlatformRole: "super_admin", platformRoles: ["super_admin"], effectivePermissions: ["*"],
  } }));
  app.get("/api/staff-access/reviewer", (_req, res) => res.json({ canReview: false }));
  app.get(["/api/admin/platform-roles", "/api/admin/access-requests", "/api/admin/platform-invitations"], (_req, res) => res.json({ roles: [], requests: [], invitations: [] }));
  app.get("/api/admin/users/:id", async (req, res) => {
    const result = await db.execute(sql`SELECT id,email,full_name AS "fullName",is_active AS "isActive",created_at AS "createdAt",user_type AS "userType" FROM users WHERE id=${req.params.id}`);
    if (!result.rows[0]) return res.status(404).json({});
    res.json({ user: result.rows[0] });
  });
  app.get("/api/admin/users/:id/roles", (_req, res) => res.json({ roles: [], platformRoles: [], effectivePermissions: [] }));
  app.get(["/api/admin/users/:id/quotes", "/api/admin/users/:id/addresses", "/api/admin/users/:id/activity", "/api/admin/users/:id/ratings", "/api/admin/workspace-layout"], (_req, res) =>
    res.json({ quotes: [], addresses: [], logs: [], receivedRatings: [], givenRatings: [], layout: [] }));
  app.use("/api", registerAdminDeletionRouter(service));
  app.use("/api", registerCompanyRouter());
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(dir, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    plugins: [{
      name: "lifecycle-layout", enforce: "pre",
      resolveId(source) { if (source === "@/components/layout/DashboardLayout") return "\0lifecycle-layout"; },
      load(id) { if (id === "\0lifecycle-layout" || id.includes("/components/layout/DashboardLayout.")) return "export function DashboardLayout({children}) { return children; }"; },
    }],
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard\/.*/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/accountLifecycleBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  app.use((error: any, _req: any, res: any, _next: any) => res.status(500).json({ code: error.code || "FIXTURE_FAILED" }));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage(), errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const companyUrl = `${base}/admin/dashboard/companies/business`;
  const deleteRecord = async (p: Page, name: string) => {
    await p.getByRole("button", { name: `Permanently delete ${name}`, exact: true }).click();
    const dialog = p.getByRole("dialog");
    await dialog.getByLabel("Reason required for the audit record").fill("Disposable browser lifecycle test");
    const confirmation = await dialog.locator("label").filter({ hasText: "Type DELETE" }).innerText();
    await dialog.locator('input[id^="delete-confirm"]').fill(confirmation.replace(/^Type /, "").replace(/ to confirm$/, ""));
    await dialog.getByRole("button", { name: "Delete permanently", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  };
  try {
    await page.goto(companyUrl);
    const picker = page.getByRole("combobox", { name: "Search registered account or type a new email" });
    await picker.click();
    await page.getByRole("button", { name: "Load more accounts" }).click();
    await page.getByRole("listbox").getByRole("option", { name: /Directory Person 24/ }).click();
    await page.getByRole("button", { name: "Add access", exact: true }).click();
    await page.getByText("Access added. The account is now an active member.").waitFor();
    assert.equal((await db.execute(sql`SELECT count(*) n FROM company_memberships WHERE user_id='person-24'`)).rows[0].n, "1");
    await picker.fill("Directory Person 24");
    const existing = page.getByRole("listbox").getByRole("option", { name: /Directory Person 24/ });
    await existing.waitFor();
    assert.equal(await existing.isDisabled(), true);
    await picker.fill("person-20@example.test");
    const pending = page.getByRole("listbox").getByRole("option", { name: /Directory Person 20.*Pending invitation/ });
    await pending.waitFor();
    assert.equal(await pending.isDisabled(), true);
    const choices = page.getByRole("combobox", { name: "Existing user", exact: true });
    await selectPlatformOption(choices, "person-23");
    await selectPlatformOption(page.getByRole("combobox", { name: "Company role", exact: true }), "admin");
    const previewResponse = page.waitForResponse(r => r.url().endsWith("/relationships/preview"));
    await page.getByRole("button", { name: "Preview change", exact: true }).click();
    assert.equal((await previewResponse).status(), 200);
    await page.getByRole("button", { name: "Review and confirm", exact: true }).click();
    await page.getByRole("button", { name: "Confirm change", exact: true }).click();
    await page.getByText("Relationship updated", { exact: true }).waitFor();
    assert.equal((await db.execute(sql`SELECT role FROM company_memberships WHERE user_id='person-23'`)).rows[0].role, "admin");
    // Another tab deletes a selected account using the actual guarded service.
    await picker.fill("person-22@example.test");
    await page.getByRole("listbox").getByRole("option", { name: /Directory Person 22/ }).click();
    const other = await context.newPage();
    await other.goto(`${base}/admin/dashboard/users/person-22`);
    await deleteRecord(other, "user");
    await page.getByRole("button", { name: "Add access", exact: true }).waitFor({ state: "hidden" });
    assert.deepEqual(providerCalls, ["mapped-person-22"]);
    await other.close();
    await page.goto(companyUrl);
    await page.getByRole("button", { name: "Permanently delete company", exact: true }).click();
    const dependency = page.getByRole("dialog").getByRole("link", { name: /LIFECYCLE-001/ }).first();
    await dependency.click();
    await deleteRecord(page, "quote");
    assert.equal((await db.execute(sql`SELECT count(*) n FROM quotes WHERE id='quote'`)).rows[0].n, "0");
    await page.goto(companyUrl);
    await deleteRecord(page, "company");
    assert.equal((await db.execute(sql`SELECT count(*) n FROM companies WHERE id='business'`)).rows[0].n, "0");
    assert.equal((await db.execute(sql`SELECT count(*) n FROM users WHERE id IN ('owner','person-23','person-24')`)).rows[0].n, "3");
    await page.goto(`${base}/admin/dashboard/users/person-24`);
    await deleteRecord(page, "user");
    assert.deepEqual(providerCalls, ["mapped-person-22", "mapped-person-24"]);
    // Blank historical names and both operational classifications use the same
    // guarded routed deletion; deleting a business never removes its owner.
    for (const classification of ["partner", "both"]) {
      await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name)
        VALUES (${classification},'owner','  ')`);
      await db.execute(sql`INSERT INTO companies(id,name,classification,owner_user_id,mover_profile_id)
        VALUES (${classification},'  ',${classification},'owner',${classification})`);
      await page.goto(`${base}/admin/dashboard/companies/${classification}`);
      await deleteRecord(page, "company");
      assert.equal((await db.execute(sql`SELECT count(*) n FROM mover_profiles WHERE id=${classification}`)).rows[0].n, "0");
      assert.equal((await db.execute(sql`SELECT count(*) n FROM users WHERE id='owner'`)).rows[0].n, "1");
    }
    assert.equal(errors.length, 0, errors.join("\n"));
  } catch (error) {
    console.error({ browserErrors: errors, text: (await page.locator("body").innerText()).slice(-3000) });
    throw error;
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await service.close(); await closeAccountDatabase(); await pool.end();
    await rm(dir, { recursive: true, force: true });
  }
});
