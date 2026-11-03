import { selectPlatformOption, platformOptions } from "../../../../server/testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";

test("partner team role/access screen renders distinctly in English and Spanish on mobile", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "partner-team-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const fixturePath = path.resolve("client/src/pages/mover/MoverTeam.browser.fixture.tsx");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default()],
    resolve: { alias: [
      { find: "@/contexts/PartnerCompanyContext", replacement: path.resolve("client/src/pages/mover/MoverTeam.browser.context.ts") },
      { find: "@shared", replacement: path.resolve("shared") },
      { find: "@", replacement: path.resolve("client/src") },
    ] },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } },
    appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${fixturePath}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    let invitationPayload: Record<string, unknown> | undefined;
    let deletionPayload: Record<string, unknown> | undefined;
    let linkPayload: Record<string, unknown> | undefined;
    let restorationPayload: Record<string, unknown> | undefined;
    let suspensionPayload: Record<string, unknown> | undefined;
    let revocationPayload: Record<string, unknown> | undefined;
    const confirmationMessages: string[] = [];
    let accountDirectoryRequests = 0;
    await page.route("**/api/partner/company/member-options?*", route => {
      accountDirectoryRequests++;
      const term = new URL(route.request().url()).searchParams.get("q") || "";
      if (term === "fail@example.test") return route.fulfill({ status: 503, json: { message: "Search unavailable" } });
      if (term === "retained@example.test") return route.fulfill({ json: {
        users: [], emailExists: true, canInviteEmail: true, emailStatus: "registration_required",
      } });
      return route.fulfill({ json: { users: /jane/i.test(term) ? [
        { id: "registered-jane", fullName: "Jane Registered", email: "jane@example.test" },
      ] : [], emailExists: term === "already-member@example.test" } });
    });
    await page.route("**/api/partner/company/team", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      setup: { complete: true, requirementsMet: true, needsReconciliation: false, unmetRequirements: [], isOwner: true, approved: true },
      members: [
        { membership: { id: "m-1", role: "owner", status: "active", userId: "u-1" }, user: { id: "u-1", email: "owner@example.test", fullName: "Elena Márquez" } },
        { membership: { id: "m-2", role: "operative", status: "pending", userId: "u-2", invitedEmail: "luis@example.test", personnelId: "p-2", invitationExpiresAt: "2020-01-01T00:00:00.000Z" }, user: null },
        { membership: { id: "m-3", role: "operative", status: "active", userId: "u-3" }, user: { id: "u-3", email: "pablo@example.test", fullName: "Pablo Reyes" } },
        { membership: { id: "m-4", role: "admin", status: "revoked", userId: "u-4", personnelId: "p-6" }, user: { id: "u-4", email: "ana@example.test", fullName: "Ana Solís" } },
      ],
      personnel: [
        { id: "p-1", name: "Elena Márquez", role: "driver", identityKind: "individual", isActive: true, memberUserId: "u-1", accountLinked: true },
        { id: "p-2", name: "Luis Ortega", role: "helper", identityKind: "individual", isActive: true, memberUserId: "u-2", accountLinked: false },
        { id: "p-3", name: "María Lozano", role: "driver", identityKind: "individual", isActive: true, email: "maria@example.test" },
        { id: "p-4", name: "Pablo Reyes", role: "driver", identityKind: "individual", isActive: true, memberUserId: "u-3", accountLinked: false },
        { id: "p-5", name: "Elvira Santos", role: "driver", identityKind: "individual", isActive: true, memberUserId: "u-retired", accountLinked: false, retiredIdentity: true },
        { id: "p-6", name: "Ana Solís", role: "driver", identityKind: "individual", isActive: true, memberUserId: "u-4", accountLinked: true },
      ],
      commitments: [
        { crewId: "p-2", assignmentId: "assignment-9", startsAt: "2099-04-15T15:00:00.000Z", endsAt: "2099-04-15T18:00:00.000Z" },
        { crewId: "p-6", assignmentId: "assignment-10", startsAt: "2099-04-16T15:00:00.000Z", endsAt: "2099-04-16T18:00:00.000Z" },
        { crewId: "p-4", assignmentId: "assignment-11", startsAt: "2099-04-17T15:00:00.000Z", endsAt: "2099-04-17T18:00:00.000Z" },
      ],
    }) }));
    await page.route("**/api/partner/company/invitations", async route => {
      invitationPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({ status: 201, json: invitationPayload.userId
        ? { membership: { id: "registered-member", userId: invitationPayload.userId, status: "active" } }
        : { membership: { id: "invited-member", status: "invited" }, inviteToken: "mock-invite-token",
          delivery: { status: "blocked", message: "Invitation created; email sending is paused." } } });
    });
    await page.route("**/api/partner/company/members/m-2", async route => {
      deletionPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await page.route("**/api/partner/company/personnel/p-4/link", async route => {
      linkPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await page.route("**/api/partner/company/members/m-4", async route => {
      restorationPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await page.route("**/api/partner/company/members/m-3", async route => {
      if (route.request().method() === "PATCH") suspensionPayload = route.request().postDataJSON() as Record<string, unknown>;
      if (route.request().method() === "DELETE") revocationPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    page.on("dialog", async dialog => {
      confirmationMessages.push(dialog.message());
      await dialog.accept();
    });
    const base = `http://127.0.0.1:${address.port}/`;
    await page.goto(`${base}?language=en`);
    await page.getByRole("heading", { name: "Company & team" }).waitFor();
    await page.getByRole("heading", { name: "Administrative team" }).waitFor();
    await page.getByRole("heading", { name: "Operational team" }).waitFor();
    await page.getByText("Elena Márquez · Driver", { exact: true }).waitFor();
    await page.getByText("Expired", { exact: true }).waitFor();
    const pendingInvitationCard = page.getByText("Expired", { exact: true }).locator('xpath=ancestor::div[contains(@class,"bg-card")][1]');
    assert.deepEqual(await pendingInvitationCard.getByRole("button").allTextContents().then(items => items.map(text => text.trim())), ["Cancel invitation"], "pending invitations have no suspend, restore or revoke bypass");
    const pendingPerson = page.getByText("Luis Ortega", { exact: true });
    await pendingPerson.waitFor();
    assert.equal(await pendingPerson.count(), 1, "Reviewed personnel remain visible once while their invitation is pending");
    await pendingPerson.locator("xpath=ancestor::article[1]").getByText("Moving assistant", { exact: true }).waitFor();
    await page.getByText("Personnel active").first().waitFor();
    await page.getByText("Upcoming commitments").first().waitFor();
    await page.getByText("Link needs confirmation").first().waitFor();
    await page.getByText("Account linked").first().waitFor();
    await page.getByText("Retired identity", { exact: true }).waitFor();
    await page.getByText("Create a new individual record; do not invite or link another account to this retired identity.").waitFor();
    const linkResponse = page.waitForResponse(response => response.request().method() === "POST" && response.url().includes("/api/partner/company/personnel/p-4/link"));
    await page.getByRole("button", { name: "Confirm account link" }).click();
    await linkResponse;
    assert.equal(linkPayload?.membershipId, "m-3");
    assert.equal(linkPayload?.confirmed, true);
    assert.equal(linkPayload?.expectedCompanyId, "company-54");
    const restoreResponse = page.waitForResponse(response => response.request().method() === "PATCH" && response.url().includes("/api/partner/company/members/m-4"));
    await page.getByRole("button", { name: "Restore access" }).click();
    await restoreResponse;
    assert.equal(restorationPayload?.status, "active");
    assert.equal(restorationPayload?.expectedCompanyId, "company-54");
    assert.equal(restorationPayload?.role, undefined, "restoration preserves the revoked account's access preset");
    assert.ok(confirmationMessages.some(message => /Restore access for Ana Solís/i.test(message) && /assignment-10/.test(message)), "restore confirmation includes future staffing details");
    const suspensionResponse = page.waitForResponse(response => response.request().method() === "PATCH" && response.url().includes("/api/partner/company/members/m-3"));
    await page.getByRole("button", { name: "Suspend" }).click();
    await suspensionResponse;
    assert.equal(suspensionPayload?.status, "suspended");
    assert.equal(suspensionPayload?.expectedCompanyId, "company-54");
    assert.ok(confirmationMessages.some(message => /Suspend access for Pablo Reyes/i.test(message) && /assignment-11/.test(message) && /crewId=p-4/.test(message)), "suspend confirmation includes staffing details and resolution link");
    const revokeResponse = page.waitForResponse(response => response.request().method() === "DELETE" && response.url().includes("/api/partner/company/members/m-3"));
    await page.getByRole("button", { name: "Revoke" }).click();
    await revokeResponse;
    assert.equal(revocationPayload?.expectedCompanyId, "company-54");
    assert.ok(confirmationMessages.some(message => /Revoke access for Pablo Reyes/i.test(message) && /assignment-11/.test(message) && /crewId=p-4/.test(message)), "revoke confirmation includes staffing details and resolution link");
    assert.equal(await page.getByLabel("Email address", { exact: true }).count(), 1, "owners invite by email without exposing a platform directory");
    await page.getByRole("heading", { name: "Pending invitations", exact: true }).waitFor();
    await page.getByText("Expired", { exact: true }).waitFor();
    assert.deepEqual((await platformOptions(page.getByLabel("Access level"))).map(option => option.label), ["Administrator", "Operative"], "owner is not a selectable invite preset");
    await page.getByLabel("Operational record (required for Operative)").waitFor();
    assert.equal(await page.getByRole("button", { name: "Invite this person" }).count(), 1, "retired or already-mapped people cannot be invited again");
    assert.equal(await page.getByRole("button", { name: "Send invitation", exact: true }).isDisabled(), true, "operative invitation requires a personnel record");
    await page.getByRole("button", { name: "Invite this person" }).click();
    assert.equal(await page.getByLabel("Email address", { exact: true }).inputValue(), "maria@example.test");
    await page.getByRole("button", { name: "Send invitation", exact: true }).click();
    await page.getByLabel("Invitation link").waitFor();
    assert.equal(invitationPayload?.personnelId, "p-3");
    assert.equal(invitationPayload?.email, "maria@example.test");
    assert.equal(invitationPayload?.expectedCompanyId, "company-54");
    assert.equal(invitationPayload?.role, "operative");
    assert.equal(invitationPayload?.sendInvitation, true);
    await page.getByText("Email sending was blocked.", { exact: true }).waitFor();
    await page.getByText("The invitation remains available; you can copy and share its link.", { exact: true }).waitFor();
    await selectPlatformOption(page.getByLabel("Access level"), "admin");
    const emailInput = page.getByLabel("Email address", { exact: true });
    await emailInput.fill("retained@example.test");
    await page.getByRole("button", { name: "Send invitation", exact: true }).click();
    await page.getByLabel("Invitation link").waitFor();
    assert.equal(invitationPayload?.email, "retained@example.test", "Retained profiles use the email invitation flow");
    assert.equal(invitationPayload?.userId, undefined, "An old profile must not be silently granted active access");
    assert.equal(invitationPayload?.sendInvitation, true);
    await emailInput.fill("not-an-email");
    assert.equal(await page.getByRole("button", { name: "Send invitation", exact: true }).isDisabled(), true, "Email format is checked locally");
    await emailInput.fill("already-member@example.test");
    assert.equal(await page.getByRole("button", { name: "Send invitation", exact: true }).isEnabled(), true,
      "The invitation form cannot reveal whether an unrelated email is registered");
    assert.equal(accountDirectoryRequests, 0, "Third-party team form must never request the global account directory");
    assert.equal(await page.getByText("Jane Registered", { exact: true }).count(), 0);
    const deleteResponse = page.waitForResponse(response => response.request().method() === "DELETE" && response.url().includes("/api/partner/company/members/m-2"));
    await page.getByRole("button", { name: "Cancel invitation" }).click();
    await deleteResponse;
    assert.equal(deletionPayload?.expectedCompanyId, "company-54", "DELETE keeps the expected company scope");
    assert.ok(confirmationMessages.some(message => /Cancel the invitation/i.test(message) && /assignment-9/.test(message)), "cancel confirmation contains staffing details");
    assert.ok(confirmationMessages.some(message => /will not transfer/i.test(message)), "legacy binding confirmation is same-member only");
    assert.ok(confirmationMessages.some(message => /role and historical personnel link will be preserved/i.test(message)));
    assert.equal(await page.getByRole("heading", { name: "Company & team" }).isVisible(), true);
    assert.equal(await page.locator("body").evaluate(node => node.scrollWidth <= window.innerWidth), true, "English mobile layout should not overflow horizontally");

    await page.goto(`${base}?language=es&role=admin`);
    await page.getByRole("heading", { name: "Empresa y equipo" }).waitFor();
    await page.getByRole("heading", { name: "Equipo administrativo" }).waitFor();
    await page.getByRole("heading", { name: "Equipo operativo" }).waitFor();
    await page.getByText("Elena Márquez · Conductor", { exact: true }).waitFor();
    await page.getByText("Luis Ortega", { exact: true }).waitFor();
    await page.getByRole("heading", { name: "Invitaciones pendientes", exact: true }).waitFor();
    await page.getByText("Vencida", { exact: true }).waitFor();
    await page.getByText("Personal activo").first().waitFor();
    await page.getByText("Vínculo por confirmar").first().waitFor();
    await page.getByText("Cuenta vinculada").first().waitFor();
    assert.equal(await page.getByLabel("Correo electrónico", { exact: true }).count(), 1, "administrators can invite members like owners");
    assert.equal(await page.getByRole("combobox", { name: "Vincular cuenta a Luis Ortega" }).count(), 0, "administrators cannot link accounts to personnel");
    assert.equal(await page.getByRole("heading", { name: "Empresa y equipo" }).isVisible(), true);
    assert.equal(await page.locator("body").evaluate(node => node.scrollWidth <= window.innerWidth), true, "Spanish mobile layout should not overflow horizontally");
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
