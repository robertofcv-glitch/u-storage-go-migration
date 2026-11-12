import { selectPlatformOption, capturePlatformOptions } from "./testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("organization workspace renders navigation, creation, two-way membership changes and protected staff", { timeout: 180_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "organization-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(dir, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    plugins: [{
      name: "organization-isolated-layout", enforce: "pre",
      resolveId(source) { if (source === "@/components/layout/DashboardLayout") return "\0organization-layout"; },
      load(id) { if (id === "\0organization-layout" || id.includes("/components/layout/DashboardLayout.")) return "export function DashboardLayout({children}) { return children; }"; },
    }],
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard\/.*/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/organizationManagementBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const owner = { id: "owner", fullName: "Ana Account Owner", email: "ana@example.test", isActive: true };
  const person = { id: "person", fullName: "Patricia Multiple Profiles", email: "patricia@example.test", isActive: true,
    createdAt: "2026-10-01T12:00:00Z", lastActiveAt: "2026-11-02T18:45:00Z", userType: "client", preferredLanguage: "es", clientAccessState: "verified" };
  const companies: any[] = Array.from({ length: 15 }, (_, i) => ({
    id: `company-${i}`, name: `Company ${String(i).padStart(2, "0")}`, classification: i === 0 ? "both" : "client",
    ownerUserId: owner.id, owner, status: "active", isActive: true, memberCount: 2,
  }));
  const member: any = { id: "member", companyId: "company-0", userId: person.id, role: "operative", status: "active" };
  const colleague = { id: "colleague", fullName: "Colleague Existing Account", email: "colleague@example.test", isActive: true, profiles: ["client"], status: "active", memberships: [] };
  const added: any[] = [];
  const pending: any[] = [];
  let superadmin = true, mutationFailure = false;
  const directGrants = new Set<string>();
  const protectedReads: string[] = [], writes: any[] = [], errors: string[] = [];
  const memberships = () => [{ membership: { id: "owner-member", companyId: "company-0", userId: owner.id, role: "owner", status: "active" }, user: owner },
    { membership: member, user: person }, ...added.filter(row => row.companyId === "company-0").map(row => ({ membership: row, user: colleague })),
    ...pending.map(membership => ({ membership, user: null }))];
  const personMemberships = () => [{ membership: member, company: companies[0] },
    ...added.filter(row => row.userId === person.id).map(row => ({ membership: row, company: companies.find(c => c.id === row.companyId) }))];
  await context.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname, method = route.request().method();
    const send = (json: unknown, status = 200) => route.fulfill({ status, json });
    if (p.endsWith("/member-options")) return send({ users: [],
      emailExists: url.searchParams.get("q") === "pending@example.test",
      canInviteEmail: true,
      emailStatus: url.searchParams.get("q") === "pending@example.test" ? "registration_required" : "new",
    });
    if (p === "/__fixture/provider-session") return send({ isLoaded: true, isSignedIn: true, sessionId: "synthetic-organization-session" });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/impersonate/current") return send({ user: { id: "admin", fullName: "Synthetic Operator",
      activePlatformRole: superadmin ? "super_admin" : "directory", platformRoles: [superadmin ? "super_admin" : "directory"],
      effectivePermissions: superadmin ? ["*"] : ["module:users"], roles: [{ role: "admin", isActive: true }] }, isImpersonated: false });
    if (p === "/api/staff-access/reviewer") return send({ canReview: superadmin, roles: [{ slug: "operations", name: "Operations" }] });
    if (p === "/api/admin/internal-access/accounts") return send({ accounts: [colleague] });
    if (p.startsWith("/api/admin/internal-access/accounts/")) {
      const account = p.endsWith("/person") ? person : colleague;
      return send({ account, state: directGrants.has(account.id) ? "staff" : "nonstaff",
        eligible: !directGrants.has(account.id), reason: null,
        roles: [{ slug: "operations", name: "Operations" }], assignedRoles: directGrants.has(account.id) ? ["operations"] : [] });
    }
    if (p === "/api/admin/internal-access/grants" && method === "POST") {
      const body = route.request().postDataJSON(); writes.push(body);
      if (mutationFailure) return send({ code: "INTERNAL_ACCESS_UNAVAILABLE" }, 503);
      directGrants.add(body.targetUserId);
      return send({ granted: true, roleSlug: body.roleSlug });
    }
    if (["/api/admin/access-requests", "/api/admin/admins", "/api/admin/platform-invitations", "/api/admin/platform-roles"].includes(p)) {
      protectedReads.push(p);
      if (p.endsWith("access-requests")) return send({ requests: [{ id: "application", fullName: "Pending applicant", email: "staff@example.test", status: "pending", createdAt: "2026-10-01T12:00:00Z" }] });
      if (p.endsWith("platform-invitations")) return send({ invitations: [], roles: [], delivery: { ready: false } });
      if (p.endsWith("platform-roles")) return send({ roles: [{ slug: "operations", name: "Operations", isActive: true, modules: [] }] });
      return send({ admins: [{ ...owner, platformRoles: ["operations"], activePlatformRole: "operations" }] });
    }
    if (p === "/api/admin/deletion-capabilities") return send({ canDelete: false, reason: "forbidden" });
    if (p === "/api/admin/organization/mover-owners") return send({ users: [owner, person, colleague] });
    if (p === "/api/admin/organization/companies") return send({ organizations: companies });
    if (p === "/api/admin/organization/users") return send({ users: [{ ...person, profiles: ["client", "mover", ...(directGrants.has(person.id) ? ["admin"] : [])], status: "active", platformRoles: directGrants.has(person.id) ? ["operations"] : [], memberships: personMemberships() }, { ...colleague, profiles: ["client", ...(directGrants.has(colleague.id) ? ["admin"] : [])], platformRoles: directGrants.has(colleague.id) ? ["operations"] : [] },
      { id: "review-contact", fullName: "Synthetic Review Contact", email: null, intakeEmail: person.email, clientAccessState: "review", profiles: ["client"], status: "active", memberships: [] },
      { id: "unclaimed-contact", fullName: "Synthetic Unclaimed Contact", email: "reserved@example.test", intakeEmail: "reserved@example.test", clientAccessState: "unclaimed", profiles: ["client"], status: "active", memberships: [] },
      { id: "legacy-email-conflict", fullName: "Synthetic Legacy Conflict", email: ` ${person.email} `, clientAccessState: "review", accountEmailConflict: true, profiles: ["client"], status: "active", memberships: [] },
      { id: "legacy-international", fullName: "Synthetic International Account", email: "É@example.test", clientAccessState: "verified", accountEmailUnsupported: true, profiles: ["client"], status: "active", memberships: [] },
    ] });
    if (p === "/api/admin/organization/reconciliation") return send({ parity: "ok", ownerConflicts: [{ companyId: "company-0", userId: "person", reason: "Review owner mapping" }] });
    if (p === "/api/admin/companies" && method === "POST") {
      const body = route.request().postDataJSON(); writes.push(body);
      const created = { id: `new-${body.classification}`, ...body, owner, isActive: true, status: "active", memberCount: 1 };
      companies.push(created); return send(created, 201);
    }
    if (p === "/api/admin/companies/company-0") {
      if (method === "PATCH") { const body = route.request().postDataJSON(); writes.push(body); Object.assign(companies[0], body); }
      return send({ company: companies[0], memberships: memberships() });
    }
    if (p === "/api/admin/companies/company-0/invitation-personnel") return send({
      personnel: [{ id: "reviewed-driver", name: "Reviewed Individual Driver", role: "driver" }],
    });
    if (p === "/api/admin/companies/company-0/memberships" && method === "POST") {
      const body = route.request().postDataJSON(); writes.push(body);
      if (mutationFailure) return send({ message: "SQL private payload" }, 500);
      const membership = { id: "pending-member", companyId: "company-0", userId: null, invitedEmail: body.email, role: body.role, status: "invited" };
      pending.push(membership); return send({ membership, inviteToken: "synthetic-company-link",
        invitationPath: `${["admin", "operative"].includes(body.role) ? "/mover/invitations/" : "/accept-company-invitation/"}synthetic-company-link` }, 201);
    }
    if (p.startsWith("/api/admin/organization/relationships/")) {
      const body = route.request().postDataJSON(), change = body.change;
      writes.push(change);
      if (p.endsWith("/preview")) return send({
        operation: change.operation, fingerprint: "synthetic-preview", readOnly: true,
        user: change.userId === person.id ? person : colleague,
        source: { id: change.companyId, name: companies.find(c => c.id === change.companyId)?.name },
        destination: { id: change.companyId, name: companies.find(c => c.id === change.companyId)?.name },
        membershipId: change.membershipId || null, warnings: ["No historical data is moved."],
      });
      if (change.operation === "add") added.push({ id: `added-${added.length}`, companyId: change.companyId, userId: change.userId, role: change.role, status: "active" });
      else added.splice(added.findIndex(row => row.id === change.membershipId), 1);
      return send({ success: true });
    }
    if (p.endsWith("/impact-preview")) return send({ affectedUsers: 2, affectedQuotes: 3 });
    if (/\/memberships\/member$/.test(p) && method === "PATCH") {
      const body = route.request().postDataJSON(); writes.push(body);
      if (mutationFailure) return send({ message: "SQL private payload" }, 500);
      Object.assign(member, body); return send(member);
    }
    if (p === "/api/admin/users/person") {
      if (method === "PATCH") {
        const body = route.request().postDataJSON(); writes.push(body);
        if (mutationFailure) return send({ message: "No se pudo actualizar la cuenta. Reintenta." }, 500);
        Object.assign(person, body, body.firstName ? { fullName: `${body.firstName} ${body.lastName}` } : {});
      }
      return send({ user: person });
    }
    if (p === "/api/admin/users/person/roles") return send({ roles: [{ role: "client", isActive: true }, { role: "mover", isActive: true }, ...(directGrants.has(person.id) ? [{ role: "admin", isActive: true }] : [])], platformRoles: directGrants.has(person.id) ? [{ slug: "operations", name: "Operations", isActive: true, modules: ["module:quotes"] }] : [], effectivePermissions: [] });
    if (p === "/api/admin/users/person/memberships") return send({ memberships: personMemberships() });
    if (p.endsWith("/quotes")) return send({ quotes: [] });
    if (p.endsWith("/addresses")) return send({ addresses: [] });
    if (p.endsWith("/activity")) return send({ logs: [] });
    if (p.endsWith("/ratings")) return send({ receivedRatings: [], givenRatings: [] });
    if (p === "/api/admin/workspace-layout") return send({ layout: [] });
    return send({});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on("pageerror", error => errors.push(error.message));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const visit = (suffix = "") => page.goto(`${base}/admin/dashboard/usuarios${suffix}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  const confirmRelationship = async () => {
    await page.getByRole("button", { name: "Preview change", exact: true }).click();
    await page.getByRole("button", { name: "Review and confirm", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm change", exact: true }).click();
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });
  };
  try {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await visit();
    await page.getByRole("tab", { name: /Companies/ }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Staff access applications" }).count(), 0);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    assert.ok(page.url().includes("cpage=2"));
    await page.getByRole("tab", { name: "Companies", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    await page.getByRole("tab", { name: "Users", exact: true, selected: true }).waitFor();
    await page.getByRole("link", { name: new RegExp(person.fullName) }).waitFor();
    const registeredRow = page.locator("article").filter({ hasText: person.fullName });
    assert.equal(await registeredRow.count(), 1);
    await registeredRow.getByText("Last activity", { exact: true }).waitFor();
    assert.deepEqual(await registeredRow.locator("time").evaluateAll(nodes => nodes.map(node => node.getAttribute("datetime"))),
      [person.createdAt, person.lastActiveAt].map(value => new Date(value).toISOString()));
    assert.ok((await registeredRow.innerText()).includes("12:45"));
    await registeredRow.getByText("America/Mexico_City", { exact: true }).waitFor();
    await page.getByText("Latest recorded activity; this is not live online status or a complete browsing history.", { exact: true }).waitFor();
    await page.locator("article").filter({ hasText: colleague.fullName }).getByText("No activity recorded", { exact: true }).waitFor();
    await mkdir("generated-artifacts/organization", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/organization/activity-desktop.jpg", animations: "disabled" });
    await registeredRow.getByText("Registered account", { exact: true }).waitFor();
    await registeredRow.getByText("Client", { exact: true }).waitFor();
    const reviewRow = page.locator("article").filter({ hasText: "Synthetic Review Contact" });
    await reviewRow.getByText("Review-required profile", { exact: true }).waitFor();
    await reviewRow.getByText("Account email unavailable", { exact: true }).waitFor();
    assert.ok((await reviewRow.innerText()).includes(`Intake contact (does not verify account): ${person.email}`));
    const unclaimedRow = page.locator("article").filter({ hasText: "Synthetic Unclaimed Contact" });
    await unclaimedRow.getByText("Unclaimed contact", { exact: true }).waitFor();
    await unclaimedRow.getByText("Reserved email (unverified): reserved@example.test", { exact: true }).waitFor();
    await page.getByText("Account email conflict · review required", { exact: true }).waitFor();
    await page.getByText("Unsupported account email · review required", { exact: true }).waitFor();
    // Searching a shared contact address retains all distinct local IDs.
    await page.getByRole("textbox", { name: "Search", exact: true }).fill(person.email);
    await reviewRow.waitFor();
    assert.equal(await page.locator("article").count(), 3);
    await page.getByRole("textbox", { name: "Search", exact: true }).fill("Patricia");
    await page.getByRole("tab", { name: "Companies", exact: true }).click();
    assert.ok(page.url().includes("cpage=2"), "company page survives switching tabs");
    assert.equal(await page.getByRole("textbox", { name: "Search", exact: true }).inputValue(), "", "person search never filters companies");
    await page.goBack();
    await page.getByRole("tab", { name: "Users", exact: true, selected: true }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Search", exact: true }).inputValue(), "Patricia");
    await page.goForward();
    await page.getByRole("tab", { name: "Companies", exact: true, selected: true }).waitFor();
    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await page.getByRole("link", { name: "Company 00", exact: true }).click();
    await page.getByText("Members & access", { exact: true }).waitFor();
    await page.goBack();
    await page.getByRole("link", { name: "Company 00", exact: true }).waitFor();
    await page.goForward();
    await page.getByText("Members & access", { exact: true }).waitFor();
    await selectPlatformOption(page.getByLabel("Member role", { exact: true }), "admin");
    await selectPlatformOption(page.getByLabel("Member role", { exact: true }), "operative");
    await page.getByRole("button", { name: "Suspend access", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm suspension", exact: true }).click();
    await page.getByRole("button", { name: "Reactivate access", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm reactivation", exact: true }).click();
    await capturePlatformOptions(page.getByLabel("Existing user", { exact: true }), "organization-existing-user-en");
    await selectPlatformOption(page.getByLabel("Existing user", { exact: true }), colleague.id);
    await confirmRelationship();
    await page.getByRole("link", { name: /Colleague Existing Account/ }).waitFor();
    await selectPlatformOption(page.getByLabel("Operation", { exact: true }), "remove");
    await selectPlatformOption(page.getByLabel("Existing relationship", { exact: true }), "added-0");
    await confirmRelationship();
    mutationFailure = true;
    await page.getByRole("combobox", { name: "Search registered account or type a new email" }).fill("pending@example.test");
    await page.getByRole("option", { name: "Invite pending@example.test to register or accept", exact: true }).waitFor();
    await selectPlatformOption(page.getByLabel("Invitation role", { exact: true }), "operative");
    assert.equal(await page.getByRole("button", { name: "Send invitation", exact: true }).isDisabled(), true);
    await selectPlatformOption(page.getByLabel("Reviewed individual", { exact: true }), "reviewed-driver");
    await page.getByRole("button", { name: "Send invitation", exact: true }).click();
    await page.getByText("Access action failed", { exact: true }).waitFor();
    assert.equal(await page.getByRole("combobox", { name: "Search registered account or type a new email" }).inputValue(), "pending@example.test");
    assert.ok(!(await page.locator("body").innerText()).includes("SQL private payload"));
    mutationFailure = false;
    await page.getByRole("button", { name: "Send invitation", exact: true }).click();
    await page.getByLabel("Invitation link", { exact: true }).waitFor();
    assert.ok((await page.getByLabel("Invitation link", { exact: true }).inputValue()).endsWith("/mover/invitations/synthetic-company-link"));
    assert.ok(writes.some(write => write.role === "operative" && write.personnelId === "reviewed-driver"));
    assert.ok((await page.locator("body").innerText()).includes("pending@example.test"));
    await page.getByRole("button", { name: "Suspend company", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm suspension", exact: true }).click();
    await page.getByRole("button", { name: "Reactivate company", exact: true }).waitFor();
    await page.getByRole("button", { name: "Back to organizations", exact: true }).click();
    await page.getByRole("tab", { name: "Users", exact: true }).click();
    await page.getByRole("link", { name: /Patricia Multiple Profiles/ }).click();
    await page.getByTestId("card-user-identity-summary").waitFor();
    const detailDates = page.getByTestId("user-activity-dates");
    await detailDates.getByText("Last activity", { exact: true }).waitFor();
    assert.ok((await detailDates.innerText()).includes("12:45"));
    await page.getByTestId("button-edit-user").click();
    await page.getByTestId("input-firstname").fill("Ana María");
    await page.getByTestId("input-lastname").fill("De la Cruz García");
    mutationFailure = true;
    await page.getByTestId("button-save-user").click();
    await page.getByText("No se pudo actualizar la cuenta. Reintenta.", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("input-firstname").inputValue(), "Ana María");
    assert.equal(await page.getByTestId("input-lastname").inputValue(), "De la Cruz García");
    mutationFailure = false;
    await page.getByTestId("button-save-user").click();
    await page.getByTestId("button-edit-user").waitFor();
    const nameSave = writes.find(body => body.firstName === "Ana María");
    assert.equal(nameSave.lastName, "De la Cruz García");
    assert.equal(nameSave.isActive, undefined, "a profile edit never submits lifecycle state");
    await page.reload();
    await page.getByTestId("button-edit-user").click();
    assert.equal(await page.getByTestId("input-firstname").inputValue(), "Ana María");
    assert.equal(await page.getByTestId("input-lastname").inputValue(), "De la Cruz García");
    await page.getByTestId("button-save-user").click();
    await page.getByTestId("button-edit-user").waitFor();
    await page.getByRole("tab", { name: "Company memberships", exact: true }).click();
    const userRole = page.getByLabel(/Membership role|Member role/, { exact: true });
    assert.equal(await userRole.count(), 1);
    await selectPlatformOption(userRole, "admin");
    await selectPlatformOption(page.getByLabel("Destination company", { exact: true }), "company-1");
    await confirmRelationship();
    await page.getByRole("link", { name: "Company 01", exact: true }).waitFor();
    await page.getByTestId("button-user-lifecycle").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm suspension", exact: true }).click();
    await page.getByRole("button", { name: "Reactivate account", exact: true }).waitFor();
    assert.equal(personMemberships().length, 2, "account suspension preserves company relationships");
    await page.getByTestId("button-user-lifecycle").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm reactivation", exact: true }).click();
    assert.ok(!(await page.locator("body").innerText()).includes("SQL private payload"));
    await page.getByRole("tab", { name: "Internal access", exact: true }).click();
    assert.equal(await page.getByText("This account has a legacy administrative record", { exact: false }).count(), 0);
    await selectPlatformOption(page.getByLabel("Platform role", { exact: true }), "operations");
    await page.getByRole("button", { name: "Review assignment", exact: true }).click();
    const personGrant = page.getByRole("dialog");
    assert.ok((await personGrant.innerText()).includes(person.email));
    assert.ok((await personGrant.innerText()).includes(person.fullName));
    await personGrant.getByRole("button", { name: "Assign role now", exact: true }).click();
    await page.getByText("This account already has internal access:", { exact: false }).waitFor();
    assert.ok(directGrants.has(person.id));
    await visit("?tab=companies");
    for (const type of ["client", "partner"]) {
      await page.getByRole("button", { name: type === "client" ? "Create client" : "Create Mover", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Company name", { exact: true }).fill(`New ${type} business`);
      await dialog.getByRole("combobox", { name: "Owner", exact: true }).click();
      await page.getByRole("option", { name: /Ana Account Owner/ }).click();
      await dialog.getByRole("button", { name: type === "client" ? "Create client" : "Create Mover", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.ok(writes.some(write => write.classification === type && write.ownerUserId === "owner"));
    }
    await page.getByRole("tab", { name: /Administration/ }).click();
    await page.getByText("Staff access applications", { exact: false }).waitFor();
    await page.getByLabel("Search existing account", { exact: true }).fill("colleague");
    await page.getByRole("option", { name: /Colleague Existing Account/ }).click();
    await selectPlatformOption(page.getByLabel("Platform role", { exact: true }), "operations");
    await page.getByRole("button", { name: "Review assignment", exact: true }).click();
    const administrationGrant = page.getByRole("dialog");
    assert.ok((await administrationGrant.innerText()).includes(colleague.email));
    await administrationGrant.getByRole("button", { name: "Assign role now", exact: true }).click();
    await page.getByText("This account already has internal access:", { exact: false }).waitFor();
    assert.ok(directGrants.has(colleague.id));
    await page.getByRole("tab", { name: "Companies", exact: true }).click();
    const diagnostics = page.locator("details");
    assert.equal(await diagnostics.getAttribute("open"), null);
    await diagnostics.locator("summary").click();
    await page.getByRole("button", { name: "View company", exact: true }).waitFor();
    await mkdir("generated-artifacts/organization", { recursive: true });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: "generated-artifacts/organization/desktop.jpg", animations: "disabled" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: "generated-artifacts/organization/mobile.jpg", animations: "disabled" });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goto(`${base}/admin/dashboard/companies/company-0?lang=es`);
    await capturePlatformOptions(page.getByRole("combobox", { name: "Usuario existente", exact: true }), "organization-existing-user-es");
    await visit("?profile=admin");
    await page.getByRole("tab", { name: /Administration/, selected: true }).waitFor();
    await visit("?tab=movers");
    assert.equal(await page.getByLabel("Type", { exact: true }).textContent(), "Movers");
    superadmin = false; protectedReads.length = 0;
    await visit("?tab=users");
    await page.getByRole("link", { name: new RegExp(person.fullName) }).waitFor();
    assert.equal(await page.getByRole("tab", { name: /Administration/ }).count(), 0);
    assert.equal(await page.getByRole("tab", { name: /Companies/ }).count(), 0);
    assert.deepEqual(protectedReads, []);
    // Language variants, missing/invalid evidence and mobile geometry on both views.
    await visit("?tab=users&lang=es-MX");
    const spanishRow = page.locator("article").filter({ hasText: person.fullName });
    await spanishRow.getByText("Última actividad", { exact: true }).waitFor();
    assert.ok((await spanishRow.innerText()).includes("12:45"));
    await page.locator("article").filter({ hasText: colleague.fullName }).getByText("Sin actividad registrada", { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: "generated-artifacts/organization/activity-directory-mobile.jpg", animations: "disabled" });
    await page.getByRole("link", { name: new RegExp(person.fullName) }).click();
    // Deep links carry interface language through the fixture's explicit selector.
    const detailUrl = new URL(page.url()); detailUrl.searchParams.set("lang", "es-MX");
    await page.goto(detailUrl.toString());
    await page.getByTestId("user-activity-dates").getByText("Última actividad", { exact: true }).waitFor();
    await page.screenshot({ path: "generated-artifacts/organization/activity-detail-mobile.jpg", animations: "disabled" });
    Object.assign(person, { createdAt: "invalid", lastActiveAt: null });
    await page.reload();
    await page.getByTestId("user-activity-dates").getByText("Sin actividad registrada", { exact: true }).waitFor();
    await page.getByTestId("user-activity-dates").getByText("Fecha no disponible", { exact: true }).waitFor();
    Object.assign(person, { lastActiveAt: "invalid" });
    await page.reload();
    await page.getByTestId("user-activity-dates").getByText("Sin actividad registrada", { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await visit("?tab=users&lang=es");
    const invalidRow = page.locator("article").filter({ hasText: person.fullName });
    await invalidRow.getByText("Sin actividad registrada", { exact: true }).waitFor();
    await invalidRow.getByText("Fecha no disponible", { exact: true }).waitFor();
    await mkdir("generated-artifacts/organization", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/organization/activity-mobile.jpg", animations: "disabled" });
    assert.deepEqual(errors, []);
  } catch (error) {
    await mkdir("generated-artifacts/organization", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/organization/failure.jpg", fullPage: true, animations: "disabled" }).catch(() => {});
    throw new Error(`${String(error)}\nBrowser errors: ${JSON.stringify(errors)}\nVisible page: ${(await page.locator("body").innerText()).slice(-12000)}`, { cause: error });
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
