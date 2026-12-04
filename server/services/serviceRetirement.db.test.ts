import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import {
  users, quotes, operationalServices, serviceCollections, serviceTimelineEvents,
  moverProfiles, dispatchAssignments, partnerVehicles, partnerCrews,
  assignmentReservations, crewAssignmentReservations,
} from "@shared/schema";
import { updateCollection } from "./serviceOperations";

test.after(async () => { await pool.end(); });

// Retained historical assignments are seeded as history, not manufactured via
// new assignment commands (which correctly require today's explicit rosters).
test("legacy collection failures preserve every raw stage while retaining assignment recovery, resource release and audit", async () => {
  const [actor] = await db.insert(users).values({ email: `retired-${randomUUID()}@example.test` }).returning();
  const [partner] = await db.insert(moverProfiles).values({ userId: actor.id, companyName: "Retained fixture Mover" }).returning();
  const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: partner.id, name: "Retained truck" }).returning();
  const [crew] = await db.insert(partnerCrews).values({ moverProfileId: partner.id, name: "Retained person", role: "driver" }).returning();
  for (const stage of ["confirmed", "preparing", "on_hold", "exception", "retained_custom_stage"]) {
    for (const status of ["cancelled", "rejected", "expired", "failed"]) {
      for (const assigned of [false, true]) {
        const [quote] = await db.insert(quotes).values({
          fromAddress: "Retained origin", toAddress: "Retained destination",
          homeSize: "small", serviceMode: "general_point_to_point", workflowStatus: "sent",
        }).returning();
        const startsAt = new Date("2026-12-20T16:00:00Z"), endsAt = new Date("2026-12-20T18:00:00Z");
        const [assignment] = assigned ? await db.insert(dispatchAssignments).values({
          quoteId: quote.id, moverProfileId: partner.id, status: "accepted", startsAt, endsAt,
        }).returning() : [];
        if (assignment) {
          await db.insert(assignmentReservations).values({ assignmentId: assignment.id, vehicleId: vehicle.id,
            quoteId: quote.id, status: "tentative", startsAt, endsAt });
          await db.insert(crewAssignmentReservations).values({ assignmentId: assignment.id, crewId: crew.id,
            quoteId: quote.id, status: "tentative", startsAt, endsAt });
        }
        const service = await db.transaction(async tx => {
          await tx.execute(sql`alter table operational_services disable trigger operational_service_number_guard`);
          const [row] = await tx.insert(operationalServices).values({
            quoteId: quote.id, assignmentId: assignment?.id, stage,
            snapshot: { original: "Retained immutable scope" }, exceptionReason: "Original compatibility reason",
          }).returning();
          await tx.execute(sql`alter table operational_services enable trigger operational_service_number_guard`);
          return row;
        });
        await db.insert(serviceCollections).values({ serviceId: service.id, method: "manual", status: "pending", amount: "1000.00", currency: "MXN" });
        await updateCollection(service.id, { status, actorId: actor.id, notes: "Retained collection review" });
        const result = (await db.select().from(operationalServices).where(eq(operationalServices.id, service.id)))[0];
        assert.equal(result.stage, stage, `${stage}/${status}/${assigned}: collection is not a stage command`);
        assert.equal(result.assignmentId, null);
        assert.deepEqual(result.snapshot, service.snapshot);
        assert.equal(result.startedAt, null);
        assert.equal(result.finishedAt, null);
        assert.equal(result.completedAt, null);
        assert.match(result.exceptionReason!, new RegExp(status));
        if (assignment) {
          const [retained] = await db.select().from(dispatchAssignments).where(eq(dispatchAssignments.id, assignment.id));
          assert.equal(retained.status, "cancelled");
          for (const table of [assignmentReservations, crewAssignmentReservations]) {
            const rows = await db.select().from(table).where(eq(table.assignmentId, assignment.id));
            assert.equal(rows.length, 1);
            assert.equal(rows[0].status, "released");
          }
          assert.equal((await db.select().from(serviceTimelineEvents).where(and(
            eq(serviceTimelineEvents.serviceId, service.id), eq(serviceTimelineEvents.type, "collection.recovery"),
          ))).length, 1);
        }
      }
    }
  }
});
