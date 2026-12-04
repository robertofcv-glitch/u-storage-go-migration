import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { readFile } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import * as s from "@shared/schema";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";
import { PREPARATION_ITEMS } from "@shared/servicePreparation";
import { COMMERCIAL_POLICY } from "@shared/quoteFinance";
import { financeCommand } from "./quoteFinance";
import { finalReviewContext } from "./finalOffers";
import { proposeAssignment, respondToAssignment } from "./dispatchService";
import { serviceCommand, readinessReport } from "./serviceExecution";
import { setMoverOperatingAccess } from "./moverOperatingAccess";
import { getServiceDetail, transitionService, setChecklist, listOperationalServices } from "./serviceOperations";
import { migrationFilesInOrder } from "../../scripts/migration-order";
import { serviceAllocationCommand, allocationView } from "./serviceAllocation";
import { credentialProjection, decideCredential, savePersonnelPreferences } from "./personnelCredentials";
import { selectQuoteVehicles } from "./quoteVehicleSelection";
import express from "express";
import { createServer } from "node:http";
import { registerServiceAllocationRoutes } from "../serviceAllocationRouter";
import { dispatchErrors } from "../dispatchRouter";
import { saveDocumentType, uploadLibraryDocument, reviewLibraryDocument } from "./partnerDocuments";
import { previewServiceInventoryRange, serviceInventoryContext, serviceInventoryConversation } from "./serviceInventory";
import { storage } from "../storage";
import { seedCityTimeFixture } from "../testSupport/cityTimeFixture";
import { seedReviewPricingFixture } from "../testSupport/reviewPricingFixture";
import { findActualTruckFleet, recordServiceActualTrucks } from "./serviceActualTrucks";
import { ACTUAL_TRUCK_EVENT, actualTrucksView, actualTrucksStageAllowed } from "@shared/serviceActualTrucks";
import { recordAdvisoryOutcome } from "./quoteAdvisoryProgression";
import { initialServiceWorkingDetails } from "@shared/serviceWorkingDetails";
import { preparationReviewFingerprint } from "./servicePreparationReview";
import { serviceCommandFailure } from "../serviceOperationFailure";
import { initializeServiceSurvey, readSurveyConfig, publishSurvey, readPublicSurvey, submitPublicSurvey,
  createSurveyInvitation } from "./serviceSurveys";

test.before(async () => {
  const selected = new Set(["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0027_partner_document_library.sql", "0059_paid_service_handoff.sql", "0060_operational_personnel.sql",
    "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0069_mover_lifecycle.sql", "0084_service_first_allocation.sql",
    "0091_service_working_details.sql", "0092_service_subsection_completion.sql", "0099_service_preparation_handoff.sql",
    "0101_service_physical_progression.sql"]);
  // Exercise the same filename-order manifest consumed by npm run db:migrate.
  for (const file of (await migrationFilesInOrder("migrations")).filter(file => selected.has(file)))
    await db.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
});
test.after(async () => { await pool.end(); });
test("survey scheduling follows committed execution only and an in-service response cannot duplicate completion outreach", async () => {
  process.env.SESSION_SECRET = "synthetic-service-execution-survey-secret";
  await db.execute(sql.raw(await readFile("migrations/0101_service_surveys.sql", "utf8")));
  await initializeServiceSurvey();
  const configure = async (trigger: "in_progress" | "service_performed") => {
    const c = await readSurveyConfig();
    return publishSurvey({ expectedVersionId: c.versionId, definition: c.definition, trigger }, "synthetic-survey-publisher");
  };
  const complete = async (early: boolean) => {
    await configure(early ? "in_progress" : "service_performed");
    const f = await fixture(); await f.evidence(); await f.approve();
    await f.command("depart"); await f.command("start");
    let rows = await db.select().from(s.serviceSurveyDeliveries).where(eq(s.serviceSurveyDeliveries.serviceId, f.service.id));
    assert.equal(rows.length, early ? 1 : 0);
    if (early) {
      const link = await createSurveyInvitation(f.service.id, f.cx.id);
      const token = new URL(link.url).hash.slice(1), page: any = await readPublicSurvey(token);
      await submitPublicSurvey(token, { answers: Object.fromEntries(page.definition.questions.filter((q: any) => q.active).map((q: any) => [q.id, { value: q.kind === "rating5" ? 4 : 10 }])) });
      assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))?.stage, "in_progress");
      await configure("service_performed");
    }
    const key = crypto.randomUUID();
    const body = { command: "perform", key, expectedVersion: (await f.report()).version, evidenceReference: "synthetic actual completion",
      outstandingItems: [], incidents: [] };
    await serviceCommand(f.service.id, body, f.ops.id, f.roles.ops);
    await serviceCommand(f.service.id, body, f.ops.id, f.roles.ops);
    rows = await db.select().from(s.serviceSurveyDeliveries).where(eq(s.serviceSurveyDeliveries.serviceId, f.service.id));
    assert.equal(rows.length, 1, "one intent even after exact completion replay or trigger change");
    assert.equal(rows[0].state, "suppressed", "isolated tests cannot make provider calls");
    assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))?.stage, "service_performed");
    assert.equal((await db.query.quotes.findFirst({ where: eq(s.quotes.id, f.q.id) }))?.commercialStage, "completed");
  };
  await complete(false); await complete(true);
});
const offlineTruck = { source: "off_platform" as const, name: "Unidad externa", licensePlate: "SYN-001",
  companyName: "Transportista externo", truckType: "Camión de caja", notes: "Registro posterior; sin asignación en plataforma" };

test("actual trucks after physical completion preserve terminal service, commercial, financial and execution evidence", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx);
  await f.evidence(); await f.approve();
  await f.command("depart"); await f.command("start");
  await f.command("perform", { outstandingItems: [], incidents: [] });
  const protectedState = async () => {
    const forQuote = async (table: any) => db.select().from(table).where(eq(table.quoteId, f.q.id));
    const forService = async (table: any) => db.select().from(table).where(eq(table.serviceId, f.service.id));
    return {
      service: await forService(s.servicePreparations), record: await db.select().from(s.operationalServices).where(eq(s.operationalServices.id, f.service.id)),
      quote: await db.select().from(s.quotes).where(eq(s.quotes.id, f.q.id)),
      offers: await forQuote(s.quoteOfferRevisions), payments: await forQuote(s.quotePaymentReceipts),
      decisions: await forQuote(s.quoteCustomerDecisions), physical: await forService(s.servicePhysicalCompletions),
      commercialCompletion: await forQuote(s.quoteServiceCompletions), collections: await forService(s.serviceCollections),
      assignments: await forQuote(s.dispatchAssignments),
      vehicles: await db.select().from(s.assignmentVehicles).where(eq(s.assignmentVehicles.assignmentId, f.assignment.id)),
      reservations: await db.select().from(s.assignmentReservations).where(eq(s.assignmentReservations.assignmentId, f.assignment.id)),
      people: await db.select().from(s.crewAssignmentReservations).where(eq(s.crewAssignmentReservations.assignmentId, f.assignment.id)),
    };
  };
  const before = await protectedState();
  const body = { key: crypto.randomUUID(), expectedVersion: 0, reason: "Confirmar unidades que realmente realizaron la mudanza",
    trucks: [{ source: "platform", vehicleId: f.vehicle.id }, offlineTruck] };
  const first = await recordServiceActualTrucks(f.service.id, body, f.cx.id, f.roles.cx);
  assert.equal(first.version, 1);
  assert.equal(first.trucks[0].name, f.vehicle.name);
  assert.equal(first.trucks[0].companyName, f.partner.companyName);
  assert.equal(first.revision.actorId, f.cx.id);
  assert.equal(first.revision.actorName, f.cx.fullName);
  assert.deepEqual(first.revision.before, []);
  assert.deepEqual(await recordServiceActualTrucks(f.service.id, body, f.cx.id, f.roles.cx), first);
  const correction = await recordServiceActualTrucks(f.service.id, { ...body, key: crypto.randomUUID(), expectedVersion: 1,
    trucks: [offlineTruck], reason: "Corrección de la unidad realizada" }, f.ops.id, f.roles.ops);
  assert.deepEqual(correction.revision.before, first.trucks);
  assert.equal(correction.revision.actorId, f.ops.id);
  assert.equal(correction.version, 2);
  const detail = (await getServiceDetail(f.service.id))!;
  assert.equal(detail.actualTrucks.history.length, 2);
  assert.deepEqual(detail.actualTrucks.trucks, [offlineTruck]);
  assert.deepEqual(await protectedState(), before);
  await assert.rejects(f.command("start"), /Terminal/);
  await assert.rejects(f.allocate("validate_vehicles", { vehicleIds: [f.vehicle.id] }), /Protected Operations/);
});

test("actual truck permissions, invalid identities, idempotency conflicts and concurrent corrections fail without losing history", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx);
  await f.evidence(); await f.approve();
  const body = { key: crypto.randomUUID(), expectedVersion: 0, reason: "Registro real", trucks: [offlineTruck] };
  for (const actor of [f.finance, f.client, f.mover])
    await assert.rejects(recordServiceActualTrucks(f.service.id, body, actor.id), (e: any) => e.status === 403);
  await assert.rejects(recordServiceActualTrucks(f.service.id, { ...body, trucks: [{ source: "platform", vehicleId: "missing" }] },
    f.ops.id, f.roles.ops), (e: any) => e.status === 400);
  await assert.rejects(recordServiceActualTrucks(f.service.id, { ...body, reason: " " }, f.ops.id), /./);
  await assert.rejects(recordServiceActualTrucks(f.service.id, { ...body, trucks: [] }, f.ops.id), /./);
  const duplicates = await Promise.all([0, 1].map(() => recordServiceActualTrucks(f.service.id, body, f.ops.id, f.roles.ops)));
  assert.deepEqual(duplicates[0], duplicates[1]);
  await assert.rejects(recordServiceActualTrucks(f.service.id, { ...body, reason: "Otro contenido" }, f.ops.id, f.roles.ops),
    (e: any) => e.status === 409);
  await assert.rejects(recordServiceActualTrucks(f.service.id, body, f.cx.id, f.roles.cx), (e: any) => e.status === 409);
  const race = await Promise.allSettled(["Primero", "Segundo"].map(reason => recordServiceActualTrucks(f.service.id,
    { ...body, key: crypto.randomUUID(), expectedVersion: 1, reason,
      trucks: [{ ...offlineTruck, name: reason }] }, f.ops.id, f.roles.ops)));
  assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
  assert.equal((race.find(r => r.status === "rejected") as PromiseRejectedResult).reason.status, 409);
  const events = await db.select().from(s.serviceTimelineEvents).where(and(eq(s.serviceTimelineEvents.serviceId, f.service.id),
    eq(s.serviceTimelineEvents.type, ACTUAL_TRUCK_EVENT)));
  const current = actualTrucksView(events);
  assert.equal(current.version, 2);
  assert.equal(events.length, 2);
  assert.deepEqual(current.history[0].before, current.history[1].trucks);
  await db.update(s.platformRoles).set({ isActive: false }).where(eq(s.platformRoles.slug, f.roles.ops));
  await assert.rejects(recordServiceActualTrucks(f.service.id, body, f.ops.id, f.roles.ops), (e: any) => e.status === 403);
});

test("off-platform final services need no assignment, and inactive platform fleet is a historical reference, not eligibility", async () => {
  const f = await fixture();
  const [q] = await db.insert(s.quotes).values({ fromAddress: "Origen manual", toAddress: "Destino manual", homeSize: "studio",
    serviceMode: "general_point_to_point" }).returning();
  // Seed a historical terminal alias, not a new performed outcome.
  const [service] = await db.insert(s.operationalServices).values({ quoteId: q.id, stage: "post_service", snapshot: { source: "synthetic_manual" } }).returning();
  const first = await recordServiceActualTrucks(service.id, { key: crypto.randomUUID(), expectedVersion: 0,
    reason: "Servicio histórico fuera de plataforma", trucks: [offlineTruck] }, f.admin.id);
  assert.equal(first.trucks[0].source, "off_platform");
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, service.id) }))?.assignmentId, null);
  assert.deepEqual(await db.select().from(s.dispatchAssignments).where(eq(s.dispatchAssignments.quoteId, q.id)), []);
  assert.deepEqual(await db.select().from(s.servicePreparations).where(eq(s.servicePreparations.serviceId, service.id)), []);
  assert.deepEqual(await db.select().from(s.servicePhysicalCompletions).where(eq(s.servicePhysicalCompletions.serviceId, service.id)), []);
  await db.update(s.partnerVehicles).set({ isActive: false }).where(eq(s.partnerVehicles.id, f.vehicle.id));
  const fleet = await findActualTruckFleet(f.cx.id, f.roles.cx, f.partner.companyName);
  assert.ok(fleet.vehicles.some(v => v.vehicleId === f.vehicle.id));
  const second = await recordServiceActualTrucks(service.id, { key: crypto.randomUUID(), expectedVersion: 1,
    reason: "Unidad histórica de plataforma", trucks: [{ source: "platform", vehicleId: f.vehicle.id }] }, f.admin.id);
  assert.equal(second.trucks[0].vehicleId, f.vehicle.id);
  await db.update(s.partnerVehicles).set({ name: "Renamed after the service" }).where(eq(s.partnerVehicles.id, f.vehicle.id));
  const third = await recordServiceActualTrucks(service.id, { key: crypto.randomUUID(), expectedVersion: 2,
    reason: "Agregar una unidad externa sin reescribir la referencia conservada",
    trucks: [{ source: "platform", vehicleId: f.vehicle.id }, offlineTruck] }, f.admin.id);
  assert.equal(third.trucks[0].name, second.trucks[0].name, "a correction does not refresh unrelated historical fleet labels");
  await assert.rejects(recordServiceActualTrucks(service.id, { key: crypto.randomUUID(), expectedVersion: 3,
    reason: "Duplicate identity", trucks: [{ source: "platform", vehicleId: f.vehicle.id }, { source: "platform", vehicleId: f.vehicle.id }] },
    f.admin.id), /distinct platform trucks/);
  for (const stage of ["ready_for_service", "en_route", "in_progress", "service_performed", "closed", "finished", "completed", "post_service", "cancelled"])
    assert.equal(actualTrucksStageAllowed({ stage }), true, stage);
  assert.equal(actualTrucksStageAllowed({ stage: "confirmed" }), false);
});
let serial = 0;
test("connected rendered CX to Operations journeys persist media, corrections and explicit readiness through real routes", { timeout: 300_000 }, async () => {
  const { preparationJourneys } = await import("../testSupport/preparationJourney");
  await preparationJourneys(fixture);
});

test("ready waiting persists across the scheduled day while explicit departure retains current resource guards", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx); await f.evidence(); await f.approve();
  const before = await f.report();
  const timeline = await db.select().from(s.serviceTimelineEvents).where(eq(s.serviceTimelineEvents.serviceId, f.service.id));
  // Move application time beyond the service day, without editing appointment,
  // resource windows or database evidence to manufacture a historical service.
  // Advance current-time reads while retaining native PostgreSQL Date values
  // and normal constructor behavior for explicit appointment instants.
  const RealDate = Date, future = +f.assignment.endsAt + 2 * 86400_000;
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args) => Reflect.construct(target, args.length ? args : [future]),
    get: (target, key, receiver) => key === "now" ? () => future : Reflect.get(target, key, receiver),
  });
  try {
    for (let reload = 0; reload < 2; reload++) {
      const detail = (await getServiceDetail(f.service.id))!;
      assert.equal(detail.service.stage, "ready_for_service");
      assert.equal(detail.preparation.ready, false, "elapsed resource windows do not become valid departure evidence");
      assert.ok(detail.preparation.teams.operations.blockers.includes("expired_operating_window"));
      assert.deepEqual(detail.preparation.preparationWorkflow, before.preparationWorkflow);
      const rows = await listOperationalServices({ view: "all" });
      assert.equal(rows.find(row => row.id === f.service.id)?.stage, "ready_for_service");
    }
    assert.deepEqual(await db.select().from(s.serviceTimelineEvents).where(eq(s.serviceTimelineEvents.serviceId, f.service.id)), timeline);
    await assert.rejects(f.command("depart", {}, f.cx), /role|authorize/i);
    await assert.rejects(f.command("depart"), (error: any) =>
      error.status === 409 && error.message.includes("expired_operating_window"));
    assert.equal((await getServiceDetail(f.service.id))!.service.stage, "ready_for_service");
  } finally { globalThis.Date = RealDate; }
  // With a current operating window, only the explicit authorized command
  // changes the persisted stage (the other execution cases cover late repairs).
  await f.command("depart");
  assert.equal((await getServiceDetail(f.service.id))!.service.stage, "en_route");
});

async function fixture(frozenQuote: (quote: any) => any = quote => quote, administrative = false) {
  const n = ++serial;
  const [admin, client, mover, ops, cx, both, finance] = await db.insert(s.users).values(
    ["admin", "client", "mover", "ops", "cx", "both", "finance"].map(role => ({
      email: `execution-${n}-${role}@example.test`, fullName: `Synthetic ${role}`, userType: role === "client" ? "client" : "admin",
    }))).returning();
  await db.insert(s.userRoles).values([{ userId: admin.id, role: "admin" }, { userId: admin.id, role: "super_admin" }]);
  await db.insert(s.adminPermissions).values({ userId: admin.id, isSuperAdmin: true });
  const policies = {
    ops: ["module:quotes", C.SERVICE_READ, C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_OPERATIONS_EXECUTE], cx: [C.SERVICE_CX_PREPARE],
    both: [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_OPERATIONS_EXECUTE, C.SERVICE_CX_PREPARE], finance: ["module:quotes", "module:payments"],
  };
  const roles: Record<string, string> = {};
  for (const actor of [ops, cx, both, finance]) {
    const name = actor === ops ? "ops" : actor === cx ? "cx" : actor === both ? "both" : "finance";
    const [role] = await db.insert(s.platformRoles).values({ slug: `execution_${n}_${name}`, name }).returning();
    roles[name] = role.slug;
    await db.insert(s.userRoles).values([{ userId: actor.id, role: "admin" }, { userId: actor.id, role: role.slug }]);
    await db.insert(s.platformRoleModules).values(policies[name as keyof typeof policies].map(moduleKey => ({ roleId: role.id, moduleKey })));
  }
  const start = new Date(Date.now() + 10 * 86400_000), end = new Date(+start + 4 * 3600_000);
  let [q] = await db.insert(s.quotes).values({ userId: client.id, contactName: "Synthetic client", contactEmail: client.email,
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
    workflowMode: "dispatch", serviceMode: "general_point_to_point", moveDate: start, requiredCrewCount: 1 }).returning();
  [q] = await db.update(s.quotes).set({ commercialStage: "under_review", workflowStatus: "under_review",
    priceProposalVersion: 1, priceProposalAmount: "10000.00", priceProposalCurrency: "MXN" }).where(eq(s.quotes.id, q.id)).returning();
  const context = await finalReviewContext(db, q);
  const sentAt = new Date(Date.now() - 3600_000), deadline = new Date(Date.now() + 86400_000);
  const [offer] = await db.insert(s.quoteOfferRevisions).values({ quoteId: q.id, version: 1, amount: "10000.00", sentBy: admin.id,
    deadline, snapshot: { fingerprints: context.fingerprints, paymentPolicy: COMMERCIAL_POLICY,
      agreedServiceStart: start.toISOString(), serviceTimezone: "America/Mexico_City", agreedServiceTimezone: "America/Mexico_City",
      quote: frozenQuote({ ...q, contactName: "Synthetic client", contactEmail: client.email, contactPhone: "+525555555555" }) },
    paymentRequest: { instructions: "Synthetic only", amount: "10000.00", currency: "MXN" } }).returning();
  await db.insert(s.quoteFinalOfferStates).values({ quoteId: q.id, offerRevisionId: offer.id, deliveryState: "accepted", acceptedAt: sentAt,
    sendKey: `synthetic-send-${n}`, pdfEs: "synthetic", pdfEn: "synthetic", providerEvidence: { offerRevisionId: offer.id, recipient: client.email } });
  await db.insert(s.quoteCustomerDecisions).values(["offer_sent", "accepted"].map(decision =>
    ({ quoteId: q.id, offerRevisionId: offer.id, decision, actorId: decision === "accepted" ? client.id : admin.id })));
  await db.insert(s.quoteOfferPaymentWindows).values({ quoteId: q.id, offerRevisionId: offer.id, sentAt, expiresAt: deadline,
    timezone: "America/Mexico_City", serviceStart: start, policy: COMMERCIAL_POLICY });
  await db.update(s.quotes).set({ commercialStage: "sent", workflowStatus: "sent", priceClientResponse: "accepted" }).where(eq(s.quotes.id, q.id));
  if (administrative) {
    await db.transaction(async tx => {
      const current = (await tx.select().from(s.quotes).where(eq(s.quotes.id, q.id)))[0];
      await recordAdvisoryOutcome(tx, current, admin.id, "confirmed", "Synthetic administrative scheduling", "Payment not verified");
    });
  } else {
  const receipt: any = await financeCommand(q.id, { action: "receipt", key: `synthetic-receipt-${n}`, offerRevisionId: offer.id,
    amount: "10000.00", currency: "MXN", reference: `synthetic-bank-${n}`, evidenceReference: "synthetic-bank",
    effectiveAt: new Date().toISOString(), transactionFee: "0.00", feeEvidence: "synthetic-zero-fee" }, admin.id);
  await financeCommand(q.id, { action: "verify", receiptId: receipt.id, reason: "Synthetic verified settlement", evidenceReference: "synthetic-bank" }, admin.id);
  await financeCommand(q.id, { action: "confirm_booking", offerRevisionId: offer.id, reason: "Synthetic explicit confirmation" }, admin.id);
  }
  const service = (await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.quoteId, q.id) }))!;
  const [partner] = await db.insert(s.moverProfiles).values({ userId: mover.id, companyName: `Synthetic Mover ${n}`,
    partnerStatus: "active", onboardingComplete: true }).returning();
  await db.insert(s.companies).values({ id: partner.id, moverProfileId: partner.id, name: partner.companyName,
    ownerUserId: mover.id, classification: "partner" });
  await db.insert(s.partnerParticipation).values({ moverProfileId: partner.id, enabled: true, directAllocation: true, reviewedBy: admin.id });
  const type = (await db.select().from(s.truckTypes))[0];
  const [vehicle] = await db.insert(s.partnerVehicles).values({ moverProfileId: partner.id, name: "Synthetic van",
    truckTypeId: type.id, legacyCapacityNeedsReview: false }).returning();
  const [person] = await db.insert(s.partnerCrews).values({ moverProfileId: partner.id, name: "Synthetic driver", role: "other",
    identityKind: "individual", licenseClass: "Synthetic", licenseExpiresOn: "2099-01-01" }).returning();
  const occupied = { startsAt: new Date(+start - 3600000), endsAt: new Date(+end + 3600000) };
  await db.insert(s.vehicleAvailabilityWindows).values({ vehicleId: vehicle.id, ...occupied });
  await db.insert(s.crewAvailabilityWindows).values({ crewId: person.id, ...occupied });
  await db.insert(s.personnelOperationalProfiles).values({ companyId: partner.id, crewId: person.id, capabilities: ["driver", "helper"] });
  const approvePerson = async (id: string, fn: "driver" | "helper" = "driver", status = "approved") => {
    const p = await credentialProjection(db, partner.id, id);
    return decideCredential(id, { companyId: partner.id, function: fn, status,
      reason: "Synthetic explicit function review", evidenceReference: "synthetic-reviewed-evidence",
      expectedVersion: p.profile.version, key: crypto.randomUUID() }, { userId: admin.id })
      .catch((e: any) => { throw new Error(e.cause?.message || e.message, { cause: e }); });
  };
  await approvePerson(person.id);
  const assignment = await proposeAssignment({ quoteId: q.id, moverProfileId: partner.id, vehicleIds: [vehicle.id],
    startsAt: start, endsAt: end, actorId: admin.id });
  await respondToAssignment({ assignmentId: assignment.id, moverProfileId: partner.id, response: "accepted", actorId: mover.id });
  const allocate = async (command: string, body: any = {}, actor: any = { userId: admin.id }, staff = true) => {
    const state = await db.query.serviceAllocations.findFirst({ where: eq(s.serviceAllocations.assignmentId, assignment.id) });
    return serviceAllocationCommand(assignment.id, { command, key: crypto.randomUUID(), expectedVersion: state?.version || 0,
      reason: "Synthetic service allocation", ...body }, actor, staff);
  };
  await allocate("confirm", { roster: [{ crewId: person.id, vehicleId: vehicle.id, function: "driver" }] });
  let k = 0;
  const command = async (command: string, extra: any = {}, actor = ops, role?: string) => {
    const state = await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, service.id) });
    return serviceCommand(service.id, { command, expectedVersion: state?.version || 0,
      key: `synthetic-command-${n}-${++k}`, evidenceReference: "synthetic-operational-evidence", ...extra }, actor.id, role);
  };
  const report = async () => (await getServiceDetail(service.id))!.preparation;
  const evidence = async () => {
    const state = await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, service.id) });
    if (state?.workingDetails) {
      for (const section of ["contact", "route", "inventory", "appointment", "allocation", "price"])
        await command("review_section", { section, reviewed: true }, cx);
      return;
    }
    // Explicit historical-fixture setup: new services cannot enter through the
    // retired team-approval API. Keep real legacy-execution coverage separate.
    if (!state) await db.insert(s.servicePreparations).values({ serviceId: service.id });
    for (const team of ["operations", "cx"] as const) await command(`edit_${team}`, { items: Object.fromEntries(PREPARATION_ITEMS[team].map(key =>
      [key, { status: "confirmed", reference: `synthetic:${key}` }])) }, team === "cx" ? cx : ops);
  };
  const approve = async () => {
    const state = await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, service.id) });
    if (state?.workingDetails) {
      await command("complete_preparation", {}, cx);
      await approveOperations();
    }
    else { await command("approve_operations"); await command("approve_cx", {}, cx); }
  };
  const approveOperations = async () => {
    for (const section of ["contact", "route", "inventory", "appointment", "allocation", "handoff"] as const) {
      const current = await report();
      await command("review_operations", { operationsReview: { section, status: "confirmed",
        evidenceFingerprint: current.operationsReview!.fingerprints[section] } });
    }
    return command("complete_operations");
  };
  return { q, service, admin, client, mover, ops, cx, both, finance, roles, assignment, vehicle, person, partner, command, report, evidence, approve, approveOperations, approvePerson, allocate };
}

async function newPerson(f: Awaited<ReturnType<typeof fixture>>, approved = true) {
  const [person] = await db.insert(s.partnerCrews).values({ moverProfileId: f.partner.id, name: "Synthetic substitute",
    role: "helper", identityKind: "individual", licenseClass: "Synthetic", licenseExpiresOn: "2099-01-01" }).returning();
  await db.insert(s.personnelOperationalProfiles).values({ companyId: f.partner.id, crewId: person.id, capabilities: ["driver", "helper"] });
  await db.insert(s.crewAvailabilityWindows).values({ crewId: person.id, startsAt: new Date(+f.assignment.startsAt - 7200000),
    endsAt: new Date(+f.assignment.endsAt + 7200000) });
  if (approved) await f.approvePerson(person.id);
  return person;
}

test("approved predeparture swap preserves only a valid original approval through real SQL invalidations", async () => {
  const f = await fixture(), next = await newPerson(f);
  await f.evidence(); await f.approve();
  const prior = await f.report();
  const paid = await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id));
  const frozen = await db.select().from(s.quoteOfferRevisions).where(eq(s.quoteOfferRevisions.quoteId, f.q.id));
  await f.allocate("confirm", { roster: [{ crewId: next.id, vehicleId: f.vehicle.id, function: "driver" }] });
  const after = await f.report();
  assert.equal(after.ready, true, JSON.stringify(after.teams.operations.blockers));
  assert.equal(after.teams.operations.approval.actorId, prior.teams.operations.approval.actorId);
  assert.equal(after.teams.operations.approval.at, prior.teams.operations.approval.at);
  assert.equal(after.teams.operations.approval.revalidations[0].actorType, "system");
  assert.deepEqual(after.teams.cx.approval, prior.teams.cx.approval);
  const history = await db.select().from(s.serviceTimelineEvents).where(eq(s.serviceTimelineEvents.serviceId, f.service.id));
  assert.ok(history.some(e => e.type === "service.approval_invalidated"));
  assert.ok(history.some(e => e.type === "service.roster_revalidated" && !e.actorId));
  assert.deepEqual(await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id)), paid);
  assert.deepEqual(await db.select().from(s.quoteOfferRevisions).where(eq(s.quoteOfferRevisions.quoteId, f.q.id)), frozen);
  await f.command("depart");
  await assert.rejects(f.allocate("confirm", { roster: [{ crewId: f.person.id, vehicleId: f.vehicle.id, function: "driver" }] }), /Protected Operations/);
});

test("pending drafts never reserve or auto-confirm; reusable approvals do not manufacture readiness", async () => {
  const f = await fixture(), next = await newPerson(f, false);
  const oldHolds = await db.select().from(s.crewAssignmentReservations).where(eq(s.crewAssignmentReservations.assignmentId, f.assignment.id));
  await f.allocate("draft", { roster: [{ crewId: next.id, vehicleId: f.vehicle.id, function: "driver" }] });
  assert.deepEqual(await db.select().from(s.crewAssignmentReservations).where(eq(s.crewAssignmentReservations.assignmentId, f.assignment.id)), oldHolds);
  await assert.rejects(f.allocate("confirm", { roster: [{ crewId: next.id, vehicleId: f.vehicle.id, function: "driver" }] }), /credential_approval_required/);
  await f.approvePerson(next.id);
  const state = await db.query.serviceAllocations.findFirst({ where: eq(s.serviceAllocations.assignmentId, f.assignment.id) });
  assert.equal(state!.confirmed[0].crewId, f.person.id, "credential approval cannot silently confirm another roster");
  await f.allocate("confirm", { roster: [{ crewId: next.id, vehicleId: f.vehicle.id, function: "driver" }] });
  assert.equal((await f.report()).teams.operations.approval, null);
  const projection = await credentialProjection(db, f.partner.id, next.id, f.assignment.endsAt);
  assert.equal(projection.approvals.driver.valid, true);
});

test("unrelated invalidations, suspension and expired credentials cannot be revived by swapping", async () => {
  const f = await fixture(), next = await newPerson(f);
  await f.evidence(); await f.approve();
  await db.update(s.partnerVehicles).set({ isActive: false }).where(eq(s.partnerVehicles.id, f.vehicle.id));
  await db.update(s.partnerVehicles).set({ isActive: true }).where(eq(s.partnerVehicles.id, f.vehicle.id));
  await f.allocate("confirm", { roster: [{ crewId: next.id, vehicleId: f.vehicle.id, function: "driver" }] });
  assert.equal((await f.report()).teams.operations.valid, false);
  await f.command("approve_operations");
  await f.approvePerson(next.id, "driver", "suspended");
  assert.equal((await f.report()).ready, false);
  await assert.rejects(f.command("depart"), /Both current/);
  await assert.rejects(f.allocate("confirm", { roster: [{ crewId: next.id, vehicleId: f.vehicle.id, function: "driver" }] }), /credential_approval_required/);
  await db.update(s.partnerCrews).set({ licenseExpiresOn: "2000-01-01" }).where(eq(s.partnerCrews.id, f.person.id));
  await assert.rejects(f.allocate("confirm", { roster: [{ crewId: f.person.id, vehicleId: f.vehicle.id, function: "driver" }] }), /credential_approval_required/);
});

test("roster concurrency and exact retries retain old resources on stale or invalid replacements", async () => {
  const f = await fixture(), next = await newPerson(f);
  const version = (await db.query.serviceAllocations.findFirst({ where: eq(s.serviceAllocations.assignmentId, f.assignment.id) }))!.version;
  const body = { command: "confirm", key: crypto.randomUUID(), expectedVersion: version, reason: "Synthetic exact retry",
    roster: [{ crewId: next.id, vehicleId: f.vehicle.id, function: "driver" }] };
  const both = await Promise.all([0, 1].map(() => serviceAllocationCommand(f.assignment.id, body, { userId: f.admin.id }, true)));
  assert.deepEqual(both[0], both[1]);
  await assert.rejects(serviceAllocationCommand(f.assignment.id, { ...body, reason: "Changed payload" }, { userId: f.admin.id }, true), /key reused/);
  const holds = await db.select().from(s.crewAssignmentReservations).where(eq(s.crewAssignmentReservations.assignmentId, f.assignment.id));
  await assert.rejects(f.allocate("confirm", { roster: [{ crewId: next.id, vehicleId: f.vehicle.id, function: "helper" }] }), /driver_required/);
  await assert.rejects(f.allocate("confirm", { expectedVersion: version, roster: body.roster }), /Allocation changed/);
  await assert.rejects(f.allocate("confirm", { roster: [...body.roster, ...body.roster] }), /Each person/);
  assert.deepEqual(await db.select().from(s.crewAssignmentReservations).where(eq(s.crewAssignmentReservations.assignmentId, f.assignment.id)), holds);
});

test("Mover managers request but cannot replace vehicles or self-approve, and preferences never book resources", async () => {
  const f = await fixture();
  const [membership] = await db.insert(s.partnerCompanyMemberships).values({ companyId: f.partner.id, userId: f.mover.id, role: "owner", status: "active" }).returning();
  await db.insert(s.userRoles).values({ userId: f.mover.id, role: "mover" });
  const actor = { userId: f.mover.id, companyId: f.partner.id, membershipId: membership.id };
  const profile = await credentialProjection(db, f.partner.id, f.person.id);
  await savePersonnelPreferences(f.person.id, { expectedCompanyId: f.partner.id, expectedVersion: profile.profile.version,
    capabilities: ["driver", "helper"], habitualVehicleId: f.vehicle.id }, actor);
  assert.equal((await credentialProjection(db, f.partner.id, f.person.id)).approvals.driver.valid, true);
  const holds = await db.select().from(s.assignmentReservations).where(eq(s.assignmentReservations.assignmentId, f.assignment.id));
  await f.allocate("request_vehicle", { vehicleIds: [f.vehicle.id] }, actor, false);
  assert.deepEqual(await db.select().from(s.assignmentReservations).where(eq(s.assignmentReservations.assignmentId, f.assignment.id)), holds);
  await assert.rejects(f.allocate("validate_vehicles", { vehicleIds: [f.vehicle.id] }, actor, false), /Operations only/);
  const request = (await db.select().from(s.serviceVehicleRequests).where(eq(s.serviceVehicleRequests.assignmentId, f.assignment.id)))[0];
  await f.allocate("deny_vehicle", { requestId: request.id });
  assert.equal((await db.query.serviceVehicleRequests.findFirst({ where: eq(s.serviceVehicleRequests.id, request.id) }))!.status, "denied");
  await assert.rejects(decideCredential(f.person.id, { companyId: f.partner.id, function: "driver", status: "approved",
    reason: "Forged", evidenceReference: "Forged", expectedVersion: profile.profile.version + 1, key: crypto.randomUUID() }, actor), /Active service role/);
  await assert.rejects(allocationView(db, f.assignment.id, { ...actor, companyId: "foreign" }, false), /not found/);
  await db.update(s.partnerCompanyMemberships).set({ status: "suspended" }).where(eq(s.partnerCompanyMemberships.id, membership.id));
  await assert.rejects(f.allocate("draft", { roster: [] }, actor, false), /authority required/);
});

test("multi-vehicle functions, replacement rollback, and buffered individual conflicts use actual service rows", async () => {
  const f = await fixture(), next = await newPerson(f);
  await f.approvePerson(f.person.id, "helper");
  const [vehicle] = await db.insert(s.partnerVehicles).values({ moverProfileId: f.partner.id, name: "Synthetic second van",
    truckTypeId: f.vehicle.truckTypeId, legacyCapacityNeedsReview: false }).returning();
  await db.insert(s.vehicleAvailabilityWindows).values({ vehicleId: vehicle.id,
    startsAt: new Date(+f.assignment.startsAt - 7200000), endsAt: new Date(+f.assignment.endsAt + 7200000) });
  await f.evidence(); await f.approve();
  await f.allocate("validate_vehicles", { vehicleIds: [f.vehicle.id, vehicle.id] });
  assert.equal((await f.report()).teams.operations.valid, false, "vehicle changes always require fresh readiness");
  const roster = [{ crewId: f.person.id, vehicleId: vehicle.id, function: "driver" },
    { crewId: next.id, vehicleId: f.vehicle.id, function: "driver" }];
  await f.allocate("confirm", { roster });
  const links = await db.select().from(s.assignmentCrews).where(eq(s.assignmentCrews.assignmentId, f.assignment.id));
  assert.deepEqual(links.map(r => [r.crewId, r.vehicleId]).sort(), roster.map(r => [r.crewId, r.vehicleId]).sort());
  await assert.rejects(f.allocate("confirm", { roster: [{ ...roster[0], function: "helper" }, roster[1]] }), /driver_required/);
  const holds = await db.select().from(s.assignmentReservations).where(eq(s.assignmentReservations.assignmentId, f.assignment.id));
  await assert.rejects(f.allocate("validate_vehicles", { vehicleIds: ["foreign"] }), /ownership and capacity/);
  assert.deepEqual(await db.select().from(s.assignmentReservations).where(eq(s.assignmentReservations.assignmentId, f.assignment.id)), holds);
  const [conflictQuote] = await db.insert(s.quotes).values({ userId: f.q.userId, fromAddress: "Synthetic", toAddress: "Synthetic",
    homeSize: "studio", serviceMode: "general_point_to_point", moveDate: f.assignment.startsAt }).returning()
    .catch(e => { throw e.cause || e; });
  const [conflict] = await db.insert(s.dispatchAssignments).values({ quoteId: conflictQuote.id, moverProfileId: f.partner.id,
    startsAt: new Date(+f.assignment.endsAt + 10 * 60000), endsAt: new Date(+f.assignment.endsAt + 20 * 60000) }).returning();
  await db.insert(s.crewAssignmentReservations).values({ assignmentId: conflict.id, crewId: next.id,
    startsAt: conflict.startsAt, endsAt: conflict.endsAt, status: "confirmed" });
  await assert.rejects(f.allocate("confirm", { roster }), /personnel_buffered_availability/);
  assert.deepEqual(await db.select().from(s.assignmentCrews).where(eq(s.assignmentCrews.assignmentId, f.assignment.id)), links);
});

test("oversized items block new too-small vehicle selections with the reason, never saved validations", async () => {
  const f = await fixture();
  const [base] = await db.select().from(s.truckTypes).where(eq(s.truckTypes.id, f.vehicle.truckTypeId!));
  const original = { cargoLengthM: base.cargoLengthM, cargoWidthM: base.cargoWidthM, cargoHeightM: base.cargoHeightM,
    doorWidthM: base.doorWidthM, doorHeightM: base.doorHeightM };
  const categoryKey = `allocation-fridge-${f.q.id}`;
  await db.insert(s.inventoryCategories).values({ key: categoryKey, labelEs: "Refrigeradores", labelEn: "Fridges",
    estLengthM: "0.80", estWidthM: "0.70", estHeightM: "1.90", mustStayUpright: true });
  // Fixture-only: the booked quote's scope is locked, so seed inventory as if captured before booking.
  await db.execute(sql`ALTER TABLE inventory_items DISABLE TRIGGER quote_scope_guard`);
  try { await db.insert(s.inventoryItems).values({ quoteId: f.q.id, itemName: "Refrigerador", category: categoryKey, quantity: 1 }); }
  finally { await db.execute(sql`ALTER TABLE inventory_items ENABLE TRIGGER quote_scope_guard`); }
  const { id: _id, ...typeFields } = base;
  const addVehicle = async (name: string, dims: Record<string, string | null>) => {
    const [type] = await db.insert(s.truckTypes).values({ ...typeFields, name: `${name} ${f.q.id}`, ...dims }).returning();
    const [vehicle] = await db.insert(s.partnerVehicles).values({ moverProfileId: f.partner.id, name, truckTypeId: type.id,
      legacyCapacityNeedsReview: false }).returning();
    await db.insert(s.vehicleAvailabilityWindows).values({ vehicleId: vehicle.id,
      startsAt: new Date(+f.assignment.startsAt - 7200000), endsAt: new Date(+f.assignment.endsAt + 7200000) });
    return vehicle;
  };
  try {
    // Shrinking the existing van's type after validation does not retroactively invalidate it.
    await db.update(s.truckTypes).set({ cargoLengthM: "3.00", cargoWidthM: "1.80", cargoHeightM: "1.50", doorWidthM: null, doorHeightM: null })
      .where(eq(s.truckTypes.id, base.id));
    const view: any = await db.transaction(tx => allocationView(tx, f.assignment.id, { userId: f.admin.id }, true));
    assert.equal(view.vehicleValidation.valid, true, "saved validations are not re-judged by the size rule");
    assert.equal(view.rosterConfirmed, true);
    assert.equal(view.sizeRequirements[0].label, "Refrigerador");
    assert.equal(Number(view.fleet.find((v: any) => v.id === f.vehicle.id).truck.cargoHeightM), 1.5, "the UI can flag before saving");
    const holds = await db.select().from(s.assignmentReservations).where(eq(s.assignmentReservations.assignmentId, f.assignment.id));
    await assert.rejects(f.allocate("validate_vehicles", { vehicleIds: [f.vehicle.id] }),
      (e: any) => e.status === 422 && /Refrigerador no cabe \(alto\)/.test(e.message));
    assert.deepEqual(await db.select().from(s.assignmentReservations).where(eq(s.assignmentReservations.assignmentId, f.assignment.id)), holds);
    const unconfirmed = await addVehicle("Synthetic unmeasured van", { cargoLengthM: null, cargoWidthM: null, cargoHeightM: null, doorWidthM: null, doorHeightM: null });
    await f.allocate("validate_vehicles", { vehicleIds: [unconfirmed.id] });
    const tall = await addVehicle("Synthetic tall van", { cargoLengthM: "3.00", cargoWidthM: "1.80", cargoHeightM: "2.20", doorWidthM: null, doorHeightM: null });
    await f.allocate("validate_vehicles", { vehicleIds: [f.vehicle.id, tall.id] });
    const linked = await db.select().from(s.assignmentVehicles).where(eq(s.assignmentVehicles.assignmentId, f.assignment.id));
    assert.deepEqual(linked.map(r => r.vehicleId).sort(), [f.vehicle.id, tall.id].sort(), "one vehicle that fits is enough");
    // Quote-level Operations selection uses the same rule.
    const start = new Date(+f.assignment.startsAt + 3 * 86400000), end = new Date(+start + 3600000);
    await db.insert(s.vehicleAvailabilityWindows).values({ vehicleId: f.vehicle.id, startsAt: new Date(+start - 3600000), endsAt: new Date(+end + 3600000) });
    const [other] = await db.insert(s.quotes).values({ userId: f.q.userId, fromAddress: "Synthetic", toAddress: "Synthetic",
      homeSize: "studio", serviceMode: "general_point_to_point", moveDate: start }).returning();
    await db.insert(s.inventoryItems).values({ quoteId: other.id, itemName: "Refrigerador", category: categoryKey, quantity: 1 });
    await assert.rejects(selectQuoteVehicles(other.id, { moverProfileId: f.partner.id, vehicleIds: [f.vehicle.id], startsAt: start, endsAt: end,
      expectedVersion: 0, key: crypto.randomUUID(), reason: "Synthetic too-small selection" }, { userId: f.ops.id, activeRole: f.roles.ops }),
      /Refrigerador no cabe \(alto\)/);
    assert.equal((await db.select().from(s.quoteVehicleSelections).where(eq(s.quoteVehicleSelections.quoteId, other.id))).length, 0);
  } finally {
    await db.update(s.truckTypes).set(original).where(eq(s.truckTypes.id, base.id));
  }
});

test("inline credential decisions bind shared versions, reject incomplete evidence and retain private boundaries", async () => {
  const f = await fixture(), next = await newPerson(f, false);
  const type: any = await saveDocumentType(null, { key: crypto.randomUUID(), nameEs: "Credencial sintética", nameEn: "Synthetic credential",
    scope: "personnel", isRequired: true, requiresExpiry: true }, f.admin.id);
  await assert.rejects(f.approvePerson(next.id), /Review required documents/);
  const pdf = Buffer.from("%PDF-1.4\nSynthetic only\n%%EOF").toString("base64");
  const privateType: any = await saveDocumentType(null, { key: crypto.randomUUID(), nameEs: "Privado", nameEn: "Private",
    scope: "personnel", isRequired: false }, f.admin.id);
  await uploadLibraryDocument(f.partner.id, f.mover.id, { documentTypeId: privateType.id, crewId: next.id,
    fileName: "private.pdf", fileType: "application/pdf", fileData: pdf });
  let projection = await credentialProjection(db, f.partner.id, next.id);
  assert.equal(JSON.stringify(projection).includes("private.pdf"), false);
  const doc: any = await uploadLibraryDocument(f.partner.id, f.mover.id, { documentTypeId: type.id, crewId: next.id,
    fileName: "shared.pdf", fileType: "application/pdf", fileData: pdf, expiresOn: "2099-01-01" });
  await reviewLibraryDocument(doc.id, f.admin.id, { status: "changes_requested", reviewNote: "Synthetic clearer copy" });
  await assert.rejects(f.approvePerson(next.id), /Review required documents/);
  const renewal: any = await uploadLibraryDocument(f.partner.id, f.mover.id, { documentTypeId: type.id, crewId: next.id,
    fileName: "shared.pdf", fileType: "application/pdf", fileData: pdf, expiresOn: "2099-01-01" });
  await reviewLibraryDocument(renewal.id, f.admin.id, { status: "approved" });
  await f.approvePerson(next.id);
  projection = await credentialProjection(db, f.partner.id, next.id, f.assignment.endsAt);
  assert.equal(projection.approvals.driver.valid, true);
  const upcoming = await f.allocate("draft", { roster: [{ crewId: next.id, vehicleId: f.vehicle.id, function: "driver" }] });
  assert.equal(upcoming.confirmed[0].crewId, f.person.id);
  const replacement: any = await uploadLibraryDocument(f.partner.id, f.mover.id, { documentTypeId: type.id, crewId: next.id,
    fileName: "new.pdf", fileType: "application/pdf", fileData: pdf, expiresOn: "2099-01-01" });
  assert.equal((await credentialProjection(db, f.partner.id, next.id)).approvals.driver.valid, false, "renewals never inherit the old approval");
  await reviewLibraryDocument(replacement.id, f.admin.id, { status: "rejected", reviewNote: "Synthetic rejection" });
  await assert.rejects(f.approvePerson(next.id), /Review required documents/);
  await assert.rejects(db.update(s.personnelCredentialDecisions).set({ status: "approved" })
    .where(eq(s.personnelCredentialDecisions.crewId, next.id)), /Failed query/);
  await db.update(s.documentTypes).set({ isActive: false }).where(eq(s.documentTypes.id, type.id));
  await db.update(s.documentTypes).set({ isActive: false }).where(eq(s.documentTypes.id, privateType.id));
});

test("Operations has an independent no-hold vehicle decision and real HTTP allocation authority", async () => {
  const f = await fixture();
  const [quote] = await db.insert(s.quotes).values({ userId: f.q.userId, fromAddress: "Synthetic", toAddress: "Synthetic",
    homeSize: "studio", serviceMode: "general_point_to_point", moveDate: f.assignment.startsAt }).returning()
    .catch(e => { throw e.cause || e; });
  const vehicleHolds = await db.select().from(s.assignmentReservations);
  // Select the actual owned unit at a different available time: no reservation.
  const start = new Date(+f.assignment.startsAt + 2 * 86400000), end = new Date(+start + 3600000);
  await db.insert(s.vehicleAvailabilityWindows).values({ vehicleId: f.vehicle.id,
    startsAt: new Date(+start - 3600000), endsAt: new Date(+end + 3600000) });
  const selected = await selectQuoteVehicles(quote.id, { moverProfileId: f.partner.id, vehicleIds: [f.vehicle.id],
    startsAt: start, endsAt: end, expectedVersion: 0, key: crypto.randomUUID(), reason: "Synthetic Operations validation" },
    { userId: f.ops.id, activeRole: f.roles.ops });
  assert.deepEqual(selected.selection.vehicleIds, [f.vehicle.id]);
  assert.equal(selected.selection.actorId, f.ops.id);
  assert.deepEqual(await db.select().from(s.assignmentReservations), vehicleHolds);
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-fixture-actor");
    req.session = { activePlatformRole: req.header("x-fixture-role") };
    next();
  });
  registerServiceAllocationRoutes(app as any, [], dispatchErrors);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const request = (path: string, method = "GET", body?: any, actor = f.ops.id, role = f.roles.ops) =>
    fetch(`http://127.0.0.1:${address.port}${path}`, { method, headers: { "Content-Type": "application/json",
      "x-fixture-actor": actor, "x-fixture-role": role }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    const path = `/admin/dispatch/assignments/${f.assignment.id}/allocation`;
    let result = await request(path); assert.equal(result.status, 200, await result.clone().text());
    const current = await result.json(); assert.equal(current.canReview, true);
    result = await request(`/admin/dispatch/personnel/${f.person.id}/credentials?companyId=${f.partner.id}`);
    assert.equal(result.status, 200);
    const data = await result.json();
    const sharedType: any = await saveDocumentType(null, { key: crypto.randomUUID(), nameEs: "Evidencia compartida", nameEn: "Shared evidence",
      scope: "personnel", handlingMode: "review", isRequired: true }, f.admin.id);
    const privateType: any = await saveDocumentType(null, { key: crypto.randomUUID(), nameEs: "Privado", nameEn: "Private",
      scope: "personnel", handlingMode: "private" }, f.admin.id);
    const upload = (typeId: string) => uploadLibraryDocument(f.partner.id, f.mover.id, { documentTypeId: typeId, crewId: f.person.id,
      fileName: "synthetic.pdf", fileType: "application/pdf", fileData: Buffer.from("%PDF-1.4\nSynthetic only\n%%EOF").toString("base64") });
    const shared = await upload(sharedType.id), privateFile = await upload(privateType.id);
    const filePath = (documentId: string) => `/admin/dispatch/personnel/${f.person.id}/credential-documents/${documentId}`;
    result = await request(filePath(shared.id) + `/file?companyId=${f.partner.id}`);
    assert.equal(result.status, 200); assert.equal(result.headers.get("cache-control"), "private, no-store");
    result = await request(filePath(shared.id) + "/review", "PUT", { companyId: f.partner.id, status: "approved" });
    assert.equal(result.status, 200, await result.clone().text());
    result = await request(filePath(privateFile.id) + `/file?companyId=${f.partner.id}`); assert.equal(result.status, 404);
    result = await request(filePath(shared.id) + "/file?companyId=foreign"); assert.equal(result.status, 404);
    result = await request(filePath(privateFile.id) + "/review", "PUT", { companyId: f.partner.id, status: "approved" });
    assert.equal(result.status, 404);
    result = await request(`/admin/dispatch/personnel/${f.person.id}/credentials`, "POST", {
      companyId: f.partner.id, function: "helper", status: "approved", reason: "Synthetic inline Operations decision",
      evidenceReference: "Synthetic inspection", expectedVersion: data.profile.version, key: crypto.randomUUID() });
    assert.equal(result.status, 200, await result.clone().text());
    result = await request(`/admin/dispatch/personnel/${f.person.id}/credentials`, "POST", {}, f.finance.id, f.roles.finance);
    assert.equal(result.status, 403);
    result = await request(`/admin/dispatch/personnel/${f.person.id}/credentials?companyId=foreign`);
    assert.equal(result.status, 404);
    result = await request(path, "POST", { command: "confirm", expectedVersion: current.version,
      key: crypto.randomUUID(), reason: "Synthetic rejected change", roster: [{ crewId: f.person.id, vehicleId: f.vehicle.id, function: "pilot" }] });
    assert.equal(result.status, 400);
    const error = await result.json(); assert.equal(typeof error.message, "string"); assert.ok(error.fields);
    for (const id of [sharedType.id, privateType.id]) await db.update(s.documentTypes).set({ isActive: false }).where(eq(s.documentTypes.id, id));
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("missing optional allocation prerequisites fail clearly without breaking ordinary personnel reads", async () => {
  const f = await fixture();
  await pool.query("ALTER TABLE service_allocations RENAME TO allocation_temporarily_missing");
  try {
    await assert.rejects(allocationView(db, f.assignment.id, { userId: f.admin.id }, true), (e: any) =>
      e.status === 503 && /Allocation setup required/.test(e.message));
    assert.equal((await db.query.partnerCrews.findFirst({ where: eq(s.partnerCrews.id, f.person.id) }))?.name, f.person.name);
  } finally { await pool.query("ALTER TABLE allocation_temporarily_missing RENAME TO service_allocations"); }
});

test("startup installation is idempotent and refuses changed guard bodies atomically", async () => {
  const { ensureServiceAllocation } = await import("./serviceAllocationInstall");
  assert.equal(await ensureServiceAllocation(), true);
  assert.equal(await ensureServiceAllocation(), true);
  const original = (await pool.query("SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure('retain_service_allocation_evidence()')")).rows[0].prosrc;
  try {
    await pool.query("CREATE OR REPLACE FUNCTION retain_service_allocation_evidence() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NEW; END$$");
    assert.equal(await ensureServiceAllocation(), false, "guard drift cannot be overwritten at republish");
  } finally {
    await pool.query(`CREATE OR REPLACE FUNCTION retain_service_allocation_evidence() RETURNS trigger LANGUAGE plpgsql AS $$${original}$$`);
  }
});

test("dual explicit team approvals gate execution; immutable performance and commercial closure are exactly once", async () => {
  const f = await fixture();
  await assert.rejects(f.command("depart"), /Both current/);
  for (const key of s.SERVICE_CHECKLIST_KEYS) await setChecklist(f.service.id, key, true, f.admin.id);
  assert.equal((await f.report()).ready, false, "ordinary checklist ticks cannot approve either team");
  await f.evidence();
  await f.command("approve_operations");
  assert.equal((await f.report()).ready, false);
  await assert.rejects(f.command("depart"), /Both current/);
  await f.command("approve_cx", {}, f.cx);
  assert.equal((await f.report()).ready, true);
  await assert.rejects(f.command("start"), /in order/);
  await f.command("depart");
  await assert.rejects(f.command("perform", { outstandingItems: [], incidents: [] }), /in order/);
  await f.command("start");
  await assert.rejects(f.command("perform", { evidenceReference: undefined, outstandingItems: [], incidents: [] }), /evidence/);
  await assert.rejects(f.command("perform"), /explicit outstanding/);
  const version = (await f.report()).version;
  const body = { command: "perform", expectedVersion: version, key: "synthetic-perform-replay", evidenceReference: "synthetic-signoff",
    outstandingItems: ["Customer Care follow-up"], incidents: [] };
  const results = await Promise.all([serviceCommand(f.service.id, body, f.ops.id), serviceCommand(f.service.id, body, f.ops.id)]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[0].completion.quoteId, f.q.id);
  assert.equal((await db.select().from(s.servicePhysicalCompletions).where(eq(s.servicePhysicalCompletions.serviceId, f.service.id))).length, 1);
  assert.equal((await db.select().from(s.serviceFeedbackRequests).where(eq(s.serviceFeedbackRequests.serviceId, f.service.id))).length, 1);
  const timeline = await db.select().from(s.serviceTimelineEvents).where(eq(s.serviceTimelineEvents.serviceId, f.service.id));
  assert.equal(timeline.filter(x => x.type === "service.perform").length, 1);
  assert.equal(timeline.filter(x => x.type === "service.feedback_issued").length, 1);
  assert.equal((timeline.find(x => x.type === "service.feedback_issued")!.metadata as any).deliveryStatus, "suppressed");
  assert.equal((await db.query.quotes.findFirst({ where: eq(s.quotes.id, f.q.id) }))!.commercialStage, "completed");
  const closures = await db.select().from(s.quoteServiceCompletions).where(eq(s.quoteServiceCompletions.quoteId, f.q.id));
  assert.equal(closures.length, 1);
  assert.equal(closures[0].actorId, f.ops.id, "Operations execute suffices; quote-management authority is not required");
  assert.equal(closures[0].completedAt.toISOString(), results[0].completion.completedAt);
  assert.equal((await db.select().from(s.quoteStatusHistory).where(and(
    eq(s.quoteStatusHistory.quoteId, f.q.id), eq(s.quoteStatusHistory.toStatus, "completed")))).length, 1);
  await assert.rejects(serviceCommand(f.service.id, { ...body, evidenceReference: "different" }, f.ops.id), /different command/);
  await assert.rejects(f.command("start"), /Terminal/);
  await assert.rejects(transitionService(f.service.id, "confirmed", f.admin.id), /terminal|Historical/i);
  await assert.rejects(db.update(s.servicePhysicalCompletions).set({ evidenceReference: "overwrite" }).where(eq(s.servicePhysicalCompletions.serviceId, f.service.id)), /immutable|Failed query/);
  await assert.rejects(db.update(s.operationalServices).set({ stage: "confirmed" }).where(eq(s.operationalServices.id, f.service.id)), /Terminal|Failed query/);
});

async function seedDepartedSubsection(f: Awaited<ReturnType<typeof fixture>>) {
  // Historical subsection/manual cohort already departed before protocol 2.
  // These are original fixture reviews, not retrospective legacy team approvals.
  const quote = (await db.query.quotes.findFirst({ where: eq(s.quotes.id, f.q.id) }))!;
  const working = initialServiceWorkingDetails(f.service, quote);
  working.allocation = { method: "manual", note: "Synthetic original offline allocation" };
  working.reviews = Object.fromEntries(["contact", "route", "inventory", "appointment", "allocation", "price"].map(section =>
    [section, { actorId: f.cx.id, activeRole: f.roles.cx, at: new Date().toISOString() }]));
  working.preparationCompletion = { actorId: f.cx.id, activeRole: f.roles.cx, at: new Date().toISOString(),
    fingerprint: preparationReviewFingerprint(working) };
  await db.insert(s.servicePreparations).values({ serviceId: f.service.id, workingDetails: working, departedAt: new Date() });
  await db.update(s.operationalServices).set({ stage: "in_progress", startedAt: new Date() }).where(eq(s.operationalServices.id, f.service.id));
  assert.equal((await f.report()).ready, true);
}

test("backfilled in-progress services complete without inventing commercial confirmation or repeating preparation", async () => {
  const f = await fixture(q => q, true);
  await seedDepartedSubsection(f);
  const before = await getServiceDetail(f.service.id);
  // A direct write with mismatched timestamps still cannot manufacture performance.
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql.raw(await readFile("migrations/0092_service_subsection_completion.sql", "utf8")));
    await tx.execute(sql`select set_config('app.service_completion_id',${f.service.id},true),
      set_config('app.quote_actor',${f.ops.id},true), set_config('app.service_execution_role',${f.roles.ops},true)`);
    await tx.insert(s.servicePhysicalCompletions).values({ serviceId: f.service.id, quoteId: f.q.id,
      actorId: f.ops.id, completedAt: new Date(), evidenceReference: "Synthetic signoff", outstandingItems: [], incidents: [] });
    await tx.update(s.operationalServices).set({ stage: "service_performed", finishedAt: new Date(0), completedAt: new Date() })
      .where(eq(s.operationalServices.id, f.service.id));
  }), (e: any) => {
    assert.equal(e.cause?.code, "P0001");
    assert.match(e.cause?.where || "", /guard_service_outcome/, e.cause?.message);
    assert.match(e.cause?.message || "", /authorized linked service completion/);
    return true;
  });
  assert.deepEqual(await getServiceDetail(f.service.id), before);
  for (const table of [s.servicePhysicalCompletions, s.serviceFeedbackRequests, s.quoteServiceCompletions])
    assert.equal((await db.select().from(table).where(eq(table.serviceId, f.service.id))).length, 0);
  await db.update(s.servicePreparations).set({ approvals: {}, workingDetails: null })
    .where(eq(s.servicePreparations.serviceId, f.service.id));
  assert.equal((await f.report()).ready, false);
  assert.equal((await f.report()).completionBlocker, null);
  const completed = await f.command("perform", { outstandingItems: ["Retain pending"], incidents: ["Retain incident"] });
  assert.equal(completed.stage, "service_performed");
  const after = (await getServiceDetail(f.service.id))!;
  assert.equal(after.service.stage, "service_performed");
  assert.equal(after.quote.commercialStage, before!.quote.commercialStage);
  assert.equal(after.quote.commercialConfirmedAt, before!.quote.commercialConfirmedAt);
  assert.equal((await db.select().from(s.quoteServiceCompletions).where(eq(s.quoteServiceCompletions.serviceId, f.service.id))).length, 0);
  const [physical] = await db.select().from(s.servicePhysicalCompletions).where(eq(s.servicePhysicalCompletions.serviceId, f.service.id));
  assert.deepEqual(physical.outstandingItems, ["Retain pending"]);
  assert.deepEqual(physical.incidents, ["Retain incident"]);
});

test("historical in-progress services need no fabricated departure, start or preparation history", async () => {
  const f = await fixture(q => q, true);
  await seedDepartedSubsection(f);
  await db.delete(s.servicePreparations).where(eq(s.servicePreparations.serviceId, f.service.id));
  await db.update(s.operationalServices).set({ startedAt: null }).where(eq(s.operationalServices.id, f.service.id));
  const result = await f.command("perform", { outstandingItems: [], incidents: [] });
  assert.equal(result.stage, "service_performed");
  const state = await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, f.service.id) });
  assert.equal(state!.departedAt, null);
  assert.deepEqual(state!.approvals, {});
  const service = await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) });
  assert.equal(service!.startedAt, null);
});

test("eligible already-departed subsection services complete under the installed predecessor without retrospective approvals", async () => {
  const f = await fixture();
  await seedDepartedSubsection(f);
  const successor = (await (await import("../serviceHandoffGuardInstall")).handoffGuardSources())[1].statement;
  await db.execute(sql.raw(await readFile("migrations/0092_service_subsection_completion.sql", "utf8")));
  try {
    const { ensureServicePhysicalProgression } = await import("../servicePhysicalProgressionInstall");
    await ensureServicePhysicalProgression();
    await ensureServicePhysicalProgression();
    assert.equal((await f.report()).completionBlocker, null);
    const completed = await f.command("perform", { outstandingItems: [], incidents: [] });
    assert.equal(completed.stage, "service_performed");
    const reloaded = (await getServiceDetail(f.service.id))!;
    assert.equal(reloaded.service.stage, "service_performed");
    assert.equal(reloaded.quote.commercialStage, "completed");
    const state = (await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, f.service.id) }))!;
    assert.deepEqual(state.approvals, {});
    assert.equal((state.workingDetails as any).preparationWorkflow, undefined);
  } finally {
    await db.execute(sql.raw(successor));
    await db.execute(sql.raw(await readFile("migrations/0101_service_physical_progression.sql", "utf8")));
  }
});

test("completion HTTP boundary rolls back a late commercial-history rejection, then saves and replays exactly once", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx); await f.evidence(); await f.approve();
  await f.command("depart"); await f.command("start");
  const before = await getServiceDetail(f.service.id);
  const input = { command: "perform", expectedVersion: (await f.report()).version, key: crypto.randomUUID(),
    evidenceReference: "Synthetic retained signoff", outstandingItems: ["Pending CX"], incidents: ["Retained incident"] };
  const app = express(); app.use(express.json());
  app.post("/commands/perform", async (req, res) => {
    try { res.json(await serviceCommand(f.service.id, req.body, f.ops.id, f.roles.ops)); }
    catch (error) { serviceCommandFailure(res, error); }
  });
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const endpoint = `http://127.0.0.1:${(server.address() as any).port}/commands/perform`;
  const post = () => fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  try {
    await db.execute(sql.raw(`CREATE FUNCTION synthetic_completion_history_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.to_status='completed' THEN RAISE EXCEPTION 'Synthetic private SQL rejection'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER synthetic_completion_history BEFORE INSERT ON quote_status_history
      FOR EACH ROW EXECUTE FUNCTION synthetic_completion_history_failure()`));
    try {
      const failed = await post(), body = await failed.json();
      assert.equal(failed.status, 500);
      assert.equal(body.code, "SERVICE_OPERATION_FAILED");
      assert.match(body.message, /No se pudo confirmar/);
      assert.match(body.supportReference, /^[0-9a-f-]{36}$/);
      assert.doesNotMatch(JSON.stringify(body), /Synthetic private|SQL|Pending CX/);
      assert.deepEqual(await getServiceDetail(f.service.id), before);
      for (const table of [s.servicePhysicalCompletions, s.serviceFeedbackRequests, s.quoteServiceCompletions])
        assert.equal((await db.select().from(table).where(eq(table.serviceId, f.service.id))).length, 0);
    } finally {
      await db.execute(sql.raw("DROP TRIGGER synthetic_completion_history ON quote_status_history; DROP FUNCTION synthetic_completion_history_failure()"));
    }
    const first = await post(), saved = await first.json();
    assert.equal(first.status, 200);
    assert.equal(saved.stage, "service_performed");
    assert.equal((await getServiceDetail(f.service.id))!.service.stage, "service_performed");
    assert.deepEqual(await (await post()).json(), saved);
    const stale = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, key: crypto.randomUUID() }) });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, "SERVICE_NOT_ELIGIBLE");
    for (const table of [s.servicePhysicalCompletions, s.serviceFeedbackRequests, s.quoteServiceCompletions])
      assert.equal((await db.select().from(table).where(eq(table.serviceId, f.service.id))).length, 1);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("service readiness accepts company activation bypass but retains live resources and separate Operations/CX approvals", async () => {
  const f = await fixture();
  const [unfinished] = await db.update(s.moverProfiles).set({ onboardingComplete: false })
    .where(eq(s.moverProfiles.id, f.partner.id)).returning();
  await setMoverOperatingAccess(f.partner.id, { userId: f.admin.id, role: "super_admin" }, {
    action: "activate", bypassRequirements: true, expectedVersion: 0,
    expectedUpdatedAt: unfinished.updatedAt.toISOString(), reason: "Synthetic service-readiness activation",
  });
  const report = await f.report();
  assert.equal(report.teams.operations.blockers.includes("partner_ineligible"), false);
  assert.equal(report.ready, false, "activation is not either team's preparation approval");
  await f.evidence();
  await f.approve();
  assert.equal((await f.report()).ready, true);
  await db.update(s.partnerVehicles).set({ isActive: false }).where(eq(s.partnerVehicles.id, f.vehicle.id));
  assert.equal((await f.report()).ready, false, "company activation never bypasses resource identity");
  assert.equal((await listOperationalServices({ quoteId: f.q.id, view: "ready_for_service" })).length, 1,
    "Legacy ready placement is grandfathered without fabricating current resource readiness");
  assert.equal((await listOperationalServices({ quoteId: f.q.id, view: "preparing" })).some(row => row.id === f.service.id), false);
  await db.update(s.partnerVehicles).set({ isActive: true }).where(eq(s.partnerVehicles.id, f.vehicle.id));
  const [active] = await db.select().from(s.moverProfiles).where(eq(s.moverProfiles.id, f.partner.id));
  await setMoverOperatingAccess(f.partner.id, { userId: f.admin.id, role: "super_admin" }, {
    action: "deactivate", bypassRequirements: true, expectedVersion: 1,
    expectedUpdatedAt: active.updatedAt.toISOString(), reason: "Synthetic readiness revocation",
  });
  assert.equal((await f.report()).teams.operations.blockers.includes("partner_ineligible"), true);
});

test("fresh active role, revoked membership and Finance cannot substitute; retries reauthorize", async () => {
  const f = await fixture(); await f.evidence();
  await assert.rejects(f.command("approve_cx", {}, f.ops), /active role/);
  await assert.rejects(f.command("approve_operations", {}, f.cx), /active role/);
  await assert.rejects(f.command("depart", {}, f.finance), /active role/);
  await db.insert(s.userRoles).values({ userId: f.both.id, role: f.roles.ops });
  await assert.rejects(f.command("approve_cx", {}, f.both, f.roles.ops), /active role/);
  await f.command("approve_operations", {}, f.both, f.roles.both);
  await f.command("approve_cx", {}, f.both, f.roles.both);
  const body = { command: "depart", expectedVersion: (await f.report()).version, key: "synthetic-revoked-retry", evidenceReference: "synthetic-depart" };
  await serviceCommand(f.service.id, body, f.ops.id);
  await db.update(s.userRoles).set({ isActive: false }).where(and(eq(s.userRoles.userId, f.ops.id), eq(s.userRoles.role, f.roles.ops)));
  await assert.rejects(serviceCommand(f.service.id, body, f.ops.id, f.roles.ops), /Active service role/);
  await db.update(s.users).set({ isActive: false }).where(eq(s.users.id, f.both.id));
  await assert.rejects(f.command("start", {}, f.both, f.roles.both), /Active service role/);
});

test("revision checks and team-specific invalidation distinguish unrelated changes, reverted edits and lost reservations", async () => {
  const f = await fixture(); await f.evidence(); await f.approve();
  const before = await f.report();
  await db.update(s.quotes).set({ adminNotes: "Unrelated internal note" }).where(eq(s.quotes.id, f.q.id));
  await setChecklist(f.service.id, "fleet", false, f.ops.id);
  assert.equal((await f.report()).ready, true);
  await db.update(s.vehicleAvailabilityWindows).set({ label: "Cosmetic calendar label" }).where(eq(s.vehicleAvailabilityWindows.vehicleId, f.vehicle.id));
  assert.equal((await f.report()).ready, true, "unrelated calendar labels do not revoke approval");
  await assert.rejects(f.command("depart", { expectedVersion: before.version - 1 }), /version changed/);
  await f.command("edit_cx", { items: { arrival_preparation: { status: "confirmed", reference: "new customer call" } } }, f.cx);
  let report = await f.report();
  assert.equal(report.teams.operations.valid, true); assert.equal(report.teams.cx.valid, false);
  await f.command("edit_cx", { items: { arrival_preparation: { status: "confirmed", reference: "synthetic:arrival_preparation" } } }, f.cx);
  assert.equal((await f.report()).teams.cx.valid, false, "reverting an edit cannot revive an invalidated approval");
  await f.command("approve_cx", {}, f.cx);
  await db.update(s.assignmentReservations).set({ status: "released", releasedAt: new Date() }).where(eq(s.assignmentReservations.assignmentId, f.assignment.id));
  report = await f.report();
  assert.equal(report.teams.operations.valid, false); assert.equal(report.teams.cx.valid, true);
  assert.ok(report.teams.operations.blockers.includes("vehicle_hold_missing_or_released"));
  await assert.rejects(f.command("depart", { expectedVersion: before.version }), /version changed/);
  await assert.rejects(f.command("depart"), /Both current/);
  await assert.rejects(f.command("approve_operations"), /Preparation blocked/);
  await db.update(s.assignmentReservations).set({ status: "confirmed", releasedAt: null }).where(eq(s.assignmentReservations.assignmentId, f.assignment.id));
  assert.equal((await f.report()).teams.operations.valid, false, "restoring a reservation requires explicit reapproval");
  await f.command("approve_operations");
  await db.update(s.crewAssignmentReservations).set({ status: "released", releasedAt: new Date() }).where(eq(s.crewAssignmentReservations.assignmentId, f.assignment.id));
  assert.ok((await f.report()).teams.operations.blockers.includes("crew_hold_missing_or_released"));
  await assert.rejects(f.command("depart"), /Both current/);
});

test("schedule/scope changes invalidate both teams; changes after departure retain physical history and raise current issues", async () => {
  const f = await fixture(); await f.evidence(); await f.approve(); await f.command("depart");
  const departed = (await f.report()).departedAt;
  const current: any = (await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.snapshot;
  await db.update(s.operationalServices).set({ snapshot: { ...current, addresses: { ...current.addresses, from: "Material access change" } } }).where(eq(s.operationalServices.id, f.service.id));
  const report = await f.report();
  assert.equal(report.teams.operations.valid, false); assert.equal(report.teams.cx.valid, false);
  assert.ok(report.currentIssues.length);
  assert.deepEqual(report.departedAt, departed);
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.stage, "en_route");
  await assert.rejects(f.command("start"), /Both current/);
  await f.approve(); await f.command("start");
  const validPreparation = await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, f.service.id) });
  await db.update(s.operationalServices).set({ stage: "on_hold" }).where(eq(s.operationalServices.id, f.service.id));
  await db.update(s.servicePreparations).set({ approvals: {} }).where(eq(s.servicePreparations.serviceId, f.service.id));
  const version = validPreparation!.version;
  await assert.rejects(transitionService(f.service.id, "confirmed", f.ops.id, undefined, undefined, undefined, undefined, version), /Both current/);
  await assert.rejects(f.command("approve_operations"), /Retired pause/);
  await db.update(s.servicePreparations).set({ approvals: validPreparation!.approvals }).where(eq(s.servicePreparations.serviceId, f.service.id));
  await transitionService(f.service.id, "confirmed", f.ops.id, undefined, undefined, undefined, undefined, version);
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.stage, "in_progress");
});

test("justified applicability, handed-off requirements and ambiguous schedules are not missing evidence", async () => {
  const f = await fixture(); await f.evidence();
  await assert.rejects(f.command("edit_operations", { items: { equipment: { status: "not_applicable", reference: "reviewed" } } }), /justification/);
  await f.command("edit_operations", { items: { equipment: { status: "not_applicable", reference: "reviewed", justification: "No special equipment in agreed scope" } } });
  await f.command("edit_cx", { items: { special_requirements: { status: "handed_off", reference: "case-synthetic", justification: "Operations accepted responsibility in case-synthetic" } } }, f.cx);
  await f.approve(); assert.equal((await f.report()).ready, true);
  const snapshot: any = (await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.snapshot;
  // Corrupt synthetic working evidence, not the protected accepted agreement.
  await db.update(s.servicePreparations).set({ workingDetails: { appointment: {
    serviceStart: snapshot.serviceStart, timezone: "", city: "", cityId: "" },
    reviews: {} } }).where(eq(s.servicePreparations.serviceId, f.service.id));
  assert.ok((await f.report()).teams.operations.blockers.includes("authoritative_schedule_and_city_timezone_required"));
  await assert.rejects(f.command("depart"), /authoritative_schedule/);
});

test("financial cancellation and completion serialize; terminal history and incomplete operations stay protected", async () => {
  const f = await fixture(); await f.evidence(); await f.approve(); await f.command("depart"); await f.command("start");
  const race = await Promise.allSettled([
    f.command("perform", { outstandingItems: [], incidents: [] }),
    financeCommand(f.q.id, { action: "cancel", reasonCode: "customer_requested", initiator: "admin", evidenceReference: "synthetic", reason: "Synthetic cancellation request" }, f.admin.id),
  ]);
  assert.equal(race[0].status, "fulfilled"); assert.equal(race[1].status, "rejected");
  const g = await fixture();
  // Cancel through the same existing policy-calculated workflow, not direct stage mutation.
  const cancellation: any = await financeCommand(g.q.id, { action: "cancel",
    reasonCode: "customer_requested", initiator: "admin", evidenceReference: "synthetic", reason: "Synthetic cancellation" }, g.admin.id);
  await financeCommand(g.q.id, { action: "approve_cancel", cancellationId: cancellation.id,
    reason: "Synthetic policy approval" }, g.admin.id);
  await assert.rejects(g.command("depart"), /Terminal/);
  const h = await fixture();
  await assert.rejects(db.update(s.operationalServices).set({ stage: "completed", finishedAt: new Date() })
    .where(eq(s.operationalServices.id, h.service.id)), /Failed query/);
  // An unverified legacy post-service label remains terminal, never new commercial evidence.
  await db.update(s.operationalServices).set({ stage: "post_service", finishedAt: new Date() }).where(eq(s.operationalServices.id, h.service.id));
  await assert.rejects(h.command("begin_preparation"), /Terminal/);
  assert.equal((await h.report()).teams.operations.approval, null);
  const [q] = await db.insert(s.quotes).values({ fromAddress: "Unpaid origin", toAddress: "Unpaid destination", homeSize: "small",
    serviceMode: "general_point_to_point", workflowMode: "dispatch" }).returning();
  const [service] = await db.insert(s.operationalServices).values({ quoteId: q.id, snapshot: {}, stage: "confirmed" }).returning();
  const entered: any = await serviceCommand(service.id, { command: "begin_preparation", expectedVersion: 0, key: "synthetic-unpaid" }, h.cx.id);
  assert.equal(entered.stage, "preparing");
  assert.deepEqual((await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, service.id) }))?.approvals, {});
  await assert.rejects(serviceCommand(service.id, { command: "depart", expectedVersion: 1, key: "synthetic-unpaid-depart",
    evidenceReference: "synthetic" }, h.ops.id), /requisitos reales de salida/);
});

test("CX enters preparation without approving readiness; duplicate entry, role denial and stale saves stay protected", async () => {
  const f = await fixture();
  const input = { command: "begin_preparation", expectedVersion: 0, key: "synthetic-cx-entry" };
  await assert.rejects(serviceCommand(f.service.id, input, f.finance.id), /does not authorize/);
  await assert.rejects(serviceCommand(f.service.id, input, f.client.id), /role|authorize/i);
  const original = await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) });
  const entered: any = await serviceCommand(f.service.id, input, f.cx.id);
  assert.equal(entered.stage, "preparing");
  assert.deepEqual(await serviceCommand(f.service.id, input, f.cx.id), entered);
  const saved = await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, f.service.id) });
  assert.deepEqual(saved?.approvals, {});
  assert.deepEqual((saved?.workingDetails as any).reviews, {});
  assert.equal((await f.report()).ready, false);
  assert.deepEqual((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))?.snapshot, original?.snapshot);
  await assert.rejects(f.command("save_details", { expectedVersion: 0, section: "delivery", details: { note: "stale" } }, f.cx), /version changed/);
});

test("the six CX subsection reviews submit to Operations without legacy approvals or duplicate history", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx);
  await assert.rejects(f.command("complete_preparation", { evidenceReference: undefined }, f.cx), /secciones/);
  await assert.rejects(f.command("approve_operations"), /subsecciones/);
  await assert.rejects(f.command("edit_cx", { items: { customer_contact: { status: "confirmed", reference: "old" } } }, f.cx), /subsecciones/);
  await f.evidence();
  const state = await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, f.service.id) });
  const input = { command: "complete_preparation", expectedVersion: state!.version, key: "synthetic-finish-preparation" };
  await assert.rejects(serviceCommand(f.service.id, input, f.finance.id), /does not authorize/);
  const result: any = await serviceCommand(f.service.id, input, f.cx.id);
  assert.equal(result.stage, "operations_preparing");
  assert.deepEqual(await serviceCommand(f.service.id, input, f.cx.id), result);
  const report = await f.report();
  assert.equal(report.sectionReview.completed, true, JSON.stringify(report.sectionReview));
  assert.equal(report.ready, false, "CX completion is not Operations approval");
  const after = await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, f.service.id) });
  assert.deepEqual(after!.approvals, {}, "completion never impersonates either team's legacy approval");
  assert.deepEqual(after!.evidence, {}, "no second preparation checklist is manufactured");
  assert.equal((await db.select().from(s.serviceTimelineEvents).where(and(eq(s.serviceTimelineEvents.serviceId, f.service.id),
    eq(s.serviceTimelineEvents.type, "service.complete_preparation")))).length, 1);
  await assert.rejects(f.command("depart"), /Finaliza/);
  await f.approveOperations();
  await f.command("depart");
  await f.command("start");
  await f.command("perform", { outstandingItems: [], incidents: [] });
  assert.equal((await db.select().from(s.servicePhysicalCompletions).where(eq(s.servicePhysicalCompletions.serviceId, f.service.id))).length, 1,
    "the actual completion guard recognizes subsection evidence without fake approvals");
});

test("unpaid unassigned preparation can finish, while actual execution still needs its factual prerequisites", async () => {
  const f = await fixture();
  const [quote] = await db.insert(s.quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
    homeSize: "small", serviceMode: "general_point_to_point", workflowMode: "dispatch" }).returning();
  const [service] = await db.insert(s.operationalServices).values({ quoteId: quote.id, snapshot: {}, stage: "confirmed" }).returning();
  const [legacyCollection] = await db.insert(s.serviceCollections).values({
    serviceId: service.id, method: "manual", status: "pending", amount: "1000.00", currency: "MXN",
    deadline: new Date(Date.now() - 86400_000),
  }).returning();
  let version = 0;
  const command = async (command: string, extra: any = {}, actor = f.cx) => {
    const result: any = await serviceCommand(service.id, { command, expectedVersion: version,
      key: crypto.randomUUID(), ...extra }, actor.id);
    version = result.version;
    return result;
  };
  await command("begin_preparation");
  for (const section of ["contact", "route", "inventory", "appointment", "allocation", "price"])
    await command("review_section", { section, reviewed: true });
  await assert.rejects(serviceCommand(service.id, { command: "complete_preparation", expectedVersion: version - 1,
    key: crypto.randomUUID() }, f.cx.id), /version changed/);
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, service.id) }))!.stage, "preparing",
    "six reviews do not automatically advance the service, and a stale completion cannot advance it");
  const completed = await command("complete_preparation");
  assert.equal(completed.stage, "operations_preparing");
  assert.equal(completed.sectionReview.completed, true, "the command returns authoritative completion and stage together");
  const detail = (await getServiceDetail(service.id))!;
  const report: any = detail.preparation;
  assert.ok(!detail.alerts.some((alert: string) => /payment pending|payment deadline/i.test(alert)));
  assert.equal(detail.collection?.status, "pending", "financial history remains factual, not silently marked paid");
  assert.equal(detail.collection?.id, legacyCollection.id);
  assert.equal(report.sectionReview.completed, true);
  assert.equal(report.ready, false);
  assert.ok(!report.teams.operations.blockers.includes("verified_paid_booking_required"));
  assert.ok(report.teams.operations.blockers.includes("missing_assignment"));
  assert.equal(detail.service.assignmentId, null, "completion never manufactures an accepted platform assignment");
  assert.equal(report.departedAt, null, "review completion is not departure");
  assert.equal((await db.select().from(s.servicePhysicalCompletions).where(eq(s.servicePhysicalCompletions.serviceId, service.id))).length, 0);
  assert.ok(!report.teams.operations.blockers.some((value: string) => value.startsWith("preparation:")));
  await assert.rejects(transitionService(service.id, "on_hold", f.ops.id, "Synthetic preparation hold"), /retired/i);
  await db.update(s.operationalServices).set({ stage: "on_hold" }).where(eq(s.operationalServices.id, service.id));
  await transitionService(service.id, "confirmed", f.ops.id, undefined, undefined, undefined, undefined, version);
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, service.id) }))!.stage, "operations_preparing",
    "resuming cannot turn a CX submission into Operations approval");
  version = (await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, service.id) }))!.version;
  await assert.rejects(command("depart", { evidenceReference: "synthetic" }, f.ops), /requisitos reales de salida/);
  assert.equal((await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, quote.id))).length, 0);
});

test("Services readiness does not recheck commercial payment and preserves cancellation and operational guards", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx);
  await f.evidence(); await f.approve();
  const service = (await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!;
  const quote = (await db.query.quotes.findFirst({ where: eq(s.quotes.id, f.q.id) }))!;
  const paidBefore = await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id));
  const collectionsBefore = await db.select().from(s.serviceCollections).where(eq(s.serviceCollections.serviceId, f.service.id));
  // Model absent historical commercial evidence without rewriting a real
  // confirmation or changing immutable payment rows.
  const legacyQuote = { ...quote, commercialStage: null, commercialConfirmedAt: null, priceProposalVersion: null };
  const report = await db.transaction(tx => readinessReport(tx, service, legacyQuote));
  assert.equal(report.ready, true, JSON.stringify(report.teams));
  assert.ok(!report.teams.operations.blockers.some((b: string) => /paid|payment/.test(b)));
  const cancelled = await db.transaction(tx => readinessReport(tx, service, { ...legacyQuote, commercialStage: "cancelled" }));
  assert.equal(cancelled.ready, false);
  assert.ok(cancelled.teams.operations.blockers.includes("quote_cancelled"));
  await f.command("depart");
  await f.command("start");
  assert.deepEqual(await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id)), paidBefore);
  assert.deepEqual(await db.select().from(s.serviceCollections).where(eq(s.serviceCollections.serviceId, f.service.id)), collectionsBefore);
});

test("a reviewed offline note submits CX but cannot replace actual assigned fleet in the new protocol", async () => {
  const f = await fixture();
  await db.update(s.operationalServices).set({ assignmentId: null }).where(eq(s.operationalServices.id, f.service.id));
  const offersBefore = await db.select().from(s.quoteOfferRevisions).where(eq(s.quoteOfferRevisions.quoteId, f.q.id));
  const paymentsBefore = await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id));
  const assignmentsBefore = await db.select().from(s.dispatchAssignments).where(eq(s.dispatchAssignments.quoteId, f.q.id));
  await f.command("begin_preparation", {}, f.cx);
  await f.command("save_details", { section: "allocation", details: { method: "manual", note: "" } }, f.cx);
  await assert.rejects(f.command("review_section", { section: "allocation", reviewed: true }, f.cx), /nota/);
  await f.command("save_details", { section: "allocation", details: {
    method: "manual", note: "Synthetic offline assignment confirmed with the local moving team.",
  } }, f.cx);
  assert.ok((await f.report()).teams.operations.blockers.includes("reviewed_manual_assignment_required"));
  await f.evidence();
  await f.command("complete_preparation", {}, f.cx);
  await assert.rejects(f.approveOperations(), /Actual assigned fleet/);
  assert.equal((await f.report()).ready, false);
  assert.ok(!(await getServiceDetail(f.service.id))!.alerts.includes("Paid booking: Operations must resolve resource assignment"));
  await assert.rejects(f.command("depart"), /Finaliza/);
  const service = await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) });
  assert.equal(service?.stage, "operations_preparing");
  assert.equal(service?.assignmentId, null, "manual review must not fabricate a platform assignment");
  assert.deepEqual(await db.select().from(s.dispatchAssignments).where(eq(s.dispatchAssignments.quoteId, f.q.id)), assignmentsBefore);
  assert.deepEqual(await db.select().from(s.quoteOfferRevisions).where(eq(s.quoteOfferRevisions.quoteId, f.q.id)), offersBefore);
  assert.deepEqual(await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id)), paymentsBefore);
});

test("service inventory conversation uses preparation authority and versions without unlocking the paid quote", async () => {
  const f = await fixture();
  await assert.rejects(serviceInventoryContext(f.service.id, 0, f.cx.id), /preparación/);
  await f.command("begin_preparation", {}, f.cx);
  const { version } = await f.report();
  const body = { expectedPreparationVersion: version, message: "Add a box", inventory: [], conversationHistory: [] };
  await assert.rejects(serviceInventoryConversation(f.service.id, body, f.finance.id), /does not authorize/);
  await assert.rejects(serviceInventoryConversation(f.service.id, body, f.client.id), /role|authorize/i);
  await assert.rejects(serviceInventoryConversation(f.service.id, { ...body, expectedPreparationVersion: 0 }, f.cx.id), /preparación cambió/);
  assert.equal((await serviceInventoryContext(f.service.id, version, f.cx.id)).service.quoteId, f.q.id);
  await db.update(s.servicePreparations).set({ departedAt: new Date() }).where(eq(s.servicePreparations.serviceId, f.service.id));
  await assert.rejects(serviceInventoryConversation(f.service.id, body, f.cx.id), /antes de iniciar/);
});

test("saved service inventory recalculates with Commercial city pricing without changing the agreement, ledger or proposed total", async () => {
  const f = await fixture();
  await seedCityTimeFixture(pool);
  await seedReviewPricingFixture(pool);
  const key = `service-inventory-${serial}`;
  await db.insert(s.inventoryCategories).values({ key, labelEs: "Categoría sintética", labelEn: "Synthetic category",
    avgWeightKg: "10", avgVolumeM3: "1" });
  await f.command("begin_preparation", {}, f.cx);
  const route = (await f.report()).workingDetails.route;
  await f.command("save_details", { section: "route", details: { ...route,
    fromAddress: "Collection, Synthetic origin", toAddress: "Delivery, Synthetic origin",
    fromBranchId: "", toBranchId: "", fromPlaceId: "synthetic-from", toPlaceId: "synthetic-to" } }, f.cx);
  await f.command("save_details", { section: "inventory", details: { items: [
    { id: "working-range-item", itemName: "Working box", category: key, room: null, quantity: 2 },
  ] } }, f.cx);
  const state = await f.report();
  const before = await db.query.quotes.findFirst({ where: eq(s.quotes.id, f.q.id) });
  const snapshot = (await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))?.snapshot;
  const payments = await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id));
  const result = await previewServiceInventoryRange(f.service.id, { expectedPreparationVersion: state.version }, f.cx.id);
  assert.equal(result.metrics.totalItemCount, 2);
  assert.equal(result.metrics.totalWeightKg, 20);
  assert.equal(result.metrics.totalVolumeM3, 2);
  assert.ok(result.estimate.low > 0);
  assert.ok(result.estimate.high > result.estimate.low);
  assert.equal(result.city, "Synthetic origin");
  assert.deepEqual(await db.query.quotes.findFirst({ where: eq(s.quotes.id, f.q.id) }), before);
  assert.deepEqual((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))?.snapshot, snapshot);
  assert.deepEqual(await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id)), payments);
  assert.equal((await f.report()).version, state.version);
  assert.deepEqual((await f.report()).workingDetails.price, state.workingDetails.price);
  const configured = await storage.getResolvedPricing("Synthetic origin");
  const fallback = mock.method(storage, "getResolvedPricing", async () => ({ ...configured, source: "default" as const }));
  try {
    await assert.rejects(previewServiceInventoryRange(f.service.id, { expectedPreparationVersion: state.version }, f.cx.id), /tarifas verificadas/);
  } finally { fallback.mock.restore(); }
  const changed = mock.method(storage, "getResolvedPricing", async () => {
    await f.command("save_details", { section: "delivery", details: { note: "Concurrent change" } }, f.cx);
    return configured;
  });
  try {
    await assert.rejects(previewServiceInventoryRange(f.service.id, { expectedPreparationVersion: state.version }, f.cx.id), /preparación cambió/);
  } finally { changed.mock.restore(); }
});

test("working edits keep the agreement and payments immutable and require a separate explicit review", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx);
  const original = await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) });
  const receipts = await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id));
  const offers = await db.select().from(s.quoteOfferRevisions).where(eq(s.quoteOfferRevisions.quoteId, f.q.id));
  const contact = { name: "Updated operational contact", email: "synthetic-prep@example.test", phone: "5512345678" };
  await f.command("save_details", { section: "contact", details: contact }, f.cx);
  let report = await f.report();
  assert.deepEqual(report.workingDetails.contact, contact);
  assert.equal(report.workingDetails.reviews.contact, undefined);
  await f.command("review_section", { section: "contact", reviewed: true }, f.cx);
  report = await f.report();
  assert.equal(report.workingDetails.reviews.contact?.actorId, f.cx.id);
  assert.equal(report.teams.cx.approval, null);
  await f.command("save_details", { section: "contact", details: { ...contact, phone: "5598765432" } }, f.cx);
  assert.equal((await f.report()).workingDetails.reviews.contact, undefined);
  await f.command("save_details", { section: "price", details: {
    serviceStart: "2026-10-01T15:00:00-06:00", timezone: "America/Mexico_City", proposedTotal: "12345.00", currency: "MXN",
  } }, f.cx);
  await f.command("save_details", { section: "inventory", details: { items: [
    { id: "synthetic-new-item", itemName: "Extra box", category: null, room: null, quantity: 2 },
  ] } }, f.cx);
  assert.equal((await f.report()).workingDetails.inventory.items[0].quantity, 2);
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))?.stage, "preparing");
  assert.deepEqual((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))?.snapshot, original?.snapshot);
  assert.deepEqual(await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id)), receipts);
  assert.deepEqual(await db.select().from(s.quoteOfferRevisions).where(eq(s.quoteOfferRevisions.quoteId, f.q.id)), offers);
  const route = (await f.report()).workingDetails.route;
  await assert.rejects(f.command("save_details", { section: "route", details: { ...route,
    fromAddress: "Changed unselected address", fromPlaceId: "", fromBranchId: "" } }, f.cx), /Google/);
});

test("legacy service branch replacements persist operationally without changing accepted evidence or sibling endpoints", async () => {
  const f = await fixture(quote => {
    // Construct legacy accepted evidence before confirmation: service snapshots
    // are immutable, even in fixtures.
    for (const key of ["fromBranchId", "toBranchId", "fromPlaceId", "toPlaceId"]) delete quote[key];
    return { ...quote, serviceMode: "branch_connected", storageMoveType: "into_storage",
      storageBranchSnapshot: { id: "legacy-branch", brand: "U-Storage", name: "Legacy official branch",
        address: quote.toAddress, googlePlaceId: "legacy-google" } };
  });
  const original = (await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!;
  const snapshot: any = structuredClone(original.snapshot);
  await f.command("begin_preparation", {}, f.cx);
  let report = await f.report();
  const initial = structuredClone(report.workingDetails);
  assert.equal(initial.route.toBranchId, "legacy-branch");
  assert.equal(initial.route.toPlaceId, "legacy-google");
  for (const section of ["route", "price", "allocation", "contact", "appointment", "inventory"])
    await f.command("review_section", { section, reviewed: true }, f.cx);
  await f.command("complete_preparation", {}, f.cx);
  assert.equal((await f.report()).sectionReview.completed, true);
  const route = { ...initial.route, toBranchId: "replacement-branch", toPlaceId: "replacement-google",
    toAddress: "Replacement official branch" };
  await assert.rejects(f.command("save_details", { section: "route", details: route }, f.client), /role|authorize/i);
  await f.command("save_details", { section: "route", details: route }, f.cx);
  report = await f.report();
  assert.deepEqual(report.workingDetails.route, route);
  for (const key of ["fromBranchId", "fromPlaceId", "fromAddress", "originAccess"])
    assert.equal(report.workingDetails.route[key], initial.route[key]);
  for (const section of ["route", "price", "allocation"])
    assert.equal(report.workingDetails.reviews[section], undefined);
  assert.ok(report.workingDetails.reviews.contact);
  assert.equal(report.sectionReview.completed, false);
  assert.ok(report.workingDetails.preparationCompletion.invalidatedAt);
  assert.deepEqual(report.workingDetails.price, initial.price);
  assert.deepEqual(report.workingDetails.appointment, initial.appointment);
  assert.deepEqual((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.snapshot, snapshot);
  await f.command("save_details", { section: "route", details: { ...route, toBranchId: "", toPlaceId: "" } }, f.cx);
  assert.equal((await f.report()).workingDetails.route.toBranchId, "", "clear survives the real read/write projection");
});

test("appointment and financial preparation save independently, retaining legacy clients and original payment evidence", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx);
  const original = await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) });
  const receipts = await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id));
  const initial = (await f.report()).workingDetails;
  await f.command("review_section", { section: "appointment", reviewed: true }, f.cx);
  await f.command("save_details", { section: "price", details: { proposedTotal: "1800.00", currency: "MXN" } }, f.cx);
  let current = (await f.report()).workingDetails;
  assert.deepEqual(current.appointment, initial.appointment, "price-only input never erases the agreed appointment");
  assert.equal(current.reviews.appointment.actorId, f.cx.id, "money does not uncheck an unchanged appointment");
  await f.command("review_section", { section: "price", reviewed: true }, f.cx);
  await f.command("review_section", { section: "allocation", reviewed: true }, f.cx);
  await f.evidence(); await f.approve();
  assert.equal((await f.report()).ready, true);
  await f.command("save_details", { section: "appointment", details: { ...current.appointment,
    serviceStart: "2020-10-01T15:00:00-06:00" } }, f.cx);
  const changed = await f.report();
  current = changed.workingDetails;
  assert.equal(current.price.proposedTotal, "1800.00", "a schedule edit never re-enters or changes money");
  assert.equal(current.price.serviceStart, current.appointment.serviceStart, "older readers retain the current schedule alias");
  assert.ok(current.reviews.appointment, "CX submission remains; Operations must reconfirm the appointment");
  assert.ok(current.reviews.price);
  assert.ok(current.reviews.allocation);
  assert.equal(changed.teams.operations.valid, false);
  assert.equal(changed.teams.cx.valid, true);
  assert.equal(changed.ready, false);
  await f.command("save_details", { section: "price", details: { ...current.price,
    serviceStart: "2020-10-02T15:00:00-06:00" } }, f.cx);
  assert.equal((await f.report()).workingDetails.appointment.serviceStart, "2020-10-02T15:00:00-06:00",
    "an older client can still deliberately adjust its combined date/price form");
  assert.deepEqual((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))?.snapshot, original?.snapshot);
  assert.deepEqual(await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id)), receipts);
});

test("current service reads and date filters use saved appointments, not frozen dates or quote edit times", async () => {
  const f = await fixture();
  const before = (await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.snapshot;
  const offers = await db.select().from(s.quoteOfferRevisions).where(eq(s.quoteOfferRevisions.quoteId, f.q.id));
  const fresh = await getServiceDetail(f.service.id);
  assert.equal(fresh!.currentAppointment.valid, true);
  const unavailable = await readinessReport(db, f.service, f.q, { workingDetails: null, workingDetailsAvailable: false });
  assert.equal(unavailable.currentAppointment.available, false, "unavailable working storage cannot be treated as an absent override");
  assert.equal(unavailable.currentAppointment.serviceStart, "");
  assert.ok(unavailable.teams.operations.blockers.includes("authoritative_schedule_and_city_timezone_required"));
  await f.command("begin_preparation", {}, f.cx);
  const working = (await f.report()).workingDetails;
  // Save an earlier service date now: "latest" refers to saved authority, not
  // chronological maximum. Force a different city-local day from UTC.
  const at = new Date(); at.setUTCHours(6, 30, 0, 0);
  const appointment = { ...working.appointment, serviceStart: at.toISOString(), timezone: "America/Tijuana", city: "Tijuana" };
  await f.command("save_details", { section: "appointment", details: appointment }, f.cx);
  await db.update(s.quotes).set({ updatedAt: new Date() }).where(eq(s.quotes.id, f.q.id));
  const detail = await getServiceDetail(f.service.id);
  assert.equal(detail!.service.currentAppointment.serviceStart, appointment.serviceStart);
  assert.equal(detail!.currentAppointment.timezone, appointment.timezone);
  assert.equal(detail!.currentAppointment.source, "working_appointment");
  assert.equal(detail!.alerts.some(a => a.includes("City-local appointment")), false);
  assert.equal(detail!.preparation.teams.operations.blockers.includes("authoritative_schedule_and_city_timezone_required"), false);
  assert.ok(detail!.preparation.teams.operations.blockers.includes("agreed_time_outside_assignment"), "real resource schedule protections remain");
  const { dayInZone } = await import("@shared/cityTime");
  const today = await listOperationalServices({ quoteId: f.q.id, view: "today" });
  assert.equal(today.length, dayInZone(at, appointment.timezone) === dayInZone(new Date(), appointment.timezone) ? 1 : 0);
  assert.deepEqual((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.snapshot, before);
  assert.deepEqual(await db.select().from(s.quoteOfferRevisions).where(eq(s.quoteOfferRevisions.quoteId, f.q.id)), offers);
});

test("incomplete historical appointment evidence is reference-only but unusable current appointments still block readiness", async () => {
  const f = await fixture();
  const [quote] = await db.insert(s.quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
    homeSize: "small", serviceMode: "general_point_to_point", workflowMode: "dispatch" }).returning();
  const [service] = await db.insert(s.operationalServices).values({ quoteId: quote.id, snapshot: {}, stage: "confirmed" }).returning();
  const command = async (command: string, extra: any = {}) => {
    const state = await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, service.id) });
    return serviceCommand(service.id, { command, key: crypto.randomUUID(), expectedVersion: state?.version || 0, ...extra }, f.cx.id);
  };
  const detail = await getServiceDetail(service.id);
  assert.equal(detail!.currentAppointment.serviceStart, "");
  assert.equal(detail!.currentAppointment.timezone, "");
  assert.equal(detail!.currentAppointment.valid, false);
  assert.equal(detail!.alerts.some(a => a.includes("City-local appointment")), false);
  assert.ok(detail!.preparation.teams.operations.blockers.includes("authoritative_schedule_and_city_timezone_required"));
  const completedRead = mock.method(db.query.servicePhysicalCompletions, "findFirst", async () => ({ id: "synthetic-retained-completion" } as any));
  try {
    assert.deepEqual((await getServiceDetail(service.id))!.alerts, [], "missing historical dates add no alert or alert-filter match");
  } finally { completedRead.mock.restore(); }
  await command("begin_preparation");
  const appointment = (await getServiceDetail(service.id))!.preparation.workingDetails.appointment;
  for (const invalid of [
    { serviceStart: "2020-01-01T10:00", timezone: "America/Mexico_City" },
    { serviceStart: "2020-01-01T10:00:00Z", timezone: "" },
    { serviceStart: "", timezone: "America/Mexico_City" },
  ]) await assert.rejects(command("save_details", { section: "appointment", details: { ...appointment, ...invalid } }));
  await assert.rejects(command("save_details", { section: "price", details: {
    proposedTotal: "1000", currency: "MXN", serviceStart: "2020-01-01T10:00:00Z" } }), /zona horaria/);
  await command("save_details", { section: "price", details: { proposedTotal: "1000", currency: "MXN" } });
  assert.equal((await getServiceDetail(service.id))!.currentAppointment.valid, false, "price-only edits never manufacture an appointment");
});

test("preparation reviews do not invalidate readiness but material working edits do", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx);
  await f.evidence(); await f.approve();
  assert.equal((await f.report()).ready, true);
  await f.command("review_section", { section: "contact", reviewed: true }, f.cx);
  assert.equal((await f.report()).ready, true);
  await f.command("save_details", { section: "delivery", details: { note: "Optional follow-up only" } }, f.cx);
  assert.equal((await f.report()).ready, true);
  const contact = (await f.report()).workingDetails.contact;
  await f.command("save_details", { section: "contact", details: { ...contact, phone: "5522223333" } }, f.cx);
  const changed = await f.report();
  assert.equal(changed.teams.operations.valid, false, "changed working data needs the single subsection completion again, not a second team approval");
  assert.equal(changed.teams.cx.valid, false);
  assert.equal(changed.ready, false);
  await assert.rejects(f.command("depart"), /Finaliza la revisión/);
});

test("preparation schema absence stays readable and returns an explicit setup reason, without failing unrelated reads", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx);
  const { readServicePreparation, serviceWorkspaceReady, saveServiceWorkingCommand } = await import("./serviceWorkingDetails");
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql`alter table service_preparations drop column working_details`);
    assert.equal(await serviceWorkspaceReady(tx), false);
    const state = await readServicePreparation(tx, f.service.id);
    assert.equal(state.workingDetails, null);
    const report = await readinessReport(tx, { ...f.service, stage: "preparing" }, f.q, state);
    assert.equal(report.workspaceAvailable, false);
    assert.ok(report.workingDetails.contact);
    await assert.rejects(saveServiceWorkingCommand(tx, { ...f.service, stage: "preparing" }, f.q, state,
      { command: "save_details", section: "delivery", details: { note: "" } }, f.cx.id, f.roles.cx, new Date()), /Falta instalar/);
    throw new Error("synthetic-rollback-column-test");
  }), /synthetic-rollback-column-test/);
  assert.equal(await serviceWorkspaceReady(db), true);
});

test("concurrent preparation edits do not lose a newer save and repeated commands do not duplicate history", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx);
  const version = (await f.report()).version;
  const first = { command: "save_details", section: "delivery", details: { note: "First writer" }, expectedVersion: version, key: "synthetic-prep-race-one" };
  const second = { ...first, details: { note: "Second writer" }, key: "synthetic-prep-race-two" };
  const race = await Promise.allSettled([serviceCommand(f.service.id, first, f.cx.id), serviceCommand(f.service.id, second, f.cx.id)]);
  assert.equal(race.filter(result => result.status === "fulfilled").length, 1);
  const winner = race[0].status === "fulfilled" ? first : second;
  const result = race.find(result => result.status === "fulfilled") as PromiseFulfilledResult<any>;
  assert.deepEqual(await serviceCommand(f.service.id, winner, f.cx.id), result.value);
  assert.equal((await f.report()).workingDetails.delivery.note, winner.details.note);
  const history = await db.select().from(s.serviceTimelineEvents).where(and(eq(s.serviceTimelineEvents.serviceId, f.service.id), eq(s.serviceTimelineEvents.type, "service.save_details")));
  assert.equal(history.length, 1);
});

test("service, quote, payment ledger and communications resolve the same customer without duplicating or crossing records", async () => {
  const f = await fixture(), other = await fixture();
  const { getQuoteFinance } = await import("./quoteFinance");
  const { resolveInboxScope, ticketInInboxScope } = await import("./supportInboxScope");
  const { inboxEnvironment } = await import("./supportInboxRepository");
  const detail = (await getServiceDetail(f.service.id))!;
  assert.equal(detail.service.quoteId, f.q.id);
  assert.equal(detail.customer?.id, f.client.id);
  assert.equal(detail.service.customerId, f.client.id);
  const fromService = await getQuoteFinance(detail.service.quoteId, f.admin.id);
  const fromQuote = await getQuoteFinance(f.q.id, f.admin.id);
  assert.deepEqual(fromService.receipts.map((receipt: any) => receipt.id), fromQuote.receipts.map((receipt: any) => receipt.id));
  const ownReceiptIds = new Set((await db.select().from(s.quotePaymentReceipts).where(eq(s.quotePaymentReceipts.quoteId, f.q.id))).map(row => row.id));
  assert.ok(fromService.receipts.length > 0);
  assert.ok(fromService.receipts.every((receipt: any) => ownReceiptIds.has(receipt.id)));
  const serviceScope = await resolveInboxScope({ serviceId: f.service.id }, ["*"]);
  const quoteScope = await resolveInboxScope({ quoteId: f.q.id }, ["*"]);
  assert.deepEqual(serviceScope.quoteIds, quoteScope.quoteIds);
  const customerScope = await resolveInboxScope({ customerContextQuoteId: f.q.id }, ["*"]);
  assert.equal(customerScope.customerId, f.client.id);
  assert.equal(customerScope.customerQuoteIds.includes(other.q.id), false);
  assert.equal(ticketInInboxScope({ channel: "email", link_environment: inboxEnvironment(), quote_id: f.q.id }, serviceScope), true);
  assert.equal(ticketInInboxScope({ channel: "email", link_environment: inboxEnvironment(), quote_id: other.q.id }, serviceScope), false);
  await assert.rejects(resolveInboxScope({ serviceId: f.service.id, customerId: other.client.id }, ["*"]), /not available/);
  await f.command("begin_preparation", {}, f.cx);
  await f.command("save_details", { section: "contact", details: {
    name: "Operational contact only", email: other.client.email!, phone: "5512345678",
  } }, f.cx);
  assert.equal((await resolveInboxScope({ customerContextQuoteId: f.q.id }, ["*"])).customerId, f.client.id,
    "editing an operational contact must not transfer financial ownership or conversation authority");
  assert.equal((await getServiceDetail(f.service.id))?.customer?.id, f.client.id);
});

test("edited inventory uses its current estimated load for actual vehicle capacity instead of retaining the original small load", async () => {
  const f = await fixture();
  const key = `synthetic-preparation-heavy-${serial}`;
  await db.insert(s.inventoryCategories).values({ key, labelEs: "Carga sintética", labelEn: "Synthetic load", avgWeightKg: "999999", avgVolumeM3: "99999" });
  await f.command("begin_preparation", {}, f.cx);
  await f.command("save_details", { section: "inventory", details: { items: [
    { id: "synthetic-heavy", itemName: "Synthetic large load", category: key, quantity: 2, room: null },
  ] } }, f.cx);
  const report = await f.report();
  assert.equal(report.workingInventoryLoad?.weightKg, 1999998);
  assert.ok(report.teams.operations.blockers.includes("insufficient_vehicle_capacity"));
  assert.equal(report.ready, false);
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))?.stage, "preparing",
    "capacity issues are not a blocker for preparation entry or saving");
});

test("Operations returns retain multiple cycles, require CX responses and re-review, and exact retries do not duplicate notes or returns", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx);
  await f.evidence();
  await f.command("complete_preparation", {}, f.cx);
  for (const actor of [f.cx, f.finance, f.client]) {
    await assert.rejects(f.command("return_to_cx", { unresolvedSections: ["route"], note: "Confirm access" }, actor), /role|authorize/i);
    await assert.rejects(f.command("complete_operations", {}, actor), /role|authorize/i);
  }
  await assert.rejects(f.command("return_to_cx", { unresolvedSections: ["route"], note: " " }), /nonblank/);
  await assert.rejects(f.command("return_to_cx", { unresolvedSections: [], note: "Access" }));
  const routeReview = (await f.report()).workingDetails.reviews.route;
  for (let cycle = 1; cycle <= 2; cycle++) {
    const current = await f.report();
    const body = { command: "return_to_cx", expectedVersion: current.version, key: crypto.randomUUID(),
      unresolvedSections: ["route"], note: `Confirm access ${cycle}` };
    const returned: any = await serviceCommand(f.service.id, body, f.ops.id);
    assert.deepEqual(await serviceCommand(f.service.id, body, f.ops.id), returned);
    assert.equal(returned.stage, "preparing");
    const after = await f.report();
    assert.ok(after.workingDetails.reviews.contact, "unaffected reviews retained");
    assert.equal(after.workingDetails.reviews.route, undefined);
    await assert.rejects(f.command("complete_preparation", {}, f.cx), /respuesta/);
    await assert.rejects(f.command("complete_preparation", { response: "Resolved" }, f.cx), /secciones/);
    await f.command("review_section", { section: "route", reviewed: true }, f.cx);
    await f.command("complete_preparation", { response: `Resolved ${cycle}` }, f.cx);
  }
  let current = await f.report();
  const body = { command: "note_operations", expectedVersion: current.version, key: crypto.randomUUID(), note: "General handoff note" };
  const results = await Promise.all([0, 1].map(() => serviceCommand(f.service.id, body, f.ops.id)));
  assert.deepEqual(results[0], results[1]);
  await assert.rejects(serviceCommand(f.service.id, { ...body, note: "Other" }, f.ops.id), /different command/);
  await assert.rejects(f.command("note_operations", { expectedVersion: current.version, note: "Stale" }), /version changed/);
  current = await f.report();
  const history = current.preparationWorkflow!.history;
  assert.equal(history.filter(h => h.action === "return_to_cx").length, 2);
  assert.equal(history.filter(h => h.action === "cx_submitted").length, 3);
  assert.equal(history.filter(h => h.action === "note_operations").length, 1);
  assert.deepEqual((history.find(h => h.action === "cx_submitted")!.data as any).reviews.route, routeReview);
  await assert.rejects(f.command("review_operations", { operationsReview: { section: "appointment", status: "confirmed" } }), /authoritative/);
  await assert.rejects(f.command("review_operations", { operationsReview: { section: "allocation", status: "confirmed",
    evidenceFingerprint: "0".repeat(64) } }), /authoritative/);
  await assert.rejects(f.command("complete_operations"), /checklist incomplete/);
  await assert.rejects(transitionService(f.service.id, "ready_for_service", f.ops.id), /guarded/);
  await f.approveOperations();
  assert.equal((await f.report()).ready, true);
});

test("operational-only edits and source changes target Operations; CX scope edits retain untouched review evidence", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx); await f.evidence(); await f.approve();
  const before = await f.report();
  await f.command("save_details", { section: "appointment", details: { ...before.workingDetails.appointment,
    city: "Current service city" } }, f.cx);
  let current = await f.report();
  assert.equal(current.operationsReview!.submitted, true, "current CX submission remains valid");
  assert.equal(current.workingDetails.reviews.contact!.at, before.workingDetails.reviews.contact!.at);
  assert.equal(current.preparationWorkflow!.reviews.appointment, undefined);
  await f.approveOperations();
  await f.command("save_details", { section: "allocation", details: {
    ...current.workingDetails.allocation, note: "Optional context only" } }, f.cx);
  assert.equal((await f.report()).ready, true);
  await db.update(s.partnerVehicles).set({ isActive: false }).where(eq(s.partnerVehicles.id, f.vehicle.id));
  await db.update(s.partnerVehicles).set({ isActive: true }).where(eq(s.partnerVehicles.id, f.vehicle.id));
  current = await f.report();
  assert.equal(current.operationsReview!.submitted, true);
  assert.equal(current.preparationWorkflow!.reviews.allocation, undefined);
  await assert.rejects(f.command("depart"), /Finaliza/);
  await f.approveOperations();
  await f.command("save_details", { section: "contact", details: { ...current.workingDetails.contact, phone: "5511112222" } }, f.cx);
  current = await f.report();
  assert.equal(current.operationsReview!.submitted, false);
  assert.equal(current.workingDetails.reviews.contact, undefined);
  assert.ok(current.workingDetails.reviews.inventory);
  assert.equal(current.preparationWorkflow!.reviews.contact, undefined);
});

test("new-flow hold/resume and physical completion cannot skip Operations; valid personnel swaps retain the original approval", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx); await f.evidence();
  await f.command("complete_preparation", {}, f.cx);
  await assert.rejects(transitionService(f.service.id, "on_hold", f.ops.id, "Wait for Operations"), /retired/i);
  await db.update(s.operationalServices).set({ stage: "exception" }).where(eq(s.operationalServices.id, f.service.id));
  const version = (await f.report()).version;
  const resumed = await transitionService(f.service.id, "confirmed", f.ops.id, undefined, undefined, undefined, undefined, version);
  assert.equal(resumed.stage, "operations_preparing");
  await assert.rejects(f.command("approve_operations"), /subsecciones/);
  await f.approveOperations();
  const before = await f.report(), next = await newPerson(f);
  await f.allocate("confirm", { roster: [{ crewId: next.id, vehicleId: f.vehicle.id, function: "driver" }] });
  const after = await f.report();
  assert.equal(after.ready, true);
  assert.equal(after.preparationWorkflow!.approval!.actorId, before.preparationWorkflow!.approval!.actorId);
  assert.equal(after.preparationWorkflow!.approval!.at, before.preparationWorkflow!.approval!.at);
  await f.command("depart"); await f.command("start");
  await f.command("perform", { outstandingItems: [], incidents: [] });
  await assert.rejects(f.command("complete_preparation", {}, f.cx), /Terminal/);
});

test("mutable source contacts and routes invalidate only affected reviews; requested dates cannot replace the working appointment", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx); await f.evidence(); await f.approve();
  const before = await f.report();
  // Exercise the source trigger on an editable synthetic quote. A real paid
  // quote's commercial-term guard must NOT be disabled to mutate its date/route.
  const [q] = await db.insert(s.quotes).values({ homeSize: "studio", fromAddress: "Source origin",
    toAddress: "Source destination", contactName: "Source contact", serviceMode: "general_point_to_point" }).returning();
  const [service] = await db.insert(s.operationalServices).values({ quoteId: q.id, stage: "operations_preparing",
    snapshot: f.service.snapshot }).returning();
  const working = structuredClone(before.workingDetails);
  delete working.preparationWorkflow!.approval;
  await db.insert(s.servicePreparations).values({ serviceId: service.id, workingDetails: working });
  const report = async () => (await getServiceDetail(service.id))!.preparation;
  await db.update(s.quotes).set({ moveDate: new Date("2020-01-01T00:00:00Z") }).where(eq(s.quotes.id, q.id));
  assert.equal((await report()).operationsReview!.submitted, true);
  await db.update(s.quotes).set({ contactPhone: "5599998888" }).where(eq(s.quotes.id, q.id));
  let current = await report();
  assert.equal(current.workingDetails.reviews.contact, undefined);
  assert.deepEqual(current.workingDetails.reviews.inventory, before.workingDetails.reviews.inventory);
  assert.deepEqual(current.preparationWorkflow!.reviews.appointment, before.preparationWorkflow!.reviews.appointment);
  await db.update(s.quotes).set({ fromAddress: "Updated source route" }).where(eq(s.quotes.id, q.id));
  current = await report();
  assert.equal(current.workingDetails.reviews.route, undefined);
  assert.deepEqual(current.workingDetails.reviews.inventory, before.workingDetails.reviews.inventory);
  assert.ok(current.workingDetails.reviews.appointment);
});

test("missing handoff guards and unsupported protocol states fail closed without disabling ordinary detail reads", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx); await f.evidence();
  const { saveServiceWorkingCommand, readServicePreparation } = await import("./serviceWorkingDetails");
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql`alter table service_physical_completions disable trigger commercial_physical_completion_guard`);
    const state = await readServicePreparation(tx, f.service.id);
    await assert.rejects(saveServiceWorkingCommand(tx, { ...f.service, stage: "preparing" }, f.q, state,
      { command: "complete_preparation" }, f.cx.id, f.roles.cx, new Date()), (e: any) => e.status === 503);
    assert.ok((await readinessReport(tx, f.service, f.q, state)).workingDetails.contact);
    throw new Error("synthetic-rollback");
  }), /synthetic-rollback/);
  await db.execute(sql`update service_preparations set working_details=jsonb_set(working_details,'{preparationWorkflow,protocol}','999')
    where service_id=${f.service.id}`);
  assert.ok(await getServiceDetail(f.service.id));
  await assert.rejects(f.command("complete_preparation", {}, f.cx), /Unsupported/);
  await assert.rejects(f.command("approve_operations"), /Unsupported/);
});

test("the database refuses physical completion without an authorized execution role even with legacy approval objects", async () => {
  const f = await fixture();
  await f.command("begin_preparation", {}, f.cx); await f.evidence();
  await f.command("complete_preparation", {}, f.cx);
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql`update operational_services set stage='in_progress',started_at=now() where id=${f.service.id}`);
    await tx.execute(sql`update service_preparations set departed_at=now(),
      approvals='{"operations":{},"cx":{}}'::jsonb where service_id=${f.service.id}`);
    await tx.execute(sql`select set_config('app.service_completion_id',${f.service.id},true),
      set_config('app.quote_actor',${f.ops.id},true)`);
    await tx.insert(s.servicePhysicalCompletions).values({ serviceId: f.service.id, quoteId: f.q.id,
      actorId: f.ops.id, completedAt: new Date(), evidenceReference: "Forged sequence",
      outstandingItems: [], incidents: [] });
  }), (e: any) => /authorized physical completion/.test(e.cause?.message || e.message));
});
