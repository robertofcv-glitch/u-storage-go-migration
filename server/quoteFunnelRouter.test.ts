import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { db, pool } from "./db";
import { users, userRoles, adminPermissions } from "@shared/schema";
import { registerQuoteFunnelRouter } from "./quoteFunnelRouter";

test.after(async () => pool.end());
test("funnel API enforces real roles/modules, rejects filter bypasses, returns no private quote details", async () => {
  const [admin, sales, customer, partner] = await db.insert(users).values(
    ["admin", "sales", "client", "mover"].map(name => ({ email: `funnel-${name}@example.test`, userType: name }))).returning();
  await db.insert(userRoles).values([
    { userId: admin.id, role: "admin" }, { userId: sales.id, role: "ventas" },
    { userId: customer.id, role: "client" }, { userId: partner.id, role: "mover" },
  ]);
  await db.insert(adminPermissions).values([{ userId: admin.id, isSuperAdmin: true }, { userId: sales.id, canManageQuotes: true }]);
  const app = express();
  // Only the disposable HTTP test harness supplies synthetic authenticated IDs.
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", registerQuoteFunnelRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/admin/analytics/quote-funnel`;
  const request = (user?: string, query = "") => fetch(url + query, { headers: user ? { "x-fixture-user": user } : {} });
  try {
    assert.equal((await request()).status, 401);
    for (const user of [sales.id, customer.id, partner.id]) assert.equal((await request(user)).status, 403);
    assert.equal((await request(admin.id, "?attribution=invalid")).status, 400);
    assert.equal((await request(admin.id, "?from=2026-02-30")).status, 400);
    assert.equal((await request(admin.id, "?from=2026-10-03&to=2026-10-01")).status, 400);
    assert.equal((await request(admin.id, "?owner=a&owner=b")).status, 400);
    const ok = await request(admin.id);
    assert.equal(ok.status, 200); assert.equal(ok.headers.get("cache-control"), "no-store");
    const body = await ok.json();
    assert.ok(Array.isArray(body.stages)); assert.ok(Array.isArray(body.disclosures));
    for (const key of ["contactEmail", "evidenceReference", "hostedUrl", "fromAddress", "adminNotes"])
      assert.equal(JSON.stringify(body).includes(`"${key}"`), false);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
