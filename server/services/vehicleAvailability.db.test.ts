import { companies } from "@shared/schema";
import { before } from "node:test";
import { historicalCatchup } from "@shared/historicalQuotation";
before(() => { historicalCatchup.enabled = false; }); // Strict-policy regressions.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { db, pool } from "../db";
import { assignmentReservations, dispatchAssignments, moverProfiles, partnerParticipation, partnerVehicles, quotes, users, vehicleAvailabilityWindows, vehicleScheduleEvents } from "@shared/schema";
import { localBoundary, nextDate, type VehiclePattern } from "@shared/vehicleAvailability";
import { changeClosure, changeWindow, coversInterval, effectiveAvailability, saveOverrides, saveSchedule, schedulePreview, updateVehicle } from "./vehicleAvailability";
import { proposeAssignment } from "./dispatchService";

test("persisted recurrence, legacy evidence, closures, conflict prevention and shared locking", { timeout: 120000 }, async () => {
  const [owner] = await db.insert(users).values({ email: "availability-db@example.test", userType: "mover" }).returning();
  const [company, other] = await db.insert(moverProfiles).values([
    { userId: owner.id, companyName: "Availability DB", operatingTimezone: "America/Mexico_City", partnerStatus: "active", onboardingComplete: true },
    { userId: owner.id, companyName: "Other DB", operatingTimezone: "America/Mexico_City", partnerStatus: "active" },
  ]).returning();
  await db.insert(companies).values([company, other].map(p => ({ id: p.id, moverProfileId: p.id,
    name: p.companyName, classification: "partner", ownerUserId: p.userId })));
  await db.insert(partnerParticipation).values({ moverProfileId: company.id, enabled: true, directAllocation: true, reviewedBy: owner.id });
  const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: company.id, name: "Legacy truck" }).returning();
  const day = "2040-01-02";
  const at = (time: string, date = day) => localBoundary(date, time, "America/Mexico_City");
  const from = at("00:00"), to = at("00:00", nextDate(day));
  const get = async () => (await effectiveAvailability(from, to, company.id)).vehicles[0];
  const pattern: VehiclePattern = { baseline: "unavailable", weekdays: [1, 2, 3, 4, 5], blockCount: 2, closingTime: "17:00", effectiveFrom: day };
  const makeQuote = async () => (await db.insert(quotes).values({ userId: owner.id, fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "medium", workflowMode: "dispatch", workflowStatus: "dispatch_planning", serviceMode: "general_point_to_point", priceClientResponse: "accepted" }).returning())[0];
  const assignment = async (quoteId: string) => proposeAssignment({ quoteId, moverProfileId: company.id, vehicleIds: [vehicle.id], startsAt: at("08:00"), endsAt: at("12:00"), actorId: owner.id });
  try {
    assert.equal(vehicle.make, null); assert.equal(vehicle.model, null);
    assert.equal(vehicle.availabilityPattern, null); assert.deepEqual((await get()).intervals, []);
    const p = await schedulePreview(vehicle.id, company.id, pattern, from, to);
    assert.deepEqual(p.before, []); assert.deepEqual(p.after, []);
    await assert.rejects(schedulePreview(vehicle.id, company.id, { ...pattern, effectiveFrom: "2000-01-01" }, from, to), /today or later/);
    await saveSchedule(vehicle.id, company.id, pattern, p.revision);
    await assert.rejects(saveSchedule(vehicle.id, company.id, { ...pattern, baseline: "available" }, p.revision), /changed/);
    await assert.rejects(saveSchedule(vehicle.id, other.id, pattern, 1), /not found/);
    await saveOverrides(vehicle.id, company.id, { fromDate: day, toDate: nextDate(day), blockIndex: 0, isAvailable: true, expectedRevision: 1 });
    assert.ok(coversInterval((await get()).intervals, at("08:00"), at("13:00")));
    assert.equal(coversInterval((await get()).intervals, at("08:00"), at("17:00")), false);
    const negative = await changeWindow({ vehicleId: vehicle.id, companyId: company.id, data: { startsAt: at("10:00"), endsAt: at("11:00"), isAvailable: false } }) as any;
    const revised = await schedulePreview(vehicle.id, company.id, { ...pattern, baseline: "available" }, from, to);
    await saveSchedule(vehicle.id, company.id, { ...pattern, baseline: "available" }, revised.revision);
    assert.ok((await get()).windows.some(w => w.id === negative.id), "saving recurrence retains dated exceptions");
    await saveSchedule(vehicle.id, company.id, pattern, revised.revision + 1);
    assert.equal(coversInterval((await get()).intervals, at("08:00"), at("13:00")), false);
    await assert.rejects(assignment((await makeQuote()).id), /complete window/);
    await assert.rejects(changeWindow({ id: negative.id, companyId: other.id, remove: true }), /not found/);
    await assert.rejects(changeWindow({ id: negative.id, companyId: company.id, data: { endsAt: at("09:00") } }), /precede/);
    await changeWindow({ id: negative.id, companyId: company.id, remove: true });
    const closure = await changeClosure(company.id, { data: { startsAt: at("09:00"), endsAt: at("10:00"), kind: "blackout" } }) as any;
    assert.equal(coversInterval((await get()).intervals, at("08:00"), at("13:00")), false);
    await assert.rejects(assignment((await makeQuote()).id), /complete window/);
    await changeClosure(company.id, { id: closure.id, remove: true });
    assert.ok(coversInterval((await get()).intervals, at("08:00"), at("13:00")));
    const assigned = await assignment((await makeQuote()).id);
    const occupied = await get();
    assert.equal(occupied.reservations.length, 1);
    assert.equal(coversInterval(occupied.intervals, at("08:00"), at("13:00")), false);
    const checkConflict = async (promise: Promise<unknown>) => assert.rejects(promise, (e: any) => e.status === 409 && e.commitments?.some((r: any) => r.assignmentId === assigned.id));
    await checkConflict(updateVehicle(vehicle.id, company.id, { isActive: false }));
    await checkConflict(changeWindow({ vehicleId: vehicle.id, companyId: company.id, data: { startsAt: at("09:00"), endsAt: at("10:00"), isAvailable: false } }));
    await checkConflict(changeClosure(company.id, { data: { startsAt: at("09:00"), endsAt: at("10:00"), kind: "blackout" } }));
    const current = await db.query.partnerVehicles.findFirst({ where: eq(partnerVehicles.id, vehicle.id) });
    await checkConflict(saveSchedule(vehicle.id, company.id, { ...pattern, baseline: "available" }, current!.availabilityRevision));
    const preview = await schedulePreview(vehicle.id, company.id, { ...pattern, baseline: "available" }, from, to);
    assert.equal(preview.commitments.length, 1);
    await db.update(moverProfiles).set({ travelBufferMinutes: 60, turnaroundBufferMinutes: 30 }).where(eq(moverProfiles.id, company.id));
    const bufferedPreview = await schedulePreview(vehicle.id, company.id, pattern, from, to);
    assert.deepEqual(bufferedPreview.after, (await get()).intervals, "unchanged preview preserves travel and turnaround occupation");
    assert.equal(coversInterval(bufferedPreview.after, at("12:00"), at("12:30")), false);
    await db.update(moverProfiles).set({ travelBufferMinutes: null, turnaroundBufferMinutes: null }).where(eq(moverProfiles.id, company.id));
    assert.equal((await db.query.assignmentReservations.findFirst({ where: eq(assignmentReservations.assignmentId, assigned.id) }))!.status, "tentative");
    await db.update(assignmentReservations).set({ status: "confirmed" }).where(eq(assignmentReservations.assignmentId, assigned.id));
    assert.equal((await get()).reservations[0].status, "confirmed");
    await checkConflict(updateVehicle(vehicle.id, company.id, { isActive: false }));
    await db.update(assignmentReservations).set({ status: "released" }).where(eq(assignmentReservations.assignmentId, assigned.id));
    // Race proposal versus negative edit. Whichever holds the shared lock wins;
    // the loser cannot leave a live reservation on blocked inventory.
    const q = await makeQuote();
    const race = await Promise.allSettled([
      assignment(q.id),
      changeWindow({ vehicleId: vehicle.id, companyId: company.id, data: { startsAt: at("09:00"), endsAt: at("10:00"), isAvailable: false } }),
    ]);
    assert.equal(race.filter(x => x.status === "fulfilled").length, 1);
    const live = await db.select().from(assignmentReservations).where(and(eq(assignmentReservations.vehicleId, vehicle.id), eq(assignmentReservations.status, "tentative")));
    if (live.length) assert.equal((await get()).windows.some(w => !w.isAvailable), false);
    await db.update(assignmentReservations).set({ status: "released" }).where(eq(assignmentReservations.vehicleId, vehicle.id));
    // Deactivation uses the same serialization path; it cannot race past an
    // already-read active flag in proposal creation.
    const negatives = (await get()).windows.filter(w => !w.isAvailable);
    for (const row of negatives) await changeWindow({ id: row.id, companyId: company.id, remove: true });
    const inactiveRace = await Promise.allSettled([
      assignment((await makeQuote()).id),
      updateVehicle(vehicle.id, company.id, { isActive: false }),
    ]);
    assert.equal(inactiveRace.filter(x => x.status === "fulfilled").length, 1);
    const liveAfterRace = await db.select().from(assignmentReservations).where(and(eq(assignmentReservations.vehicleId, vehicle.id), eq(assignmentReservations.status, "tentative")));
    const vehicleAfterRace = await db.query.partnerVehicles.findFirst({ where: eq(partnerVehicles.id, vehicle.id) });
    assert.ok(vehicleAfterRace!.isActive || !liveAfterRace.length);
    await db.update(assignmentReservations).set({ status: "released" }).where(eq(assignmentReservations.vehicleId, vehicle.id));
    await updateVehicle(vehicle.id, company.id, { isActive: false, make: "Actual make", model: "Actual model" });
    assert.deepEqual((await get()).intervals, []);
    assert.ok((await db.select().from(vehicleScheduleEvents).where(eq(vehicleScheduleEvents.vehicleId, vehicle.id))).length >= 7);
    assert.equal((await effectiveAvailability(from, to, other.id)).vehicles.length, 0);
  } finally { await pool.end(); }
});

