import { companies } from "@shared/schema";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "../db";
import { users, moverProfiles, partnerCrews, partnerVehicles, partnerParticipation, vehicleAvailabilityWindows,
  quotes, crewAssignmentReservations, assignmentCrews, personnelAllocations, personnelEvents, assignmentReservations } from "@shared/schema";
import { savePerson, changePersonnelWindow, allocationChange, validateRoster, replacePersonnel } from "./personnel";
import { proposeAssignment, respondToAssignment, releaseAssignment } from "./dispatchService";
import { partnerResourceCalendar } from "./partnerResourceCalendar";
import { saveDocumentType, uploadLibraryDocument, listLibrary, getLibraryDocument, deletePrivateDocuments } from "./partnerDocuments";

test("reviewed additive migration preserves legacy resource identities and windows without inventing individuals", async () => {
  await pool.query("ALTER TABLE partner_crews DROP COLUMN identity_kind");
  const user = (await pool.query("INSERT INTO users(email,user_type) VALUES ('legacy@synthetic.test','mover') RETURNING id")).rows[0];
  const company = (await pool.query("INSERT INTO mover_profiles(user_id,company_name) VALUES ($1,'Legacy migration') RETURNING id", [user.id])).rows[0];
  const crew = (await pool.query("INSERT INTO partner_crews(mover_profile_id,name,role) VALUES ($1,'Original team','crew') RETURNING id", [company.id])).rows[0];
  const window = (await pool.query("INSERT INTO crew_availability_windows(crew_id,starts_at,ends_at) VALUES ($1,'2041-01-01 08:00','2041-01-01 17:00') RETURNING id", [crew.id])).rows[0];
  await pool.query(await readFile("migrations/0060_operational_personnel.sql", "utf8"));
  const migrated = (await pool.query("SELECT * FROM partner_crews WHERE id=$1", [crew.id])).rows[0];
  assert.equal(migrated.name, "Original team"); assert.equal(migrated.identity_kind, "legacy_team");
  assert.equal(migrated.weekly_hours, null);
  assert.equal((await pool.query("SELECT crew_id FROM crew_availability_windows WHERE id=$1", [window.id])).rows[0].crew_id, crew.id);
});

test("personnel journey, SQL guards, dispatch races, immutable booked rosters and atomic replacement rollback", { timeout: 120000 }, async () => {
  await pool.query(await readFile("migrations/0027_partner_document_library.sql", "utf8"));
  await pool.query(await readFile("migrations/0060_operational_personnel.sql", "utf8"));
  await pool.query(await readFile("migrations/0060_operational_personnel.sql", "utf8"));
  const [actor, owner] = await db.insert(users).values([{ email: "staff@synthetic.test", userType: "admin" }, { email: "owner@synthetic.test", userType: "mover" }]).returning();
  const [company, other] = await db.insert(moverProfiles).values([
    { userId: owner.id, companyName: "Personnel company", partnerStatus: "active", onboardingComplete: true, operatingTimezone: "America/Mexico_City" },
    { userId: actor.id, companyName: "Other", partnerStatus: "active", onboardingComplete: true },
  ]).returning();
  await db.insert(companies).values([company, other].map(p => ({ id: p.id, moverProfileId: p.id,
    name: p.companyName, classification: "partner", ownerUserId: p.userId })));
  await db.insert(partnerParticipation).values({ moverProfileId: company.id, enabled: true, directAllocation: true, reviewedBy: actor.id });
  const vehicles = await db.insert(partnerVehicles).values(["A", "B"].map(name => ({ name, moverProfileId: company.id }))).returning();
  const from = new Date("2040-06-04T14:00Z"), to = new Date("2040-06-04T18:00Z");
  await db.insert(vehicleAvailabilityWindows).values(vehicles.map(v => ({ vehicleId: v.id, startsAt: from, endsAt: new Date(+to + 86400000) })));
  const person = await savePerson(company.id, actor.id, undefined, { name: "Driver", role: "driver", identityKind: "individual", phone: "private-phone", email: "private@synthetic.test" }, "Created");
  const cover = await savePerson(company.id, actor.id, undefined, { name: "Cover", role: "driver", identityKind: "individual" }, "Created");
  const helper = await savePerson(company.id, actor.id, undefined, { name: "Helper", role: "helper", identityKind: "individual" }, "Created");
  const [legacy] = await db.insert(partnerCrews).values({ moverProfileId: company.id, name: "Original crew" }).returning();
  assert.equal(legacy.identityKind, "legacy_team");
  const [foreign] = await db.insert(partnerCrews).values({ moverProfileId: other.id, name: "Foreign", identityKind: "individual" }).returning();
  await assert.rejects(() => savePerson(other.id, actor.id, person.id, { name: "Attack" }, "Attack"), /not found/);
  for (const p of [person, cover, helper, legacy])
    await changePersonnelWindow(company.id, actor.id, undefined, { crewId: p.id, startsAt: from, endsAt: new Date(+to + 86400000), isAvailable: true });
  const regular = await allocationChange(company.id, actor.id, { crewId: person.id, vehicleId: vehicles[0].id, kind: "regular", startsAt: from, reason: "Usual driver" });
  const input = { moverProfileId: company.id, vehicleIds: [vehicles[0].id], startsAt: from, endsAt: to, requiredCount: 1 };
  assert.deepEqual((await validateRoster(db, input)).roster.map(p => p.crewId), [person.id]);
  const temporary = await allocationChange(company.id, actor.id, { crewId: cover.id, vehicleId: vehicles[0].id, kind: "temporary", startsAt: from, endsAt: to, replacesCrewId: person.id, reason: "Cover driver" });
  assert.deepEqual((await validateRoster(db, input)).roster.map(p => p.crewId), [cover.id]);
  assert.deepEqual((await validateRoster(db, { ...input, startsAt: to, endsAt: new Date(+to + 3600000) })).roster.map(p => p.crewId), [person.id]);
  await assert.rejects(() => allocationChange(company.id, actor.id, { crewId: person.id, vehicleId: vehicles[1].id, kind: "regular", startsAt: from, reason: "Overlap" }), /overlap/i);
  await assert.rejects(() => db.insert(personnelAllocations).values({ crewId: foreign.id, vehicleId: vehicles[0].id, companyId: company.id, actorId: actor.id, kind: "regular", startsAt: from, reason: "Forged" }), (e: any) => /ownership/i.test(e.cause?.message));
  await assert.rejects(() => db.insert(personnelAllocations).values({ crewId: person.id, vehicleId: vehicles[1].id, companyId: company.id, actorId: actor.id, kind: "regular", startsAt: from, reason: "Forged overlap" }), (e: any) => /Overlapping/.test(e.cause?.message));
  const createdQuotes = await db.insert(quotes).values([0, 1, 2, 3, 4].map(() => ({ fromAddress: "A", toAddress: "B", homeSize: "medium", workflowMode: "dispatch", workflowStatus: "dispatch_planning", serviceMode: "general_point_to_point", priceClientResponse: "accepted", priceProposalAmount: "1000", requiredCrewCount: 1 }))).returning();
  const propose = (n: number, extras = {}) => proposeAssignment({ ...input, quoteId: createdQuotes[n].id, actorId: actor.id, ...extras });
  await assert.rejects(() => propose(0, { expectedRoster: [] }), /preview again/);
  const first = await propose(0);
  assert.equal((await db.select().from(assignmentCrews).where(eq(assignmentCrews.assignmentId, first.id)))[0].crewId, cover.id);
  await assert.rejects(() => changePersonnelWindow(company.id, actor.id, undefined, { crewId: cover.id, startsAt: from, endsAt: to, isAvailable: false }), /booked work/);
  await assert.rejects(() => savePerson(company.id, actor.id, cover.id, { isActive: false }, "Leave"), /commitments/);
  await assert.rejects(() => savePerson(company.id, actor.id, cover.id, { weeklyHours: [] , isActive: false }, "Leave"), /commitments/);
  await allocationChange(company.id, actor.id, { id: (temporary as any).id, removed: true, reason: "End cover" });
  assert.equal((await db.select().from(assignmentCrews).where(eq(assignmentCrews.assignmentId, first.id)))[0].crewId, cover.id, "allocation edit never rewrites booked roster");
  const preview = await allocationChange(company.id, actor.id, { crewId: cover.id, vehicleId: vehicles[1].id, kind: "regular", startsAt: from, reason: "New usual unit" }, true);
  assert.equal((preview as any).commitments.length, 1);
  const prior = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, first.id));
  await assert.rejects(() => replacePersonnel({ assignmentId: first.id, actorId: actor.id, crewIds: [foreign.id], reason: "Invalid", expectedUpdatedAt: first.updatedAt }), /selected company/);
  assert.deepEqual(await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, first.id)), prior, "failure preserves exact original holds");
  const swapped = await replacePersonnel({ assignmentId: first.id, actorId: actor.id, crewIds: [helper.id], reason: "Explicit replacement", expectedUpdatedAt: first.updatedAt });
  const retry = await replacePersonnel({ assignmentId: first.id, actorId: actor.id, crewIds: [helper.id], reason: "Explicit replacement", expectedUpdatedAt: first.updatedAt });
  assert.equal(retry.id, swapped.id);
  await assert.rejects(() => replacePersonnel({ assignmentId: first.id, actorId: actor.id, crewIds: [person.id], reason: "Stale", expectedUpdatedAt: first.updatedAt }), /changed/);
  const holds = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, first.id));
  assert.equal(holds.find(h => h.crewId === cover.id)?.status, "released");
  assert.equal(holds.find(h => h.crewId === helper.id)?.status, "tentative");
  const rescheduled = await replacePersonnel({ assignmentId: first.id, actorId: actor.id, crewIds: [person.id], reason: "Second replacement and reschedule",
    expectedUpdatedAt: swapped.updatedAt, startsAt: new Date(+from + 1800000), endsAt: new Date(+to - 1800000) });
  assert.equal(+rescheduled.startsAt, +from + 1800000);
  const secondHolds = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, first.id));
  assert.equal(secondHolds.filter(h => h.status === "tentative").length, 1);
  assert.equal(secondHolds.filter(h => h.status === "released").length, 2);
  await respondToAssignment({ assignmentId: first.id, moverProfileId: company.id, actorId: owner.id, response: "declined" });
  assert.ok((await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, first.id))).every(h => h.status === "released"));
  await assert.rejects(() => propose(1, { crewIds: [legacy.id] }), /legacy team/);
  await assert.rejects(() => propose(1, { crewIds: [] }), /Insufficient/);
  await assert.rejects(() => propose(1, { crewIds: [person.id, person.id] }), /Duplicate/);
  const results = await Promise.allSettled([propose(1, { vehicleIds: [vehicles[0].id], crewIds: [person.id] }), propose(2, { vehicleIds: [vehicles[1].id], crewIds: [person.id] })]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  const race = results.find(r => r.status === "fulfilled") as PromiseFulfilledResult<any>;
  await releaseAssignment(race.value.id);
  const leaveRace = await Promise.allSettled([
    propose(3, { crewIds: [helper.id] }),
    changePersonnelWindow(company.id, actor.id, undefined, { crewId: helper.id, startsAt: from, endsAt: to, isAvailable: false }),
  ]);
  assert.equal(leaveRace.filter(r => r.status === "fulfilled").length, 1, "dispatch versus leave shares company lock");
  if (leaveRace[0].status === "fulfilled") await releaseAssignment((leaveRace[0].value as any).id);
  const calendar = await partnerResourceCalendar(company, from, to);
  assert.ok(!JSON.stringify(calendar).includes("private-phone"));
  assert.ok(!JSON.stringify(calendar).includes("private@"));
  assert.ok(calendar.personnel.length >= 3);
  const type = await saveDocumentType(null, { key: "person-private", nameEs: "Identificación", nameEn: "Identification", scope: "personnel" }, actor.id);
  const body = { documentTypeId: type.id, crewId: person.id, fileName: "id.pdf", fileType: "application/pdf", fileData: Buffer.from("%PDF-1.4\nsynthetic\n%%EOF").toString("base64") };
  const doc = await uploadLibraryDocument(company.id, actor.id, body);
  const secondDoc = await uploadLibraryDocument(company.id, actor.id, { ...body, crewId: cover.id });
  assert.equal((await listLibrary(company.id, false, false)).length, 0);
  assert.equal((await listLibrary(undefined, true)).length, 0);
  await assert.rejects(() => getLibraryDocument(doc.id, undefined, true), /not found/);
  await assert.rejects(() => uploadLibraryDocument(company.id, actor.id, { ...body, crewId: foreign.id }), /Owned personnel/);
  await deletePrivateDocuments(doc.id, company.id);
  assert.ok(await getLibraryDocument(secondDoc.id, company.id), "deleting person files cannot delete another person's versions");
  await assert.rejects(() => db.update(personnelEvents).set({ reason: "Rewrite" }), (e: any) => /append-only/.test(e.cause?.message));
});
