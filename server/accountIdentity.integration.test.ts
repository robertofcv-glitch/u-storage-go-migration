import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { db } from "./db";
import { sql } from "drizzle-orm";
import { registerCompanyRouter } from "./companyRouter";

test("company identities and email searches stay within existing module and company boundaries", async () => {
  await db.execute(sql`INSERT INTO users(id,email,full_name,user_type) VALUES
    ('identity-admin','identity-admin@example.test','Identity admin','admin'),
    ('identity-owner','owner-account@example.test','Same Name','client'),
    ('identity-member','member-account@example.test','Same Name','client'),
    ('identity-other','other-account@example.test','Other Account','client'),
    ('identity-operations','operations@example.test','Operational only','mover'),
    ('identity-restricted','restricted@example.test','Restricted administrator','admin'),
    ('identity-noemail',null,'Same Name','client'),
    ('identity-noname','nameless-account@example.test',null,'client')`);
  await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email) VALUES
    ('synthetic-owner','identity-owner','owner-account@example.test'),
    ('synthetic-noname','identity-noname','nameless-account@example.test')`);
  await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES
    ('identity-admin','admin'),('identity-admin','super_admin'),
    ('identity-owner','client'),('identity-member','client'),('identity-other','client'),
    ('identity-operations','mover'),('identity-restricted','admin'),('identity-restricted','accounting')`);
  await db.execute(sql`INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('identity-admin',true)`);
  await db.execute(sql`INSERT INTO companies(id,name,classification,owner_user_id) VALUES
    ('identity-company','Business Contact Name','both','identity-owner'),
    ('identity-other-company','Other Business','client','identity-other')`);
  await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name,partner_status) VALUES
    ('identity-company','identity-owner','Business Contact Name','pending')`);
  await db.execute(sql`UPDATE companies SET mover_profile_id='identity-company' WHERE id='identity-company'`);
  await db.execute(sql`INSERT INTO company_memberships(id,company_id,user_id,role,status,invited_email) VALUES
    ('identity-owner-membership','identity-company','identity-owner','owner','active',null),
    ('identity-member-membership','identity-company','identity-member','member','active',null),
    ('identity-invitation','identity-company',null,'viewer','invited','invited-contact@example.test'),
    ('identity-other-membership','identity-other-company','identity-other','owner','active',null)`);
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    if (req.get("x-test-user")) {
      req.clerkLocalUserId = req.get("x-test-user");
      req.user = { claims: { sub: req.clerkLocalUserId } };
      req.session = { activePlatformRole: req.clerkLocalUserId === "identity-admin" ? "super_admin" : undefined,
        activeClientCompanyId: "identity-company" };
    }
    next();
  });
  app.use("/api", registerCompanyRouter());
  app.use((error: Error, _req: any, res: any, _next: any) => res.status(500).json({ message: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const { port } = server.address() as { port: number };
  const request = (path: string, user = "identity-admin") => fetch(`http://127.0.0.1:${port}/api${path}`,
    { headers: user ? { "x-test-user": user,
      ...(path.startsWith("/client/") ? { "X-Client-Workspace": "identity-company" } : {}) } : {} });
  try {
    for (const term of ["owner-account@example.test", "member-account@example.test", "Same Name"]) {
      const response = await request(`/admin/organization/companies?search=${encodeURIComponent(term)}`);
      assert.equal(response.status, 200);
      const { organizations } = await response.json();
      assert.equal(organizations.length, 1);
      assert.equal(organizations[0].id, "identity-company");
      assert.equal(organizations[0].classification, "both");
      assert.equal(organizations[0].owner.fullName, "Same Name");
      assert.equal(organizations[0].owner.email, "owner-account@example.test");
      assert.equal(organizations[0].memberCount, 3);
      assert.ok(organizations[0].accountSearch.includes(term), "client filtering retains valid email matches");
      assert.equal(JSON.stringify(organizations).includes("other-account@example.test"), false);
      assert.equal(JSON.stringify(organizations).includes("password"), false);
    }
    for (const user of ["identity-owner", "identity-member", "identity-other", "identity-operations", "identity-restricted", ""]) {
      const response = await request("/admin/organization/companies?search=owner-account@example.test", user);
      assert.ok([401, 403].includes(response.status), `${user || "public"}: ${response.status}`);
      assert.equal((await response.text()).includes("owner-account@example.test"), false);
    }
    const ownTeam = await request("/client/companies/memberships", "identity-owner");
    assert.equal(ownTeam.status, 200);
    const team = await ownTeam.json();
    assert.ok(JSON.stringify(team).includes("member-account@example.test"));
    assert.equal(JSON.stringify(team).includes("other-account@example.test"), false);
    assert.ok(JSON.stringify(team).includes("invited-contact@example.test"));
    const detail = await (await request("/admin/companies/identity-company")).json();
    assert.equal(detail.memberships.find((m: any) => m.membership.id === "identity-invitation").user, null);
    const review = async (change: object) => {
      const response = await fetch(`http://127.0.0.1:${port}/api/admin/organization/relationships/preview`, {
        method: "POST", headers: { "x-test-user": "identity-admin", "Content-Type": "application/json" },
        body: JSON.stringify({ change }),
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    const noemail = await fetch(`http://127.0.0.1:${port}/api/admin/organization/relationships/preview`, {
      method: "POST", headers: { "x-test-user": "identity-admin", "Content-Type": "application/json" },
      body: JSON.stringify({ change: { operation: "add", companyId: "identity-company", userId: "identity-noemail", role: "viewer" } }),
    });
    assert.equal(noemail.status, 409, "an unregistered, no-email contact cannot receive active company access");
    const noname = await review({ operation: "add", companyId: "identity-company", userId: "identity-noname", role: "viewer" });
    assert.equal(noname.user.name, null);
    assert.equal(noname.user.email, "nameless-account@example.test");
    const pending = await review({ operation: "remove", companyId: "identity-company", membershipId: "identity-invitation" });
    assert.equal(pending.user.id, null);
    assert.equal(pending.user.email, null);
    assert.equal(pending.invitedEmail, "invited-contact@example.test");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
