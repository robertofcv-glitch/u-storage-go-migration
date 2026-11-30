import { mock } from "node:test";
import express from "express";
import { clerkClient } from "@clerk/express";
import { sql } from "drizzle-orm";
import { getAccountDatabase } from "../db";
import { setupAuth, isAuthenticated } from "../clerkAuth";
import { requireAdmin, requireAdminPermission } from "../authMiddleware";
import { updateAccount } from "../accountUpdate";
import { registerCompanyRouter } from "../companyRouter";
import { platformPolicyStream } from "../platformPolicyStream";

/** Synthetic provider only; real identity adapter, account writer and policy. */
export async function suspensionFixture() {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic-suspension-preferences";
  const db = getAccountDatabase();
  await db.execute(sql`INSERT INTO fresh_launch_state(key,manifest_digest) VALUES ('setup-imported','synthetic')`);
  await db.execute(sql`INSERT INTO users(id,email,full_name,user_type) VALUES
    ('root','root@example.test','Synthetic Root','admin'),
    ('commercial','commercial@example.test','Synthetic Commercial','admin'),
    ('staff','staff@example.test','Synthetic Staff','admin')`);
  await db.execute(sql`UPDATE users SET first_name='Synthetic',last_name=CASE id WHEN 'commercial' THEN 'Commercial' WHEN 'root' THEN 'Root' ELSE 'Staff' END
    WHERE id IN ('root','commercial','staff')`);
  await db.execute(sql`INSERT INTO auth_identities(subject,user_id,initial_verified_email)
    SELECT id,id,email FROM users WHERE id IN ('root','commercial','staff')`);
  await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES
    ('root','super_admin'),('root','admin'),('commercial','client'),('commercial','admin'),
    ('commercial','sales'),('staff','admin')`);
  await db.execute(sql`INSERT INTO platform_roles(id,slug,name) VALUES ('suspension-staff','suspension-staff','Account staff')`);
  await db.execute(sql`INSERT INTO platform_role_modules(role_id,module_key) VALUES
    ('suspension-staff','module:users'),('suspension-staff','action:users:manage')`);
  await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES ('staff','suspension-staff')`);
  await db.execute(sql`INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode,user_id,is_partial)
    VALUES ('retained','SUSPENSION-001','Original origin','Original destination','medium','general_move','commercial',false)`);
  await db.execute(sql`INSERT INTO quote_activity_log(id,quote_id,action_type,actor_type,actor_id,actor_name,description)
    VALUES ('original-quote-activity','retained','quote.created','admin','commercial','Synthetic Commercial','Original commercial work')`);
  await db.execute(sql`INSERT INTO activity_logs(id,user_id,action,entity_type,entity_id,details)
    VALUES ('original-activity','commercial','quote.created','quote','retained','{"original":true}')`);
  await db.execute(sql`INSERT INTO email_logs(id,recipient_user_id,recipient_email,subject,category,status,metadata)
    VALUES ('original-email','commercial','commercial@example.test','Original communication','quote','sent','{"actorId":"commercial","quoteId":"retained"}')`);
  await db.execute(sql`INSERT INTO companies(id,name,classification,owner_user_id) VALUES ('retained-company','Retained Company','client','commercial')`);
  await db.execute(sql`INSERT INTO company_memberships(id,company_id,user_id,role,status)
    VALUES ('retained-membership','retained-company','commercial','owner','active')`);
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id.replace(/-fresh$/, "") }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, firstName: "Provider replacement", primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: `${id}@example.test`, verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const subject = /fixture_provider=([\w-]+)/.exec(req.headers.cookie || "")?.[1] || null;
    req.auth = Object.assign(() => ({ tokenType: "session_token", userId: subject?.replace(/-fresh$/, "") || null, sessionId: subject }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  await setupAuth(app);
  app.get("/__fixture/provider-session", (_req, res) => res.json({ isLoaded: true, isSignedIn: true, sessionId: "synthetic-suspension" }));
  app.patch("/api/admin/users/:userId", isAuthenticated, requireAdmin, requireAdminPermission("canManageUsers"), updateAccount);
  app.get("/api/platform-policy/stream", isAuthenticated, platformPolicyStream);
  app.get("/api/admin/users/:id", isAuthenticated, requireAdmin, async (req, res) => {
    const result = await db.execute(sql`SELECT id,email,full_name AS "fullName",is_active AS "isActive",user_type AS "userType",created_at AS "createdAt" FROM users WHERE id=${req.params.id}`);
    res.json({ user: result.rows[0] });
  });
  app.get("/api/admin/users/:id/roles", isAuthenticated, requireAdmin, (_req, res) =>
    res.json({ roles: [{ role: "admin", isActive: true }, { role: "client", isActive: true }], platformRoles: [], effectivePermissions: [] }));
  app.get("/api/admin/users/:id/activity", isAuthenticated, requireAdmin, async (req, res) => {
    const rows = await db.execute(sql`SELECT id,action,details,created_at AS "createdAt" FROM activity_logs WHERE user_id=${req.params.id} OR entity_id=${req.params.id}`);
    res.json({ logs: rows.rows });
  });
  app.get(["/api/admin/users/:id/quotes", "/api/admin/users/:id/addresses", "/api/admin/users/:id/ratings",
    "/api/admin/workspace-layout", "/api/admin/platform-roles"], isAuthenticated, (_req, res) =>
    res.json({ quotes: [], addresses: [], receivedRatings: [], givenRatings: [], roles: [], layout: [] }));
  app.use("/api", registerCompanyRouter());
  // Representative protected work and switching endpoints: the global real
  // bridge must reject before any route (regardless of its chosen profile).
  let writes = 0;
  app.get("/api/private/read", isAuthenticated, (_req, res) => res.json({ private: true }));
  app.post(["/api/private/write", "/api/admin/active-platform-role", "/api/profile/switch", "/api/company/switch"],
    isAuthenticated, (_req, res) => { writes++; res.json({ success: true }); });
  return { app, db, writes: () => writes };
}
