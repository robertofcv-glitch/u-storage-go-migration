import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { registerDispatchRouter } from "./dispatchRouter";
import { assertPersonnelCommandReady, FleetSchemaUnavailable } from "./fleetReadiness";
import { users, companies, moverProfiles, partnerCompanyMemberships, companyMemberships, partnerCrews, personnelEvents } from "@shared/schema";

test("partial personnel installation never admits commands; reviewed repair is atomic and repeatable", { timeout: 120000 }, async () => {
  const [owner, admin, viewer] = await db.insert(users).values(["owner", "admin", "viewer"].map(name => ({
    email: `${name}@personnel-readiness.test`, isActive: true,
  }))).returning();
  const [company] = await db.insert(moverProfiles).values({
    userId: owner.id, companyName: "Personnel readiness", partnerStatus: "active", onboardingComplete: true,
  }).returning();
  await db.insert(companies).values({ id: company.id, name: company.companyName, classification: "partner", ownerUserId: owner.id, moverProfileId: company.id });
  for (const [user, role] of [[owner, "owner"], [admin, "admin"], [viewer, "viewer"]] as const) {
    const [member] = await db.insert(partnerCompanyMemberships).values({ companyId: company.id, userId: user.id, role, status: "active" }).returning();
    await db.insert(companyMemberships).values({ ...member });
  }
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-test-user") || owner.id;
    req.session = { activePartnerCompanyId: company.id };
    next();
  });
  app.use("/api", registerDispatchRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address() as { port: number };
  const request = (path: string, method = "GET", body?: unknown, actor = owner.id) =>
    fetch(`http://127.0.0.1:${address.port}/api/partner/dispatch/${path}`, {
      method, headers: { "content-type": "application/json", "x-test-user": actor, "X-Partner-Company": company.id },
      ...(body ? { body: JSON.stringify({ ...body as object, expectedCompanyId: company.id }) } : {}),
    });
  const body = { name: "Existing individual", role: "driver", identityKind: "individual" };
  const client = await pool.connect();
  try {
    // ORM-created columns are not evidence of installed write protections.
    assert.equal((await request("crews", "POST", body)).status, 503);
    assert.equal((await request("crews", "POST", body, viewer.id)).status, 403, "authorization precedes catalog disclosure");
    assert.equal((await db.select().from(partnerCrews)).length, 0);
    await client.query(await readFile("migrations/0060_operational_personnel.sql", "utf8"));

    // Ambiguous retained mappings abort the whole team migration, not a partial
    // installation with columns but no identity guards.
    await client.query("DROP INDEX IF EXISTS uq_partner_individual_account");
    await db.insert(partnerCrews).values([1, 2].map(n => ({
      ...body, name: `Ambiguous ${n}`, moverProfileId: company.id, memberUserId: owner.id,
    })));
    const team = await readFile("migrations/0061_partner_team_access.sql", "utf8");
    await assert.rejects(client.query(team), /unique|duplicate/i);
    await client.query("ROLLBACK");
    assert.equal((await client.query("SELECT to_regprocedure('public.guard_partner_personnel_identity()') IS NULL AS absent")).rows[0].absent, true);
    await db.delete(partnerCrews).where(eq(partnerCrews.moverProfileId, company.id));
    await client.query(team);
    await client.query(team);
    await assertPersonnelCommandReady("personnel-command");
    const savedResponse = await request("crews", "POST", body, admin.id);
    assert.equal(savedResponse.status, 201, await savedResponse.clone().text());
    const saved = await savedResponse.json();
    assert.equal((await request("personnel")).status, 200);

    for (const trigger of [
      ["partner_crews", "trg_partner_personnel_identity", "crews", "POST", body],
      ["personnel_events", "personnel_history_guard", `personnel/${saved.id}/schedule`, "PATCH", { weeklyHours: [] }],
      ["crew_availability_windows", "personnel_window_guard", "crew-availability", "POST", { crewId: saved.id, startsAt: "2040-01-02T14:00:00Z", endsAt: "2040-01-02T16:00:00Z" }],
      ["personnel_allocations", "personnel_allocation_guard", "personnel-allocations/preview", "POST", {}],
    ] as const) {
      const [table, name, path, method, input] = trigger;
      await client.query(`ALTER TABLE ${table} DISABLE TRIGGER ${name}`);
      const events = await db.select().from(personnelEvents);
      assert.equal((await request(path, method, input)).status, 503, name);
      assert.deepEqual(await db.select().from(personnelEvents), events, "no partial audit or mutation");
      assert.equal((await request("crews")).status, 200, "read-only directory remains available");
      await client.query(`ALTER TABLE ${table} ENABLE TRIGGER ${name}`);
    }
    // A same-named trigger calling an unrelated/no-op function is not readiness.
    await client.query("CREATE FUNCTION synthetic_noop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$");
    await client.query("DROP TRIGGER personnel_window_guard ON crew_availability_windows");
    await client.query("CREATE TRIGGER personnel_window_guard BEFORE INSERT OR UPDATE ON crew_availability_windows FOR EACH ROW EXECUTE FUNCTION synthetic_noop()");
    await assert.rejects(assertPersonnelCommandReady("personnel-window-command"), FleetSchemaUnavailable);
    await client.query(await readFile("migrations/0060_operational_personnel.sql", "utf8"));
    await assertPersonnelCommandReady("personnel-window-command");
    // Absent helper is detected without ever calling it.
    await client.query("DROP FUNCTION personnel_allocation_guard() CASCADE");
    await assert.rejects(assertPersonnelCommandReady("personnel-allocation-command"), FleetSchemaUnavailable);
    await client.query(await readFile("migrations/0060_operational_personnel.sql", "utf8"));
    await assertPersonnelCommandReady("personnel-allocation-command");
    // Both list errors share one opaque cause, not a raw schema disclosure.
    await client.query("ALTER TABLE partner_crews RENAME COLUMN phone TO synthetic_phone");
    const first = await (await request("crews")).json(), second = await (await request("personnel")).json();
    assert.equal(first.problemKey, second.problemKey);
    assert.match(first.problemKey, /^[a-f0-9]{24}$/);
    assert.notEqual(first.supportReference, second.supportReference);
    assert.equal(JSON.stringify(first).includes("partner_crews"), false);
    await client.query("ALTER TABLE partner_crews RENAME COLUMN synthetic_phone TO phone");
    await assertPersonnelCommandReady("personnel-command");
    assert.equal((await request("personnel")).status, 200, "recovery needs no profile save or activation");
  } finally {
    client.release();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
