import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { sql } from "drizzle-orm";
import { getAccountDatabase, closeAccountDatabase, pool } from "./db";
import { registerCompanyRouter } from "./companyRouter";
import { storage } from "./storage";

test("reachable company and compatible Mover writes reject blank names without blocking unrelated historical updates", async () => {
  const db = getAccountDatabase();
  await db.execute(sql`INSERT INTO users(id,email) VALUES('name-admin','name-admin@example.test'),('name-owner','name-owner@example.test')`);
  await db.execute(sql`INSERT INTO admin_permissions(user_id,is_super_admin,can_manage_movers) VALUES('name-admin',true,true)`);
  await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES('name-admin','admin'),('name-owner','mover'),('name-owner','client')`);
  await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name,partner_status) VALUES('name-company','name-owner','   ','active')`);
  await db.execute(sql`INSERT INTO companies(id,name,classification,mover_profile_id,owner_user_id)
    VALUES('name-company','   ','both','name-company','name-owner')`);
  await db.execute(sql`INSERT INTO partner_company_memberships(company_id,user_id,role,status)
    VALUES('name-company','name-owner','owner','active')`);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).clerkLocalUserId = req.headers["x-test-user"] || "name-admin";
    (req as any).session = { activePartnerCompanyId: "name-company" };
    next();
  });
  app.use("/api", registerCompanyRouter());
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const { port } = server.address() as { port: number };
  const write = (path: string, body: object, method = "PATCH", user = "name-admin") =>
    fetch(`http://127.0.0.1:${port}/api${path}`, { method,
      headers: { "Content-Type": "application/json", "x-test-user": user }, body: JSON.stringify(body) });
  try {
    for (const name of [null, "", "     ", "\t\n"]) {
      for (const [path, field, user] of [
        ["/admin/companies/name-company", "name", "name-admin"],
        ["/admin/partner/companies/name-company", "companyName", "name-admin"],
        ["/partner/company", "companyName", "name-owner"],
      ]) assert.equal((await write(path, { [field]: name }, "PATCH", user)).status, 400, path);
      assert.equal((await write("/admin/companies", { name, classification: "partner", ownerUserId: "name-owner" }, "POST")).status, 400);
      assert.equal((await write("/admin/partner/companies", { companyName: name, initialOwnerUserId: "name-owner" }, "POST")).status, 400);
      assert.equal((await write("/client/companies", { name, requestId: "synthetic-request-0001", confirmed: true }, "POST", "name-owner")).status, 400);
      await assert.rejects(() => storage.createMoverProfile({ userId: "name-owner", companyName: name as any }), /nonblank/);
      await assert.rejects(() => storage.updateMoverProfileById("name-company", { companyName: name as any }), /nonblank/);
      await assert.rejects(() => storage.updateMoverProfile("name-owner", { companyName: name as any }), /nonblank/);
      await assert.rejects(() => storage.insertTableRow("mover_profiles", { companyName: name, userId: "name-owner" }), /nonblank/);
      await assert.rejects(() => storage.updateTableRow("mover_profiles", "name-company", { companyName: name }), /nonblank/);
    }
    for (const [path, body, user] of [
      ["/admin/companies/name-company", { isActive: true }, "name-admin"],
      ["/admin/partner/companies/name-company", { description: "Admin partial update" }, "name-admin"],
      ["/partner/company", { description: "Partner partial update" }, "name-owner"],
    ] as const) assert.equal((await write(path, body, "PATCH", user)).status, 200, path);
    assert.equal((await db.execute(sql`SELECT name FROM companies WHERE id='name-company'`)).rows[0].name, "   ");
    await storage.updateMoverProfileById("name-company", { description: "Storage partial update" });
    await storage.updateTableRow("mover_profiles", "name-company", { description: "Browser partial update" });
    assert.equal((await db.execute(sql`SELECT company_name FROM mover_profiles WHERE id='name-company'`)).rows[0].company_name, "   ");
    for (const name of ["Named Company", "  Padded Company  "]) {
      assert.equal((await write("/admin/companies/name-company", { name })).status, 200);
      assert.equal((await write("/admin/partner/companies/name-company", { companyName: name })).status, 200);
      assert.equal((await write("/partner/company", { companyName: name }, "PATCH", "name-owner")).status, 200);
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase();
    await pool.end();
  }
});
