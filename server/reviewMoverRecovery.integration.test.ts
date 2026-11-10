import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { users, moverProfiles, partnerVehicles, partnerCrews, quotes, operationalServices } from "@shared/schema";
import { assertFleetReadReady, assertPersonnelCommandReady } from "./fleetReadiness";
import { commercialReadSchemaReady } from "./services/quoteReadSchema";
import { savePerson, changePersonnelWindow, allocationChange } from "./services/personnel";
import { reviewMoverPreparation } from "./testSupport/reviewMoverPreparation";
import { assertFleetPreparationIdentitySafe } from "./testSupport/fleetPreparation";

test.after(() => pool.end());

test("current bounded repair preserves retained work, rolls back failures, and restores guarded personnel and shared service reads",
  { timeout: 120000 }, async () => {
    const [owner] = await db.insert(users).values({ email: "recovery@example.test" }).returning();
    const [company, foreign] = await db.insert(moverProfiles).values([
      { userId: owner.id, companyName: "Retained", partnerStatus: "active" },
      { userId: owner.id, companyName: "Other", partnerStatus: "active" },
    ]).returning();
    const [vehicle, secondVehicle, foreignVehicle] = await db.insert(partnerVehicles).values([
      { moverProfileId: company.id, name: "Retained unit" },
      { moverProfileId: company.id, name: "Second unit" },
      { moverProfileId: foreign.id, name: "Other unit" },
    ]).returning();
    const [quote] = await db.insert(quotes).values({
      fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "small",
      serviceMode: "general_point_to_point",
    }).returning();
    const client = await pool.connect();
    try {
      // Reproduce the refreshed column/table gaps, not the historical 88-gap
      // commercial profile. Synthetic retained history is stronger than the
      // currently empty production personnel/service tables.
      await client.query(`DROP TABLE personnel_allocations, personnel_events;
        ALTER TABLE partner_crews DROP COLUMN identity_kind, DROP COLUMN phone, DROP COLUMN email,
          DROP COLUMN license_class, DROP COLUMN license_expires_on, DROP COLUMN operational_notes,
          DROP COLUMN weekly_hours, DROP COLUMN account_binding_id;
        ALTER TABLE crew_availability_windows DROP COLUMN removed_at;
        ALTER TABLE partner_company_memberships DROP COLUMN personnel_id CASCADE;
        ALTER TABLE assignment_crews DROP COLUMN vehicle_id, DROP COLUMN source;
        ALTER TABLE dispatch_assignments DROP COLUMN sourcing_commitment_id;
        DROP TRIGGER operational_service_number_guard ON operational_services;
        ALTER TABLE operational_services DROP COLUMN service_number;
        DROP FUNCTION allocate_operational_service_number();
        DROP SEQUENCE operational_service_number_seq;`);
      await client.query(`INSERT INTO partner_crews(id,mover_profile_id,name)
        VALUES ('retained-crew',$1,'Historical team')`, [company.id]);
      await client.query(`INSERT INTO dispatch_assignments(id,quote_id,mover_profile_id,starts_at,ends_at,status)
        VALUES ('retained-assignment',$1,$2,'2040-01-02 18:00','2040-01-02 19:00','accepted')`, [quote.id, company.id]);
      await client.query(`INSERT INTO assignment_crews(assignment_id,crew_id) VALUES ('retained-assignment','retained-crew');
        INSERT INTO crew_assignment_reservations(assignment_id,crew_id,starts_at,ends_at,status)
          VALUES ('retained-assignment','retained-crew','2040-01-02 18:00','2040-01-02 19:00','confirmed');`);
      await client.query(`INSERT INTO operational_services(id,quote_id,assignment_id,snapshot)
        VALUES ('retained-service',$1,'retained-assignment','{"commercialTerms":{"amount":"1000","currency":"MXN"}}')`, [quote.id]);
      const additions = ["identity_kind", "phone", "email", "license_class", "license_expires_on", "operational_notes",
        "weekly_hours", "account_binding_id", "personnel_id", "removed_at", "vehicle_id", "source",
        "sourcing_commitment_id", "service_number"];
      const snapshot = async () => {
        const result: Record<string, unknown> = {};
        for (const table of ["quotes", "operational_services", "partner_crews", "partner_vehicles",
          "partner_company_memberships", "assignment_crews", "crew_assignment_reservations", "dispatch_assignments"]) {
          // Only strip added columns on each relation; retained vehicle IDs must
          // remain in the evidence, not be excluded by a global projection.
          const excluded = table === "partner_vehicles" ? [] :
            table === "crew_assignment_reservations" ? [] : additions;
          result[table] = (await client.query(
            `SELECT to_jsonb(r)-$1::text[] AS row FROM ${table} r ORDER BY id`, [excluded])).rows;
        }
        return result;
      };
      const before = await snapshot();
      assert.equal(await commercialReadSchemaReady(), false);
      await assert.rejects(assertFleetReadReady("personnel"));
      await assertFleetPreparationIdentitySafe(client);
      const repair = await reviewMoverPreparation();
      assert.match(repair.digest, /^[a-f0-9]{64}$/);
      assert.ok(!repair.statements.join("\n").includes("ALTER TABLE partner_documents"));
      assert.ok(!repair.statements.join("\n").includes("CREATE TABLE IF NOT EXISTS vehicle_schedule_events"));
      const prepare = async (fail = false) => {
        await client.query("BEGIN");
        try {
          for (const statement of repair.statements) await client.query(statement);
          if (fail) throw new Error("synthetic interrupted installation");
          await client.query("COMMIT");
        } catch (error) { await client.query("ROLLBACK"); throw error; }
      };
      await assert.rejects(prepare(true), /interrupted/);
      assert.equal((await client.query("SELECT to_regclass('public.personnel_allocations') AS relation")).rows[0].relation, null);
      assert.equal(await commercialReadSchemaReady(), false, "failed install does not leave read columns behind");
      assert.deepEqual(await snapshot(), before);
      await prepare();
      await prepare();
      assert.deepEqual(await snapshot(), before, "no historical IDs, reservations, roster or terms rewritten");
      const retained = await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, "retained-service") });
      assert.equal(retained?.serviceNumber, null, "no historical numbering");
      assert.equal((await db.query.partnerCrews.findFirst({ where: eq(partnerCrews.id, "retained-crew") }))?.identityKind, "legacy_team");
      assert.equal(await commercialReadSchemaReady(), true);
      for (const feature of ["personnel", "personnel-availability", "allocations", "calendar"] as const)
        await assertFleetReadReady(feature);
      for (const feature of ["personnel-command", "personnel-window-command", "personnel-allocation-command"] as const)
        await assertPersonnelCommandReady(feature);

      const person = await savePerson(company.id, owner.id, undefined,
        { name: "Synthetic driver", role: "driver", identityKind: "individual" }, "Rehearsal");
      const weeklyHours = [{ day: 4, start: "08:00", end: "17:00" }];
      const edited = await savePerson(company.id, owner.id, person.id,
        { name: "Edited driver", weeklyHours }, "Rehearsal edit");
      assert.equal(edited.name, "Edited driver");
      assert.deepEqual(edited.weeklyHours, weeklyHours);
      await assert.rejects(savePerson(foreign.id, owner.id, person.id, { name: "Not allowed" }, "Foreign edit"), /not found/);
      const startsAt = new Date("2040-01-03T14:00Z"), endsAt = new Date("2040-01-03T16:00Z");
      await changePersonnelWindow(company.id, owner.id, undefined, { crewId: person.id, startsAt, endsAt, isAvailable: false });
      await allocationChange(company.id, owner.id, { crewId: person.id, vehicleId: vehicle.id,
        kind: "regular", startsAt, reason: "Rehearsal allocation" });
      await assert.rejects(allocationChange(company.id, owner.id, { crewId: person.id, vehicleId: secondVehicle.id,
        kind: "regular", startsAt, reason: "Conflict" }), /overlap/i);
      await assert.rejects(allocationChange(company.id, owner.id, { crewId: person.id, vehicleId: foreignVehicle.id,
        kind: "temporary", startsAt, endsAt, reason: "Foreign unit" }));
      assert.deepEqual((await client.query("SELECT crew_id FROM assignment_crews WHERE assignment_id='retained-assignment'")).rows,
        [{ crew_id: "retained-crew" }], "allocation changes cannot rewrite booked rosters");
      const [nextQuote] = await db.insert(quotes).values({
        fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "small", serviceMode: "general_point_to_point",
      }).returning();
      const [service] = await db.insert(operationalServices).values({ quoteId: nextQuote.id, snapshot: {} }).returning();
      assert.equal(service.serviceNumber, "USG-000001");
      assert.equal((await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, nextQuote.id) }))?.id, service.id);
      await assert.rejects(db.update(operationalServices).set({ quoteId: quote.id }).where(eq(operationalServices.id, service.id)),
        (error: any) => /immutable/.test(error.cause?.message || error.message));
      await assert.rejects(db.update(operationalServices).set({ snapshot: { commercialTerms: { amount: "1" } } })
        .where(eq(operationalServices.id, "retained-service")),
        (error: any) => /immutable/.test(error.cause?.message || error.message));
      assert.equal((await client.query("SELECT count(*)::int AS n FROM operational_services WHERE quote_id=$1", [nextQuote.id])).rows[0].n, 1);
      const afterCommands = await snapshot();
      await prepare();
      assert.deepEqual(await snapshot(), afterCommands, "reinstallation preserves new work as well as historical evidence");
      assert.deepEqual((await db.query.partnerCrews.findFirst({ where: eq(partnerCrews.id, person.id) }))?.weeklyHours, weeklyHours);
      console.log(`Bounded review/Mover rehearsal digest: ${repair.digest}`);
    } finally { client.release(); }
  });
