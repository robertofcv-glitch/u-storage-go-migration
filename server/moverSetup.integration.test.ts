import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { registerCompanyRouter } from "./companyRouter";
import { registerDispatchRouter } from "./dispatchRouter";
import { enforcePartnerSurface } from "./partnerTeamRouter";
import { companyInvitationTransport } from "./services/companyInvitationDelivery";
import { activityLogs, authIdentities, companies, companyMemberships, moverProfiles, partnerCompanyMemberships, users } from "@shared/schema";
import { companyProfileSetup } from "@shared/companyProfileSetup";

test("profile completion is validated, audited and independent of approval/personnel/acceptance", { timeout: 90_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  pool.options.options = "-c default_transaction_read_only=on";
  const db = getAccountDatabase();
  await db.execute(sql.raw(await readFile("migrations/admin_deletion_operations.sql", "utf8")));
  const owner = randomUUID(), admin = randomUUID(), viewer = randomUUID(), recipient = randomUUID();
  const company = randomUUID(), other = randomUUID();
  for (const id of [owner, admin, viewer, recipient]) {
    await db.insert(users).values({ id, email: `${id}@example.test`, isActive: true });
    if (id !== recipient) await db.insert(authIdentities).values({ userId: id, subject: `test-${id}`, initialVerifiedEmail: `${id}@example.test` });
  }
  for (const id of [company, other]) {
    await db.insert(moverProfiles).values({ id, userId: owner, companyName: id === company ? "" : "Other Mover", partnerStatus: "active", onboardingComplete: false });
    await db.insert(companies).values({ id, name: "Synthetic Mover", classification: "partner", moverProfileId: id, ownerUserId: owner });
    for (const [userId, role] of [[owner, "owner"], [admin, "admin"], [viewer, "viewer"]]) {
      const row = { id: randomUUID(), companyId: id, userId, role, status: "active" };
      await db.insert(partnerCompanyMemberships).values(row);
      await db.insert(companyMemberships).values(row);
    }
  }
  const sends: unknown[] = [];
  mock.method(companyInvitationTransport, "send", async (...args: unknown[]) => { sends.push(args); return { state: "accepted" }; });
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.headers["x-test-user"] || owner;
    req.session = { activePartnerCompanyId: company, save: (cb: any) => cb() };
    next();
  });
  app.use(enforcePartnerSurface);
  app.use("/api", registerCompanyRouter());
  app.use("/api", registerDispatchRouter());
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ message: err.message }));
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const request = async (path: string, method = "GET", body?: object, user = owner, context = company) => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/partner/${path}`, {
      method, headers: { "Content-Type": "application/json", "x-test-user": user, "X-Partner-Company": context },
      body: body ? JSON.stringify({ expectedCompanyId: context, ...body }) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  const profile = async (id = company) => (await db.select().from(moverProfiles).where(eq(moverProfiles.id, id)))[0];
  const invite = () => request("company/invitations", "POST", { email: `${recipient}@example.test`, role: "admin", sendInvitation: false });
  try {
    assert.equal(companyProfileSetup({ companyName: " ".repeat(3), onboardingComplete: true }).complete, false);
    assert.equal(companyProfileSetup({ companyName: "x".repeat(201) }).requirementsMet, false);
    let team = await request("company/team");
    assert.equal(team.status, 200);
    assert.deepEqual(team.body.setup.unmetRequirements.map((r: any) => r.field), ["companyName"]);
    assert.match(team.body.setup.unmetRequirements[0].en, /Company name/);
    assert.match(team.body.setup.unmetRequirements[0].es, /Nombre/);
    const initialSetup = await request("company");
    assert.equal(initialSetup.body.setup.complete, false);
    assert.equal(initialSetup.body.setup.needsReconciliation, false);
    assert.deepEqual(initialSetup.body.setup.unmetRequirements.map((item: any) => item.field), ["companyName"]);
    assert.equal((await request("dispatch/fleet", "GET", undefined, viewer)).status, 200, "Incomplete setup does not block basic fleet viewing");
    assert.equal((await request("dispatch/crews", "GET", undefined, viewer)).status, 200);
    for (const [path, body] of [
      ["dispatch/fleet", { name: "Blocked" }],
      ["dispatch/crew-availability", {}],
      [`dispatch/assignments/${randomUUID()}/respond`, { response: "accepted" }],
    ] as const) {
      assert.equal((await request(path, "POST", body, admin)).status, 403, "An administrator's role alone cannot bypass setup");
    }
    assert.equal((await invite()).status, 403);
    for (const body of [{ onboardingComplete: true }, { companyName: " ", onboardingComplete: true },
      { companyName: "x".repeat(201), onboardingComplete: true }, { companyName: "Valid", yearsInBusiness: -1, onboardingComplete: true },
      { companyName: "Valid", moveTypes: "bad", onboardingComplete: true }, { onboardingComplete: "true" }]) {
      assert.equal((await request("company", "PATCH", body)).status, 400);
      assert.equal((await profile()).onboardingComplete, false);
    }
    assert.equal((await request("company", "PATCH", { contactPhone: "555" })).status, 200);
    assert.equal((await profile()).onboardingComplete, false, "Partial saves never finish setup");
    assert.equal((await request("company", "PATCH", { companyName: "Valid", onboardingComplete: true }, viewer)).status, 403);
    assert.equal((await request("company/invitations", "POST", { email: `${recipient}@example.test`, role: "admin" }, admin)).status, 403);
    assert.equal((await request("company", "PATCH", { companyName: "Valid", onboardingComplete: true, expectedCompanyId: other })).status, 409);
    assert.equal((await request("dispatch/fleet", "POST", { name: "Blocked vehicle" })).status, 403);
    assert.equal((await request("company", "PATCH", { companyName: "Valid Mover", onboardingComplete: true, verified: true, partnerStatus: "active" })).status, 200);
    assert.equal((await profile()).onboardingComplete, true);
    assert.equal((await profile()).verified, false, "Completion cannot review documents");
    assert.equal((await profile(other)).onboardingComplete, false, "Other company is untouched");
    team = await request("company/team");
    assert.equal(team.body.setup.complete, true);
    const invited = await invite();
    assert.equal(invited.status, 201, JSON.stringify(invited.body));
    assert.equal(invited.body.membership.status, "invited");
    assert.equal(invited.body.membership.userId, null);
    assert.equal(invited.body.user, undefined);
    assert.equal(invited.body.delivery.status, "not_requested");
    assert.ok((await request("company/team")).body.members.some((m: any) => m.membership.id === invited.body.membership.id && m.membership.status === "invited"));
    const accept = `company/invitations/${invited.body.inviteToken}/accept`;
    assert.equal((await request(accept, "POST", {}, viewer)).status, 403);
    assert.equal((await request(accept, "POST", {}, recipient)).status, 403, "Matching but unverified cannot accept");
    await db.insert(authIdentities).values({ userId: recipient, subject: `test-${recipient}`, initialVerifiedEmail: `${recipient}@example.test` });
    assert.equal((await request(accept, "POST", {}, recipient)).body.membership.status, "active");
    assert.equal((await request(accept, "POST", {}, recipient)).status, 410);
    // Recheck stale-but-valid setup with the optional protected schema absent.
    await db.execute(sql`ALTER TABLE partner_company_memberships RENAME COLUMN personnel_id TO fixture_personnel_id`);
    await db.update(moverProfiles).set({ onboardingComplete: false }).where(eq(moverProfiles.id, company));
    assert.equal((await request("company")).body.setup.needsReconciliation, true);
    assert.equal((await profile()).onboardingComplete, false, "A readiness read cannot reconcile completion");
    team = await request("company/team");
    assert.equal(team.body.setup.needsReconciliation, true);
    assert.deepEqual(team.body.setup.unmetRequirements, []);
    assert.equal(team.body.personnelAvailable, false);
    assert.equal((await request("company", "PATCH", { onboardingComplete: true })).status, 400, "Flag-only repair is refused even if the stored name is valid");
    assert.equal((await request("company", "PATCH", { description: "Partial" })).status, 200);
    assert.equal((await profile()).onboardingComplete, false);
    assert.equal((await request("company", "PATCH", { companyName: "Valid Mover", onboardingComplete: true }, viewer)).status, 403);
    assert.equal((await request("company", "PATCH", { companyName: "Valid Mover", onboardingComplete: true }, admin)).status, 200);
    assert.equal((await request("company")).body.setup.complete, true);
    assert.equal((await request("dispatch/fleet", "POST", { name: "Still denied" }, viewer)).status, 403, "Completion cannot add role permissions");
    assert.equal((await request("dispatch/fleet", "POST", { name: "Invalid body" }, admin)).status, 400, "Authorized complete company reaches resource validation");
    const history = await db.select().from(activityLogs).where(eq(activityLogs.companyId, company));
    assert.ok(history.some(r => r.userId === admin && !!r.membershipId && (r.details as any)?.profileSetup?.reconciled === true));
    assert.ok(history.some(r => (r.details as any)?.profileSetup?.reconciled === false && (r.details as any)?.profileSetup?.after === true));
    const coreInvite = await request("company/invitations", "POST", { email: "new-admin@example.test", role: "admin" });
    assert.equal(coreInvite.status, 201);
    assert.equal(coreInvite.body.membership.status, "invited");
    assert.equal((await request("company/invitations", "POST", { email: "op@example.test", role: "operative", personnelId: randomUUID() })).status, 503);
    assert.equal((await request("operational/profile", "GET", undefined, recipient)).status, 503, "Company completion does not install protected personnel");
    for (const status of ["pending", "documents_review", "suspended", "inactive"]) {
      await db.update(moverProfiles).set({ partnerStatus: status }).where(eq(moverProfiles.id, company));
      assert.equal((await request("company/invitations", "POST", { email: `${status}@example.test`, role: "admin" })).status, 403);
      if (status === "pending" || status === "documents_review") {
        assert.equal((await request("dispatch/fleet")).status, 200, "Pending approval still permits basic reads");
        assert.equal((await request("dispatch/fleet", "POST", { name: "Denied" })).status, 403, "Approval remains independent of complete setup");
        assert.equal((await request("company/team")).body.setup.approved, false);
        assert.equal((await request("company", "PATCH", { companyName: "Valid Mover", onboardingComplete: true })).status, 200);
        assert.equal((await profile()).partnerStatus, status, "Saving never approves");
      } else assert.equal((await request("company", "PATCH", { companyName: "Valid Mover", onboardingComplete: true })).status, 403);
    }
    assert.equal(sends.length, 0, "No email transport called");
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase(); await pool.end();
  }
});
