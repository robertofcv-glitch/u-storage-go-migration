import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { registerCompanyRouter } from "./companyRouter";
import { companyInvitationTransport } from "./services/companyInvitationDelivery";
import { users, authIdentities, userRoles, adminPermissions, companies, moverProfiles,
  companyMemberships, partnerCompanyMemberships } from "@shared/schema";

test("admin and partner add registered members or send durable invitations on the read-only launch", { timeout: 90_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.APP_URL = "https://company.example.test";
  pool.options.options = "-c default_transaction_read_only=on";
  const db = getAccountDatabase();
  await db.execute(sql.raw(await readFile("migrations/admin_deletion_operations.sql", "utf8")));
  const root = randomUUID(), owner = randomUUID(), first = randomUUID(), second = randomUUID(), legacy = randomUUID();
  for (const id of [root, owner, first, second, legacy]) {
    await db.insert(users).values({ id, fullName: `Synthetic ${id}`, email: `${id}@example.test`, isActive: true });
    if (id !== legacy) await db.insert(authIdentities).values({ subject: `synthetic-${id}`, userId: id, initialVerifiedEmail: `${id}@example.test` });
  }
  await db.insert(userRoles).values({ userId: root, role: "super_admin" });
  await db.insert(adminPermissions).values({ userId: root, isSuperAdmin: true });
  const companyId = randomUUID(), ownerMembership = randomUUID();
  await db.insert(moverProfiles).values({ id: companyId, userId: owner, companyName: "Synthetic Mover", partnerStatus: "active", onboardingComplete: true });
  await db.insert(companies).values({ id: companyId, name: "Synthetic Mover", classification: "partner", moverProfileId: companyId, ownerUserId: owner });
  const ownership = { id: ownerMembership, companyId, userId: owner, role: "owner", status: "active" };
  await db.insert(companyMemberships).values(ownership);
  await db.insert(partnerCompanyMemberships).values(ownership);
  const calls: unknown[][] = [];
  let mailBlocked = false;
  mock.method(companyInvitationTransport, "send", async (...args: unknown[]) => {
    calls.push(args);
    if (mailBlocked) throw Object.assign(new Error("Synthetic outbound pause"), { status: 423 });
    return { state: "accepted" };
  });
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.headers["x-test-user"];
    req.session = { activePartnerCompanyId: companyId, save: (cb: any) => cb() };
    next();
  });
  app.use("/api", registerCompanyRouter());
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const request = async (path: string, actor = root, data?: object) => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api${path}`, {
      method: data ? "POST" : "GET", headers: { "Content-Type": "application/json", "x-test-user": actor },
      ...(data ? { body: JSON.stringify({ expectedCompanyId: companyId, ...data }) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  const adminPath = `/admin/companies/${companyId}`;
  const partnerPath = "/partner/company";
  try {
    const choices = await request(`${adminPath}/member-options?q=Synthetic`);
    assert.equal(choices.status, 200);
    assert.ok(choices.body.users.some((u: any) => u.id === first));
    assert.equal(choices.body.users.find((u: any) => u.id === owner)?.associationStatus, "member");
    assert.ok(!choices.body.users.some((u: any) => u.id === legacy));
    assert.equal((await request(`${partnerPath}/member-options?q=Synthetic`, first)).status, 403);
    let privateDirectoryReply: unknown;
    for (const term of ["", "Synthetic", `${second}@example.test`, "not-registered@example.test"]) {
      const directory = await request(`${partnerPath}/member-options?q=${encodeURIComponent(term)}`, owner);
      assert.equal(directory.status, 410, "Third parties cannot browse or probe the platform account directory");
      if (privateDirectoryReply) assert.deepEqual(directory.body, privateDirectoryReply, "Exact-email probes cannot expose registration metadata");
      privateDirectoryReply = directory.body;
      assert.equal(directory.body.users, undefined);
      assert.equal(directory.body.emailExists, undefined);
    }
    assert.equal((await request(`${adminPath}/memberships`, root, { userId: legacy, role: "admin" })).status, 409);
    const added = await request(`${adminPath}/memberships`, root, { userId: first, role: "admin" });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal(added.body.membership.status, "active");
    assert.equal(calls.length, 0, "Adding an existing account never sends an invitation");
    const exact = await request(`${adminPath}/member-options?q=${encodeURIComponent(`${first}@example.test`)}`);
    assert.equal(exact.body.emailExists, true);
    assert.equal(exact.body.users[0].associationStatus, "member", "Already-member email is identified, not available for duplication");
    assert.equal((await request(`${partnerPath}/invitations`, owner, { userId: second, role: "admin" })).status, 400,
      "A guessed unrelated account ID cannot bypass invitation acceptance");
    const partnerAdded = await request(`${partnerPath}/invitations`, owner, { email: `${second}@example.test`, role: "admin" });
    assert.equal(partnerAdded.status, 201, JSON.stringify(partnerAdded.body));
    assert.equal(partnerAdded.body.membership.status, "invited");
    assert.equal(partnerAdded.body.membership.userId, null);
    assert.equal(partnerAdded.body.user, undefined, "Registered external recipients disclose no account data");
    const pendingTeam = await request(`${partnerPath}/team`, owner);
    assert.ok(pendingTeam.body.members.some((row: any) => row.membership.id === partnerAdded.body.membership.id &&
      row.membership.status === "invited" && row.membership.invitedEmail === `${second}@example.test`));
    assert.ok(!JSON.stringify(pendingTeam.body).includes(partnerAdded.body.inviteToken), "Pending list does not expose invitation secrets");
    const invitation = await request(`${adminPath}/memberships`, root, { email: "new-team@example.test", role: "admin", sendInvitation: true });
    assert.equal(invitation.status, 201, JSON.stringify(invitation.body));
    assert.equal(invitation.body.membership.status, "invited");
    assert.equal(invitation.body.delivery.status, "accepted");
    assert.match(invitation.body.invitationPath, /^\/mover\/invitations\//);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "new-team@example.test");
    assert.equal(calls[0][4], `company-invitation:${invitation.body.membership.id}`);
    assert.match(String(calls[0][2]), /https:\/\/company\.example\.test\/mover\/invitations\//);
    assert.equal((await request(`${adminPath}/memberships`, root, { email: "new-team@example.test", role: "admin", sendInvitation: true })).status, 409);
    assert.equal(calls.length, 1, "Duplicate submissions cannot send again");
    mailBlocked = true;
    const blocked = await request(`${partnerPath}/invitations`, owner, { email: "blocked-team@example.test", role: "admin", sendInvitation: true });
    assert.equal(blocked.status, 201, JSON.stringify(blocked.body));
    assert.equal(blocked.body.delivery.status, "blocked");
    assert.ok(blocked.body.invitationPath, "Blocked mail retains usable invitation link and pending membership");
    const oldProfileChoice = await request(`${adminPath}/member-options?q=${encodeURIComponent(`${legacy}@example.test`)}`);
    assert.equal(oldProfileChoice.body.emailExists, true);
    assert.equal(oldProfileChoice.body.emailStatus, "registration_required");
    assert.equal(oldProfileChoice.body.canInviteEmail, true, "An active historical profile needs an invitation, not a dead end");
    assert.deepEqual(oldProfileChoice.body.users, [], "Unregistered history is not selectable as an active account");
    const oldEmail = await request(`${adminPath}/memberships`, root, { email: `${legacy}@example.test`, role: "admin" });
    assert.equal(oldEmail.status, 201);
    assert.equal(oldEmail.body.membership.userId, null, "Unregistered historical records cannot silently gain access");
    assert.equal(oldEmail.body.membership.status, "invited");
    const pendingProfileChoice = await request(`${adminPath}/member-options?q=${encodeURIComponent(`${legacy}@example.test`)}`);
    assert.equal(pendingProfileChoice.body.emailStatus, "invited");
    assert.equal(pendingProfileChoice.body.canInviteEmail, false, "Retained profiles with invitations cannot be invited twice");
    const inactiveHistory = randomUUID(), cleanupHistory = randomUUID(), partnerHistory = randomUUID();
    await db.insert(users).values([
      { id: inactiveHistory, email: `${inactiveHistory}@example.test`, isActive: false },
      { id: cleanupHistory, email: `${cleanupHistory}@example.test`, isActive: true },
      { id: partnerHistory, email: `${partnerHistory}@example.test`, isActive: true },
    ]);
    await db.execute(sql`INSERT INTO admin_deletion_operations(id,kind,target_id,actor_id,state,reason,details)
      VALUES (${randomUUID()},'users',${cleanupHistory},${root},'review','Synthetic cleanup','{}'::jsonb)`);
    for (const id of [inactiveHistory, cleanupHistory]) {
      const choice = await request(`${adminPath}/member-options?q=${encodeURIComponent(`${id}@example.test`)}`);
      assert.equal(choice.body.emailStatus, "unavailable");
      assert.equal(choice.body.canInviteEmail, false);
      assert.equal((await request(`${adminPath}/memberships`, root, { email: `${id}@example.test`, role: "admin" })).status, 409);
      // External senders cannot probe account lifecycle. A pending invitation
      // does not grant access; acceptance still checks the recipient's lifecycle.
      await db.insert(authIdentities).values({ subject: `synthetic-${id}`, userId: id, initialVerifiedEmail: `${id}@example.test` });
      const privateInvitation = await request(`${partnerPath}/invitations`, owner, { email: `${id}@example.test`, role: "admin" });
      assert.equal(privateInvitation.status, 201);
      assert.equal(privateInvitation.body.membership.userId, null);
      assert.equal(privateInvitation.body.user, undefined);
      assert.equal((await request(`/partner/company/invitations/${privateInvitation.body.inviteToken}/accept`, id, {})).status, 403,
        "Privacy-safe invitations cannot activate disabled or deletion-pending accounts");
    }
    const partnerProfileChoice = await request(`${partnerPath}/member-options?q=${encodeURIComponent(`${partnerHistory}@example.test`)}`, owner);
    assert.equal(partnerProfileChoice.status, 410);
    const partnerProfileInvitation = await request(`${partnerPath}/invitations`, owner, { email: `${partnerHistory}@example.test`, role: "admin" });
    assert.equal(partnerProfileInvitation.status, 201);
    assert.equal(partnerProfileInvitation.body.membership.status, "invited");
    assert.equal(partnerProfileInvitation.body.membership.userId, null);
    // Match the live missing optional schema; core administrative access remains functional.
    await db.execute(sql`ALTER TABLE partner_company_memberships RENAME COLUMN personnel_id TO fixture_personnel_id`);
    // Reproduce the alert exactly: only personnel_id is missing, with two team
    // reads surrounding an administrative invitation. None may hit the blanket
    // personnel readiness middleware; operative access must still be blocked.
    const beforeInvitation = await request(`${partnerPath}/team`, owner);
    assert.equal(beforeInvitation.status, 200, JSON.stringify(beforeInvitation.body));
    assert.equal(beforeInvitation.body.personnelAvailable, false);
    assert.ok(beforeInvitation.body.members.some((row: any) => row.membership.id === partnerAdded.body.membership.id &&
      row.membership.status === "invited"), "Pending invitations remain visible without optional personnel columns");
    const missingLinkInvitation = await request(`${partnerPath}/invitations`, owner, {
      email: "missing-link-team@example.test", role: "admin", sendInvitation: true,
    });
    assert.equal(missingLinkInvitation.status, 201, JSON.stringify(missingLinkInvitation.body));
    assert.equal(missingLinkInvitation.body.membership.status, "invited");
    const cancelled = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api${partnerPath}/members/${missingLinkInvitation.body.membership.id}`, {
      method: "DELETE", headers: { "Content-Type": "application/json", "x-test-user": owner },
      body: JSON.stringify({ expectedCompanyId: companyId }),
    });
    assert.equal(cancelled.status, 200, "Pending administrative invitations can be cancelled without personnel schema");
    assert.equal(missingLinkInvitation.body.delivery.status, "blocked");
    const afterInvitation = await request(`${partnerPath}/team`, owner);
    assert.equal(afterInvitation.status, 200, JSON.stringify(afterInvitation.body));
    assert.ok(afterInvitation.body.members.some((row: any) => row.membership.id === missingLinkInvitation.body.membership.id));
    assert.equal((await request(`${partnerPath}/invitations`, first, {
      email: "nonowner-team@example.test", role: "admin",
    })).status, 403, "Core-schema fallback must not grant administrators owner-only invitation authority");
    assert.equal((await request(`${partnerPath}/invitations`, owner, {
      email: "protected-operative@example.test", role: "operative", personnelId: randomUUID(),
    })).status, 503, "Missing personnel setup still blocks operational linking");
    await db.execute(sql`ALTER TABLE partner_crews RENAME COLUMN identity_kind TO fixture_identity_kind`);
    await db.execute(sql`ALTER TABLE partner_crews RENAME COLUMN account_binding_id TO fixture_account_binding_id`);
    const team = await request(`${partnerPath}/team`, owner);
    assert.equal(team.status, 200, JSON.stringify(team.body));
    assert.equal(team.body.personnelAvailable, false);
    assert.ok(team.body.members.some((row: any) => row.membership.invitedEmail === `${second}@example.test`
      && row.membership.status === "invited"));
    const coreInvite = await request(`${partnerPath}/invitations`, owner, { email: "core-team@example.test", role: "admin" });
    assert.equal(coreInvite.status, 201, JSON.stringify(coreInvite.body));
    assert.equal((await request(`${partnerPath}/invitations`, owner, { email: "operative@example.test", role: "operative", personnelId: randomUUID() })).status, 503);
    const joined = randomUUID();
    await db.insert(users).values({ id: joined, email: "core-team@example.test", isActive: true });
    await db.insert(authIdentities).values({ subject: `synthetic-${joined}`, userId: joined, initialVerifiedEmail: "core-team@example.test" });
    const accepted = await request(`${partnerPath}/invitations/${coreInvite.body.inviteToken}/accept`, joined, {});
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal(accepted.body.membership.userId, joined);
    assert.equal((await request(`${partnerPath}/invitations/${coreInvite.body.inviteToken}/accept`, joined, {})).status, 410);
    const mode = await db.execute(sql`SELECT 1`); assert.equal(mode.rowCount, 1);
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase(); await pool.end();
  }
});
