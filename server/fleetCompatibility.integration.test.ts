import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { drizzle } from "drizzle-orm/node-postgres";
import { db, pool } from "./db";
import { registerDispatchRouter, dispatchErrors } from "./dispatchRouter";
import { moverProfiles, companies, users, partnerCompanyMemberships, companyMemberships } from "@shared/schema";
import { fleetReadColumns, type FleetReadFeature } from "./fleetReadContract";
import { assertFleetReadReady, FleetSchemaUnavailable } from "./fleetReadiness";
import { installPrivateConsole } from "./privateLogging";
import { partnerPersonnelSchemaReady } from "./partnerTeamReadiness";
import { fleetReadPreparationStatements, assertFleetPreparationIdentitySafe } from "./testSupport/fleetPreparation";

test("retained production-shaped fleet recovers additively without inventing identity, promises or bookings", { timeout: 120000 }, async () => {
  const [owner, other] = await db.insert(users).values([
    { email: "fleet-owner@example.test" }, { email: "fleet-other@example.test" },
  ]).returning();
  const [company, elsewhere] = await db.insert(moverProfiles).values([
    { userId: owner.id, companyName: "Retained company", partnerStatus: "active", onboardingComplete: true },
    { userId: other.id, companyName: "Foreign company", partnerStatus: "active", onboardingComplete: true },
  ]).returning();
  for (const [p, u] of [[company, owner], [elsewhere, other]]) {
    await db.insert(companies).values({ id: p.id, name: p.companyName, classification: "partner", moverProfileId: p.id, ownerUserId: u.id });
    const [member] = await db.insert(partnerCompanyMemberships).values({ companyId: p.id, userId: u.id, role: "owner", status: "active" }).returning();
    await db.insert(companyMemberships).values({ id: member.id, companyId: p.id, userId: u.id, role: "owner", status: "active" });
  }
  const client = await pool.connect();
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-fixture-user") || owner.id;
    req.session = { activePartnerCompanyId: req.header("x-fixture-company") || company.id };
    next();
  });
  app.use("/api", registerDispatchRouter());
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}/api/partner/dispatch`;
  const request = async (path: string, companyId = company.id, userId = owner.id) => {
    const response = await fetch(`${base}/${path}`, { headers: { "x-fixture-company": companyId, "x-fixture-user": userId } });
    return { status: response.status, body: await response.json() as any };
  };
  const added = [
    "make", "model", "availability_pattern", "availability_revision",
    "identity_kind", "phone", "email", "license_class", "license_expires_on", "operational_notes",
    "weekly_hours", "account_binding_id", "removed_at", "personnel_id", "vehicle_id", "source",
    "sourcing_commitment_id",
  ];
  const retainedTables = ["partner_vehicles", "partner_crews", "partner_company_memberships", "company_memberships",
    "vehicle_availability_windows", "crew_availability_windows", "dispatch_assignments", "assignment_crews",
    "assignment_vehicles", "assignment_reservations", "crew_assignment_reservations", "quotes", "mover_profiles"];
  const snapshot = async () => {
    const result: Record<string, unknown> = {};
    for (const table of retainedTables) result[table] = (await client.query(
      `SELECT to_jsonb(t) - $1::text[] AS row FROM ${table} t ORDER BY id`, [added])).rows;
    return result;
  };
  const lines: string[] = [];
  let restore = () => {};
  try {
    // Downgrade ONLY the disposable fixture to the verified workspace shape.
    await client.query(`DROP TABLE vehicle_schedule_events, personnel_events, personnel_allocations;
      ALTER TABLE partner_vehicles DROP COLUMN make, DROP COLUMN model, DROP COLUMN availability_pattern, DROP COLUMN availability_revision;
      ALTER TABLE partner_crews DROP COLUMN identity_kind, DROP COLUMN phone, DROP COLUMN email,
        DROP COLUMN license_class, DROP COLUMN license_expires_on, DROP COLUMN operational_notes,
        DROP COLUMN weekly_hours, DROP COLUMN account_binding_id;
      ALTER TABLE crew_availability_windows DROP COLUMN removed_at;
      ALTER TABLE partner_company_memberships DROP COLUMN personnel_id CASCADE;
      ALTER TABLE assignment_crews DROP COLUMN vehicle_id, DROP COLUMN source;
      ALTER TABLE dispatch_assignments DROP COLUMN sourcing_commitment_id;
      ALTER TABLE partner_documents DROP COLUMN crew_id;
    `);
    await client.query(`INSERT INTO partner_vehicles(id,mover_profile_id,name) VALUES ('retained-vehicle',$1,'Retained vehicle'),('foreign-vehicle',$2,'Foreign vehicle');
    `, [company.id, elsewhere.id]);
    await client.query("INSERT INTO partner_crews(id,mover_profile_id,name) VALUES ('retained-person',$1,'Retained crew')", [company.id]);
    await client.query(`INSERT INTO vehicle_availability_windows(vehicle_id,starts_at,ends_at,is_available)
      VALUES ('retained-vehicle','2040-01-02 14:00','2040-01-02 23:00',true),
      ('retained-vehicle','2040-01-02 16:00','2040-01-02 17:00',false)`);
    await client.query(`INSERT INTO crew_availability_windows(crew_id,starts_at,ends_at)
      VALUES ('retained-person','2040-01-02 14:00','2040-01-02 23:00')`);
    await client.query(`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode)
      VALUES ('retained-quote','Synthetic origin','Synthetic destination','small','general_point_to_point')`);
    await client.query(`INSERT INTO dispatch_assignments(id,quote_id,mover_profile_id,starts_at,ends_at,status)
      VALUES ('retained-assignment','retained-quote',$1,'2040-01-02 18:00','2040-01-02 19:00','accepted')`, [company.id]);
    await client.query(`INSERT INTO assignment_vehicles(assignment_id,vehicle_id) VALUES ('retained-assignment','retained-vehicle');
      INSERT INTO assignment_crews(assignment_id,crew_id) VALUES ('retained-assignment','retained-person');
      INSERT INTO assignment_reservations(assignment_id,vehicle_id,starts_at,ends_at,status)
        VALUES ('retained-assignment','retained-vehicle','2040-01-02 18:00','2040-01-02 19:00','confirmed');
      INSERT INTO crew_assignment_reservations(assignment_id,crew_id,starts_at,ends_at,status)
        VALUES ('retained-assignment','retained-person','2040-01-02 18:00','2040-01-02 19:00','confirmed')`);
    const before = await snapshot();
    const range = "from=2040-01-02T00:00Z&to=2040-01-03T00:00Z";
    const paths = ["fleet", "crews", "personnel", "personnel-schedules", "personnel-allocations",
      "availability", "crew-availability", `effective-availability?${range}`, `calendar?${range}`];
    restore = installPrivateConsole(line => lines.push(line));
    for (const path of paths) {
      const response = await request(path);
      assert.equal(response.status, 503, path);
      assert.equal(response.body.code, "DISPATCH_SCHEMA_UNAVAILABLE");
      assert.match(response.body.supportReference, /^[0-9a-f-]{36}$/);
      assert.equal(JSON.stringify(response.body).includes("partner_crews"), false);
    }
    assert.equal((await request("fleet", elsewhere.id)).status, 403, "authorization precedes readiness");
    assert.deepEqual(await snapshot(), before, "readiness installs nothing");
    // Ambiguous old account links must stop BEFORE preparation, not be guessed.
    await client.query("UPDATE partner_crews SET member_user_id=$1 WHERE id='retained-person'", [owner.id]);
    await assert.rejects(assertFleetPreparationIdentitySafe(client), /explicit owner review/);
    assert.equal((await client.query(`SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_name='partner_crews' AND column_name='identity_kind'`)).rows[0].n, 0);
    await client.query("UPDATE partner_crews SET member_user_id=NULL WHERE id='retained-person'");
    await assertFleetPreparationIdentitySafe(client);
    const statements = await fleetReadPreparationStatements();
    const prepare = async () => {
      await client.query("BEGIN");
      try { for (const statement of statements) await client.query(statement); await client.query("COMMIT"); }
      catch (error) { await client.query("ROLLBACK"); throw error; }
    };
    await prepare();
    await prepare(); // Reviewed additive subset is retryable.
    assert.equal(await partnerPersonnelSchemaReady(), false, "read preparation must not unlock separately gated team operations");
    for (const feature of ["fleet", "availability", "personnel", "personnel-availability", "calendar"] as const)
      await assertFleetReadReady(feature);
    assert.deepEqual(await snapshot(), before, "resources, identity, schedules, memberships and commitments retained");
    const defaults = (await client.query(`SELECT make,model,availability_pattern,availability_revision FROM partner_vehicles WHERE id='retained-vehicle'`)).rows[0];
    assert.deepEqual(defaults, { make: null, model: null, availability_pattern: null, availability_revision: 0 });
    const person = (await client.query("SELECT identity_kind,account_binding_id,weekly_hours FROM partner_crews WHERE id='retained-person'")).rows[0];
    assert.deepEqual(person, { identity_kind: "legacy_team", account_binding_id: null, weekly_hours: null });
    assert.equal((await client.query("SELECT count(*)::int AS n FROM personnel_events")).rows[0].n, 0);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM personnel_allocations")).rows[0].n, 0);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM vehicle_schedule_events")).rows[0].n, 0);
    assert.equal((await client.query("SELECT sourcing_commitment_id FROM dispatch_assignments WHERE id='retained-assignment'")).rows[0].sourcing_commitment_id, null);
    const objects = await client.query(`SELECT
      (SELECT count(*)::int FROM pg_indexes WHERE schemaname='public' AND indexname IN
        ('idx_vehicle_schedule_events_vehicle','personnel_allocations_person_time')) AS indexes,
      (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
        ('personnel_allocation_guard','personnel_history_guard','personnel_owner_guard','personnel_window_guard')
        AND tgenabled='O') AS guards,
      (SELECT count(*)::int FROM pg_constraint WHERE conrelid='personnel_allocations'::regclass AND contype='f' AND convalidated) AS allocation_fks`);
    assert.deepEqual(objects.rows[0], { indexes: 2, guards: 4, allocation_fks: 5 });
    await client.query("BEGIN READ ONLY");
    try {
      await assertFleetReadReady("calendar", drizzle(client));
      assert.equal((await client.query("SELECT current_setting('transaction_read_only') AS mode")).rows[0].mode, "on");
      assert.equal((await client.query("SELECT * FROM partner_vehicles WHERE id='retained-vehicle'")).rowCount, 1);
    } finally { await client.query("ROLLBACK"); }
    for (const path of paths) assert.equal((await request(path)).status, 200, path);
    assert.deepEqual((await request("fleet")).body.map((v: any) => v.id), ["retained-vehicle"]);
    assert.deepEqual((await request("fleet", elsewhere.id, other.id)).body.map((v: any) => v.id), ["foreign-vehicle"]);
    const calendar = (await request(`calendar?${range}`)).body;
    assert.equal(calendar.assignments[0].id, "retained-assignment");
    assert.equal(calendar.assignments[0].staffingStatus, "pending", "legacy team is not reviewed individual staffing");
    assert.equal(calendar.personnelAvailability[0].intervals.length, 2, "only the retained opening minus its retained reservation");
    assert.equal(calendar.personnelAvailability[0].intervals[0].startsAt, "2040-01-02T14:00:00.000Z");
    assert.equal(calendar.personnelAvailability[0].intervals[1].endsAt, "2040-01-02T23:00:00.000Z");
    const intervals = calendar.effectiveVehicles[0].intervals;
    assert.ok(intervals.length > 0);
    assert.ok(intervals.every((i: any) => new Date(i.endsAt) <= new Date("2040-01-02T16:00Z") ||
      new Date(i.startsAt) >= new Date("2040-01-02T17:00Z")), "retained negative window still excludes availability");
    // Catalog probe is read-only and checks skipped dependencies on empty firms.
    await client.query("ALTER TABLE crew_assignment_reservations RENAME COLUMN status TO hidden_status");
    assert.equal((await request(`calendar?${range}`, elsewhere.id, other.id)).status, 503);
    await client.query("ALTER TABLE crew_assignment_reservations RENAME COLUMN hidden_status TO status");
    // Original SQLSTATE remains classified even if drift races a readiness probe.
    let sent: any;
    const res = { status(status: number) { sent = { status }; return this; }, json(body: any) { sent.body = body; return this; } };
    dispatchErrors(res, { cause: { code: "42703", message: "PRIVATE SQL contact@example.test" } });
    assert.equal(sent.status, 503);
    dispatchErrors(res, { code: "42501", message: "PRIVATE SQL" });
    assert.equal(sent.status, 500);
    for (const input of [
      `INSERT INTO personnel_allocations(company_id,crew_id,vehicle_id,kind,starts_at,reason,actor_id)
       VALUES ('${company.id}','retained-person','foreign-vehicle','regular','2040-01-01','test','${owner.id}')`,
      `UPDATE partner_crews SET mover_profile_id='${elsewhere.id}' WHERE id='retained-person'`,
      `INSERT INTO crew_availability_windows(crew_id,starts_at,ends_at) VALUES ('retained-person','2040-01-03','2040-01-02')`,
    ]) await assert.rejects(client.query(input), /ownership mismatch|cannot move|Invalid personnel availability/);
    assert.deepEqual(await snapshot(), before);
    restore(); restore = () => {};
    const logged = lines.join("\n");
    assert.ok(logged.includes("partner_vehicles.make"));
    assert.ok(logged.includes("crew_availability_windows.removed_at"));
    assert.equal(/PRIVATE|contact@example|Retained crew|Synthetic origin/.test(logged), false);
  } finally {
    restore();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    client.release();
    await pool.end();
  }
});

test("read contract excludes optional activations and surfaces actual missing columns only", async () => {
  assert.equal(fleetReadColumns("calendar").some(value => /partner_service_evidence|partner_documents|auth_identities/.test(value)), false);
  const feature: FleetReadFeature = "personnel";
  await assert.rejects(assertFleetReadReady(feature, { execute: async () => ({ rows: [] }) } as any),
    (error: any) => error instanceof FleetSchemaUnavailable && error.missingIdentifiers.includes("partner_crews.identity_kind"));
  const original = { code: "57014", message: "PRIVATE" };
  await assert.rejects(assertFleetReadReady(feature, { execute: async () => { throw original; } } as any),
    error => error === original);
});
