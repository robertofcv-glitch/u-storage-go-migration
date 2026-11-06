import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { db as generalDb, pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { getCompanyMemberships } from "./companyAuthorization";
import { registerCompanyRouter } from "./companyRouter";
import { installPrivateConsole } from "./privateLogging";
import { activityLogs, adminPermissions, companies, companyMemberships, moverProfiles,
  partnerCompanyMemberships, platformRoles, platformRoleModules, users, userRoles, authIdentities } from "@shared/schema";

test("administrative Mover creation: eligibility, atomicity, schema compatibility and safe failures", { timeout: 90_000 }, async t => {
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.FRESH_LAUNCH_MODE = "false";
  // Match the deployed launch restriction; NODE_ENV=test otherwise leaves the
  // general pool writable and would conceal accidental use of that pool.
  pool.options.options = "-c default_transaction_read_only=on";
  const db = getAccountDatabase();
  await db.execute(sql.raw(await readFile("migrations/admin_deletion_operations.sql", "utf8")));
  const admin = randomUUID(), owner = randomUUID(), disabled = randomUUID(), recovering = randomUUID(), historical = randomUUID();
  for (const id of [admin, owner, disabled, recovering, historical]) {
    await db.insert(users).values({ id, email: `${id}@example.test`, fullName: "Synthetic Owner", isActive: id !== disabled });
    await db.insert(authIdentities).values({ subject: `synthetic-${id}`, userId: id, initialVerifiedEmail: `${id}@example.test` });
  }
  await db.insert(userRoles).values({ userId: admin, role: "super_admin", isActive: true });
  await db.insert(adminPermissions).values({ userId: admin, isSuperAdmin: true });
  for (const [id, state] of [[recovering, "review"], [historical, "completed"]]) {
    await db.execute(sql`INSERT INTO admin_deletion_operations(id,kind,target_id,actor_id,state,reason,details)
      VALUES (${randomUUID()},'users',${id},${admin},${state},'synthetic','{}')`);
  }
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.headers["x-test-user"];
    req.session = {};
    next();
  });
  app.use("/api", registerCompanyRouter());
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const request = async (path: string, body?: unknown, user: string | null = admin) => {
    const response = await fetch(`${base}${path}`, { method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...(user ? { "x-test-user": user } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  const create = (extra: object = {}) => request("/admin/companies", { name: "Synthetic Mover", classification: "partner", ownerUserId: owner, ...extra });
  const counts = async () => {
    const result: Record<string, number> = {};
    for (const table of ["mover_profiles", "companies", "partner_company_memberships", "company_memberships", "activity_logs"]) {
      result[table] = Number((await db.execute(sql.raw(`SELECT count(*) AS n FROM ${table}`))).rows[0].n);
    }
    return result;
  };
  try {
    await t.test("general pool reproduces the production owner-lock failure and stays read-only", async () => {
      assert.equal((await generalDb.execute(sql`SHOW transaction_read_only`)).rows[0].transaction_read_only, "on");
      await assert.rejects(
        generalDb.transaction(tx => tx.select({ id: users.id }).from(users).where(eq(users.id, owner)).for("update")),
        (error: any) => error.code === "25006" || error.cause?.code === "25006",
      );
      assert.equal((await getCompanyMemberships(owner)).length, 0);
    });
    await t.test("only eligible accounts, same module guard as creation, no user-directory permission needed", async () => {
      const result = await request("/admin/organization/mover-owners");
      assert.equal(result.status, 200);
      const ids = result.body.users.map((u: any) => u.id);
      assert.ok(ids.includes(owner));
      for (const id of [disabled, recovering, historical]) assert.ok(!ids.includes(id));
      assert.deepEqual(Object.keys(result.body.users[0]).sort(), ["email", "firstName", "fullName", "id", "lastName"]);
      assert.equal((await request("/admin/organization/mover-owners", undefined, owner)).status, 403);
      assert.equal((await request("/admin/organization/mover-owners", undefined, null)).status, 401);
    });
    await t.test("one company, matching owner relationships and audit; repeated owner is permitted without sync triggers", async () => {
      for (let i = 0; i < 2; i++) {
        const before = await counts();
        const result = await create();
        assert.equal(result.status, 201, JSON.stringify(result.body));
        const after = await counts();
        for (const key of Object.keys(before)) assert.equal(after[key], before[key] + 1, key);
        const id = result.body.id;
        assert.equal(result.body.ownerUserId, owner);
        assert.equal(result.body.moverProfileId, id);
        const [canonical] = await db.select().from(companyMemberships).where(eq(companyMemberships.companyId, id));
        const [legacy] = await db.select().from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.companyId, id));
        assert.equal(canonical.id, legacy.id);
        assert.equal(canonical.userId, owner);
        assert.equal(canonical.role, "owner");
        assert.equal(canonical.status, "active");
        const memberships = await getCompanyMemberships(owner);
        assert.ok(memberships.some(row => row.company.id === id && row.membership.role === "owner"),
          "New ownership immediately enables membership-derived Socio access");
        assert.equal((await db.select().from(userRoles).where(eq(userRoles.userId, owner))).length, 0,
          "An owner needs no pre-existing Socio or platform role");
        const directory = await request("/admin/organization/companies");
        assert.ok(directory.body.organizations.some((c: any) => c.id === id && c.owner.id === owner && c.memberCount === 1));
      }
    });
    await t.test("Companies-only operator can pick and create without acquiring user-directory authority", async () => {
      const operator = randomUUID();
      await db.insert(users).values({ id: operator, email: `${operator}@example.test` });
      const [role] = await db.insert(platformRoles).values({ slug: "mover-creator", name: "Companies only" }).returning();
      await db.insert(platformRoleModules).values(["module:companies", "action:companies:manage"].map(moduleKey => ({ roleId: role.id, moduleKey })));
      await db.insert(userRoles).values([{ userId: operator, role: "admin" }, { userId: operator, role: role.slug }]);
      assert.equal((await request("/admin/organization/mover-owners", undefined, operator)).status, 200);
      assert.equal((await request("/admin/organization/users", undefined, operator)).status, 403);
      assert.equal((await request("/admin/companies", { name: "Companies-only Mover", classification: "partner", ownerUserId: owner }, operator)).status, 201);
    });
    await t.test("malformed, denied, stale, disabled and deletion-recovery selections have no side effects", async () => {
      const before = await counts();
      for (const extra of [{ name: {} }, { name: " " }, { name: "x".repeat(201) }, { ownerUserId: [] }, { ownerUserId: "" }]) {
        assert.equal((await create(extra)).status, 400);
      }
      for (const ownerUserId of [randomUUID(), disabled, recovering, historical]) {
        const result = await create({ ownerUserId });
        assert.equal(result.status, 409);
        assert.equal(result.body.code, "OWNER_UNAVAILABLE");
      }
      const stale = randomUUID();
      await db.insert(users).values({ id: stale, email: `${stale}@example.test` });
      await db.insert(authIdentities).values({ subject: `synthetic-${stale}`, userId: stale, initialVerifiedEmail: `${stale}@example.test` });
      assert.ok((await request("/admin/organization/mover-owners")).body.users.some((u: any) => u.id === stale));
      await db.delete(authIdentities).where(eq(authIdentities.userId, stale));
      await db.delete(users).where(eq(users.id, stale));
      assert.equal((await create({ ownerUserId: stale })).body.code, "OWNER_UNAVAILABLE");
      assert.equal((await create({ classification: "both" })).status, 400);
      assert.equal((await request("/admin/companies", { name: "Denied", classification: "partner", ownerUserId: owner }, owner)).status, 403);
      assert.equal((await request("/admin/companies", { name: "Denied", classification: "partner", ownerUserId: owner }, null)).status, 401);
      assert.deepEqual(await counts(), before);
    });
    await t.test("reproduce ORM profile insert failure for an unavailable optional column; core creation remains compatible", async () => {
      // Controlled old-schema fixture, not a claim about the unavailable original
      // production incident. DEFAULT/RETURNING * references optional columns.
      await db.execute(sql`ALTER TABLE mover_profiles DROP COLUMN operating_schedule`);
      try {
        await assert.rejects(db.insert(moverProfiles).values({ userId: owner, companyName: "Old ORM" }).returning(),
          (error: any) => error.cause?.code === "42703");
        assert.equal((await create()).status, 201);
      } finally {
        await db.execute(sql`ALTER TABLE mover_profiles ADD COLUMN operating_schedule jsonb`);
      }
    });
    await t.test("core membership insert without personnel also works before sync triggers are installed", async () => {
      await db.execute(sql`ALTER TABLE partner_company_memberships DROP COLUMN personnel_id`);
      try {
        const before = await counts();
        assert.equal((await create()).status, 201);
        const after = await counts();
        for (const key of Object.keys(before)) assert.equal(after[key], before[key] + 1, key);
        assert.equal((await create({ classification: "client" })).status, 201);
      } finally {
        await db.execute(sql`ALTER TABLE partner_company_memberships ADD COLUMN personnel_id varchar`);
      }
    });
    await t.test("profile, membership and audit failures roll back every record without leaking SQL or personal data", async () => {
      for (const table of ["mover_profiles", "companies", "partner_company_memberships", "company_memberships", "activity_logs"]) {
        await db.execute(sql.raw(`CREATE OR REPLACE FUNCTION fail_mover_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'INSERT SQL parameters secret-account@example.test' USING ERRCODE='23505'; END $$;
          CREATE TRIGGER fail_mover_fixture BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION fail_mover_fixture()`));
        const before = await counts(), logs: string[] = [];
        const restore = installPrivateConsole(line => logs.push(line));
        try {
          const result = await create();
          assert.equal(result.status, 409);
          assert.equal(result.body.code, "MOVER_CONFLICT");
          assert.match(result.body.supportRef, /^[0-9a-f-]{36}$/);
          assert.deepEqual(await counts(), before);
          const output = JSON.stringify(result.body) + logs.join("\n");
          for (const forbidden of ["INSERT SQL", "parameters", "secret-account", owner, admin]) assert.ok(!output.includes(forbidden), forbidden);
          const stage = table === "mover_profiles" ? "mover-profile-insert" : table === "companies" ? "mover-company-insert" :
            table === "activity_logs" ? "mover-audit-insert" : "mover-membership-insert";
          assert.ok(logs.some(line => line.includes(`"stage":"${stage}"`) && line.includes('"code":"23505"') && line.includes(result.body.supportRef)));
        } finally {
          restore();
          await db.execute(sql.raw(`DROP TRIGGER fail_mover_fixture ON ${table}; DROP FUNCTION fail_mover_fixture()`));
        }
      }
    });
    await t.test("general server and read-only failures are sanitized and atomic", async () => {
      const before = await counts();
      await db.execute(sql`CREATE OR REPLACE FUNCTION fail_mover_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'private SQL data' USING ERRCODE='25006'; END $$;
        CREATE TRIGGER fail_mover_fixture BEFORE INSERT ON mover_profiles FOR EACH ROW EXECUTE FUNCTION fail_mover_fixture()`);
      try {
        const result = await create();
        assert.equal(result.status, 500);
        assert.equal(result.body.code, "MOVER_CREATE_FAILED");
        assert.ok(!JSON.stringify(result.body).includes("private SQL"));
        assert.deepEqual(await counts(), before);
      } finally {
        await db.execute(sql`DROP TRIGGER fail_mover_fixture ON mover_profiles; DROP FUNCTION fail_mover_fixture()`);
      }
    });
    await t.test("reviewed bidirectional triggers do not duplicate owner memberships", async () => {
      await db.execute(sql.raw(await readFile("migrations/0003_generalized_companies.sql", "utf8")));
      const before = await counts();
      assert.equal((await create()).status, 201);
      const after = await counts();
      for (const key of Object.keys(before)) assert.equal(after[key], before[key] + 1, key);
    });
    await t.test("approved core membership schema without optional personnel supports both creation types and sync triggers", async () => {
      await db.execute(sql`ALTER TABLE partner_company_memberships DROP COLUMN personnel_id`);
      try {
        await assert.rejects(db.insert(partnerCompanyMemberships).values({
          companyId: randomUUID(), userId: owner, role: "owner", status: "active",
        }), (error: any) => error.cause?.code === "42703");
        for (const classification of ["client", "partner"]) {
          const before = await counts();
          const result = await create({ classification });
          assert.equal(result.status, 201, JSON.stringify(result.body));
          const after = await counts();
          for (const key of Object.keys(before)) {
            const operational = ["mover_profiles", "partner_company_memberships"].includes(key);
            assert.equal(after[key], before[key] + (operational && classification === "client" ? 0 : 1), key);
          }
          const canonical = (await db.select().from(companyMemberships).where(eq(companyMemberships.companyId, result.body.id)))[0];
          if (classification === "partner") {
            const legacy = (await db.execute(sql`SELECT id, user_id FROM partner_company_memberships WHERE company_id=${result.body.id}`)).rows;
            assert.equal(legacy.length, 1);
            assert.equal(legacy[0].id, canonical.id);
            assert.equal(legacy[0].user_id, owner);
          }
          const capability = await request(`/admin/companies/${result.body.id}/invitation-personnel`);
          assert.equal(capability.status, 503);
          assert.equal(capability.body.code, "PARTNER_TEAM_SCHEMA_UNAVAILABLE");
        }
      } finally {
        await db.execute(sql`ALTER TABLE partner_company_memberships ADD COLUMN personnel_id varchar`);
      }
    });
    await t.test("both creation types exclude unregistered history, unclaimed prospects and deletion-recovery owners", async () => {
      const prospect = randomUUID();
      await db.insert(users).values({ id: prospect, fullName: "Retained prospect", email: null });
      await db.execute(sql`INSERT INTO client_prospects(user_id,state,source,email)
        VALUES (${prospect},'unclaimed','quote_intake_v1','retained@example.test')`);
      const retained = randomUUID();
      await db.insert(users).values({ id: retained, isActive: true, email: "historical@example.test" });
      // Keep these records for history/claiming, but neither is a registered owner.
      const ownerChoices = (await request("/admin/organization/mover-owners")).body.users;
      for (const id of [prospect, retained]) assert.ok(!ownerChoices.some((u: any) => u.id === id));
      const inProgress = [];
      for (const state of ["provider_pending", "provider_deleted"]) {
        const id = randomUUID();
        // Model retained recovery rows even if a failed earlier cleanup left
        // the local active flag unchanged: the ledger is still authoritative.
        await db.insert(users).values({ id, isActive: true });
        await db.insert(authIdentities).values({ subject: `synthetic-${id}`, userId: id, initialVerifiedEmail: `${id}@example.test` });
        await db.execute(sql`INSERT INTO admin_deletion_operations(id,kind,target_id,actor_id,state,reason,details)
          VALUES (${randomUUID()},'users',${id},${admin},${state},'synthetic','{}')`);
        inProgress.push(id);
      }
      const choices = await request("/admin/organization/mover-owners");
      for (const id of inProgress) assert.ok(!choices.body.users.some((u: any) => u.id === id));
      for (const classification of ["client", "partner"]) {
        const before = await counts();
        for (const ownerUserId of [disabled, recovering, historical, prospect, retained, ...inProgress, randomUUID()]) {
          const result = await create({ classification, ownerUserId });
          assert.equal(result.status, 409);
          assert.equal(result.body.code, "OWNER_UNAVAILABLE");
          assert.match(result.body.supportRef, /^[0-9a-f-]{36}$/);
        }
        assert.deepEqual(await counts(), before);
      }
      // Claiming a retained account makes it eligible; a platform role does not.
      await db.insert(authIdentities).values({ subject: `synthetic-${prospect}`, userId: prospect, initialVerifiedEmail: "retained@example.test" });
      assert.ok((await request("/admin/organization/mover-owners")).body.users.some((u: any) => u.id === prospect));
      assert.equal((await create({ classification: "partner", ownerUserId: prospect })).status, 201);
    });
    await t.test("losing the sign-in binding invalidates a previously selectable owner without deleting history", async () => {
      const id = randomUUID();
      await db.insert(users).values({ id, isActive: true, email: `${id}@example.test` });
      await db.insert(authIdentities).values({ subject: `synthetic-${id}`, userId: id, initialVerifiedEmail: `${id}@example.test` });
      assert.ok((await request("/admin/organization/mover-owners")).body.users.some((u: any) => u.id === id));
      await db.delete(authIdentities).where(eq(authIdentities.userId, id));
      const before = await counts();
      assert.ok(!(await request("/admin/organization/mover-owners")).body.users.some((u: any) => u.id === id));
      for (const classification of ["client", "partner"])
        assert.equal((await create({ classification, ownerUserId: id })).body.code, "OWNER_UNAVAILABLE");
      assert.deepEqual(await counts(), before);
      assert.ok(await db.query.users.findFirst({ where: eq(users.id, id) }), "Retained history is not purged by owner filtering");
    });
    await t.test("both creation types wait for concurrent owner deactivation/removal and commit no partial company", async () => {
      for (const classification of ["client", "partner"]) {
        for (const action of ["deactivate", "remove"]) {
        const stale = randomUUID();
        await db.insert(users).values({ id: stale, email: `${stale}@example.test` });
        await db.insert(authIdentities).values({ subject: `synthetic-${stale}`, userId: stale, initialVerifiedEmail: `${stale}@example.test` });
        assert.ok((await request("/admin/organization/mover-owners")).body.users.some((u: any) => u.id === stale));
        const before = await counts();
        let pending!: ReturnType<typeof create>;
        await db.transaction(async tx => {
          if (action === "remove") {
            await tx.delete(authIdentities).where(eq(authIdentities.userId, stale));
            await tx.delete(users).where(eq(users.id, stale));
          }
          else await tx.update(users).set({ isActive: false }).where(eq(users.id, stale));
          pending = create({ classification, ownerUserId: stale });
          // Observe the actual row-lock wait, not a timing assumption.
          let waiting = false;
          for (let i = 0; i < 100; i++) {
            const rows = await db.execute(sql`SELECT 1 FROM pg_stat_activity
              WHERE datname=current_database() AND wait_event_type='Lock'
              AND query LIKE '%"users"%' AND query LIKE '%for update%'`);
            if (rows.rows.length) { waiting = true; break; }
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          assert.ok(waiting, "Creation must serialize with the owner lifecycle update");
        });
        assert.equal((await pending).body.code, "OWNER_UNAVAILABLE");
        assert.deepEqual(await counts(), before);
        }
      }
    });
    await t.test("client membership and audit failures are sanitized and rolled back on the scoped writer", async () => {
      for (const table of ["company_memberships", "activity_logs"]) {
        await db.execute(sql.raw(`CREATE OR REPLACE FUNCTION fail_client_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'private SQL account params' USING ERRCODE='23505'; END $$;
          CREATE TRIGGER fail_client_fixture BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION fail_client_fixture()`));
        const before = await counts();
        try {
          const result = await create({ classification: "client" });
          assert.equal(result.status, 409);
          assert.equal(result.body.code, "CLIENT_CONFLICT");
          assert.match(result.body.supportRef, /^[0-9a-f-]{36}$/);
          assert.ok(!JSON.stringify(result.body).includes("private SQL"));
          assert.deepEqual(await counts(), before);
        } finally {
          await db.execute(sql.raw(`DROP TRIGGER fail_client_fixture ON ${table}; DROP FUNCTION fail_client_fixture()`));
        }
      }
    });
    await t.test("successful provisioning never releases general writes", async () => {
      assert.equal((await generalDb.execute(sql`SHOW transaction_read_only`)).rows[0].transaction_read_only, "on");
      await assert.rejects(
        generalDb.update(users).set({ fullName: "Must not persist" }).where(eq(users.id, owner)),
        (error: any) => error.code === "25006" || error.cause?.code === "25006",
      );
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase();
    await pool.end();
  }
});
