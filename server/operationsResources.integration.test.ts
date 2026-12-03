import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, userRoles, adminPermissions, moverProfiles, companies, partnerCompanyMemberships,
  partnerCrews, partnerVehicles, truckTypes, assignmentCrews, assignmentVehicles, dispatchAssignments,
  quotes, personnelAllocations, personnelEvents, documentTypes, partnerDocuments, authIdentities, platformRoleModules } from "@shared/schema";
import { registerOperationsPartnersRouter } from "./operationsPartnersRouter";
import { registerDispatchRouter } from "./dispatchRouter";
import { grantFixtureRolePermissions } from "./testSupport/currentRoleFixtures";

test("Operations manages shared Mover resources without identity, approval or access grants", { timeout: 120000 }, async () => {
  for (const path of ["migrations/0058_vehicle_availability.sql", "migrations/0060_operational_personnel.sql", "migrations/0061_partner_team_access.sql"])
    await pool.query(await readFile(path, "utf8"));
  const actors: Record<string, string> = {};
  const manager = await grantFixtureRolePermissions("resource_manager", ["module:companies", "action:companies:manage"]);
  for (const [name, role] of Object.entries({ operator: manager.slug, reader: "operations", root: "super_admin", owner: "mover", foreign: "mover", sales: "commercial" })) {
    const [user] = await db.insert(users).values({ email: `${name}@resources.test`, fullName: `${name} account`, isActive: true }).returning();
    actors[name] = user.id;
    await db.insert(userRoles).values({ userId: user.id, role, isActive: true });
  }
  await db.insert(adminPermissions).values([
    { userId: actors.operator, canManageMovers: true }, { userId: actors.reader, canManageMovers: false },
  ]);
  const [company, foreign] = await db.insert(moverProfiles).values([
    { userId: actors.owner, companyName: "Shared resources", partnerStatus: "pending" },
    { userId: actors.foreign, companyName: "Foreign resources" },
  ]).returning();
  for (const profile of [company, foreign]) {
    await db.insert(companies).values({ id: profile.id, name: profile.companyName, ownerUserId: profile.userId, moverProfileId: profile.id, classification: "partner" });
    await db.insert(partnerCompanyMemberships).values({ companyId: profile.id, userId: profile.userId, role: "owner", status: "active" });
  }
  const [type] = await db.insert(truckTypes).values({ name: "Truck", nameEs: "Camión", capacityTons: "1.5", capacityKg: 1500, capacityM3: "15", baseRate: "100", hourlyRate: "10", perKmRate: "5", isActive: true }).returning();
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = actors[req.header("x-actor") || "operator"];
    req.session = { activePartnerCompanyId: company.id, ...(req.header("x-impersonate") ? { originalAdminUser: actors.operator } : {}) };
    next();
  });
  app.use("/api", registerOperationsPartnersRouter());
  app.use("/api", registerDispatchRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const addr = server.address(); assert.ok(addr && typeof addr !== "string");
  const base = `/admin/operations/partners/${company.id}/resources`;
  const request = (path: string, method = "GET", body?: unknown, actor = "operator", impersonate = false) => fetch(`http://127.0.0.1:${addr.port}/api${path}`, {
    method, headers: { "content-type": "application/json", "x-actor": actor, ...(impersonate ? { "x-impersonate": "yes" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = async (response: Response, status = 200) => { assert.equal(response.status, status, await response.clone().text()); return response.json(); };
  try {
    assert.equal((await json(await request(`${base}/capabilities`))).canManage, true);
    assert.equal((await json(await request(`${base}/capabilities`, "GET", undefined, "reader"))).canManage, false);
    const vehicleBody = { expectedCompanyId: company.id, name: "Unit one", make: "Maker", model: "Box", registration: "SYNTHETIC", truckTypeId: type.id };
    const personBody = { expectedCompanyId: company.id, name: "Driver one", role: "driver", email: "driver@resources.test", licenseClass: "B", licenseExpiresOn: "2040-06-04" };
    for (const actor of ["reader", "owner", "foreign", "sales"]) {
      assert.equal((await request(`${base}/fleet`, "POST", vehicleBody, actor)).status, 403);
      assert.equal((await request(`${base}/personnel`, "POST", personBody, actor)).status, 403);
    }
    assert.equal((await request(`${base}/fleet`, "POST", vehicleBody, "operator", true)).status, 403);
    assert.equal((await request(`${base}/fleet`, "POST", { ...vehicleBody, expectedCompanyId: foreign.id })).status, 409);
    const vehicle = await json(await request(`${base}/fleet`, "POST", vehicleBody), 201);
    const person = await json(await request(`${base}/personnel`, "POST", personBody), 201);
    assert.equal(person.identityKind, "individual");
    assert.equal(person.memberUserId, null);
    assert.equal((await db.select().from(partnerCompanyMemberships)).length, 2, "resource creation never grants access");
    assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.id, company.id)))[0].partnerStatus, "pending", "resource setup never approves a company");
    await db.update(moverProfiles).set({ partnerStatus: "active", onboardingComplete: true }).where(eq(moverProfiles.id, company.id));
    const partnerFleet = await json(await request("/partner/dispatch/fleet", "GET", undefined, "owner"));
    assert.equal(partnerFleet[0].id, vehicle.id, "self-service reads the exact same vehicle");
    const partnerPersonnel = await json(await request("/partner/dispatch/personnel", "GET", undefined, "owner"));
    assert.equal(partnerPersonnel[0].id, person.id);
    const edited = await json(await request(`${base}/personnel/${person.id}`, "PATCH", { expectedCompanyId: company.id, expectedUpdatedAt: person.updatedAt, licenseClass: "C" }));
    assert.equal(edited.licenseClass, "C");
    assert.equal((await request(`${base}/personnel/${person.id}`, "PATCH", { expectedCompanyId: company.id, expectedUpdatedAt: person.updatedAt, name: "Stale edit" })).status, 409);
    const concurrent = await Promise.all(["One", "Two"].map(name => request(`${base}/fleet/${vehicle.id}`, "PATCH", { expectedCompanyId: company.id, expectedUpdatedAt: vehicle.updatedAt, name })));
    assert.deepEqual(concurrent.map(res => res.status).sort(), [200, 409]);
    const pattern = { baseline: "available", weekdays: [0, 1, 2, 3, 4, 5, 6], blockCount: 1,
      closingTime: "18:00", effectiveFrom: "2040-06-04" };
    const previewBody = { expectedCompanyId: company.id, pattern, from: "2040-06-04T06:00:00Z", to: "2040-06-05T06:00:00Z" };
    for (const actor of ["reader", "owner", "foreign", "sales"])
      assert.equal((await request(`${base}/fleet/${vehicle.id}/schedule/preview`, "POST", previewBody, actor)).status, 403);
    assert.equal((await request(`${base}/fleet/${vehicle.id}/schedule/preview`, "POST",
      { ...previewBody, expectedCompanyId: foreign.id })).status, 409);
    const schedule = await json(await request(`${base}/fleet/${vehicle.id}/schedule/preview`, "POST", previewBody));
    const scheduleBody = { expectedCompanyId: company.id, pattern, expectedRevision: schedule.revision, confirmed: true };
    await json(await request(`${base}/fleet/${vehicle.id}/schedule`, "PUT", scheduleBody));
    assert.equal((await request(`${base}/fleet/${vehicle.id}/schedule`, "PUT", scheduleBody)).status, 409,
      "uncertain schedule retries cannot create another revision");
    const savedFleet = await json(await request(`${base}/fleet`));
    assert.deepEqual(savedFleet.find((v: any) => v.id === vehicle.id).availabilityPattern, pattern);
    const dispatchFleet = await json(await request("/admin/dispatch/fleet", "GET", undefined, "root"));
    const sharedVan = dispatchFleet.find((row: any) => row.vehicle.id === vehicle.id);
    assert.equal(sharedVan.vehicle.moverProfileId, company.id);
    assert.deepEqual(sharedVan.vehicle.availabilityPattern, pattern, "Services reads the same Socios fleet, not a copied catalog");
    const availability = await json(await request(`${base}/effective-availability?from=2040-06-04T06:00:00Z&to=2040-06-05T06:00:00Z`));
    assert.ok(availability.vehicles.find((v: any) => v.vehicle.id === vehicle.id).intervals.length);
    assert.equal((await request(`${base}/personnel/${person.id}`, "PATCH", { expectedCompanyId: company.id, expectedUpdatedAt: edited.updatedAt, memberUserId: actors.foreign })).status, 400);
    assert.equal((await request(`${base}/personnel`, "POST", { ...personBody, licenseExpiresOn: "2040-02-30" })).status, 400);
    const [foreignPerson] = await db.insert(partnerCrews).values({ moverProfileId: foreign.id, name: "Foreign", identityKind: "individual" }).returning();
    const [foreignVehicle] = await db.insert(partnerVehicles).values({ moverProfileId: foreign.id, name: "Foreign vehicle" }).returning();
    for (const [kind, row] of [["personnel", foreignPerson], ["fleet", foreignVehicle]] as const) {
      assert.equal((await request(`${base}/${kind}/${row.id}/context`)).status, 404);
      assert.equal((await request(`${base}/${kind}/${row.id}`, "PATCH", { expectedCompanyId: company.id, expectedUpdatedAt: row.updatedAt.toISOString(), name: "Foreign attack" })).status, 404);
    }
    const [legacy] = await db.insert(partnerCrews).values({ moverProfileId: company.id, name: "Historical crew" }).returning();
    assert.equal((await request(`${base}/personnel/${legacy.id}`, "PATCH", { expectedCompanyId: company.id, expectedUpdatedAt: legacy.updatedAt.toISOString(), name: "Recycled" })).status, 409);
    const [retired] = await db.insert(partnerCrews).values({ moverProfileId: company.id, name: "Retired identity",
      identityKind: "individual", accountBindingId: "deleted-resource-account", isActive: false }).returning();
    assert.equal((await request(`${base}/personnel/${retired.id}`, "PATCH", { expectedCompanyId: company.id,
      expectedUpdatedAt: retired.updatedAt.toISOString(), name: "Another person" })).status, 409);
    const inactive = await json(await request(`${base}/personnel/${person.id}`, "PATCH", { expectedCompanyId: company.id,
      expectedUpdatedAt: edited.updatedAt, isActive: false }));
    assert.equal(inactive.isActive, false);
    // Explicit pre-existing account evidence, not automatic matching by email.
    await db.insert(authIdentities).values({ userId: actors.owner, initialVerifiedEmail: "owner@resources.test", subject: "synthetic-resource-owner" });
    await db.update(partnerCrews).set({ memberUserId: actors.owner, accountBindingId: actors.owner }).where(eq(partnerCrews.id, person.id));
    const people = await json(await request(`${base}/personnel`));
    assert.equal(people.find((p: any) => p.id === person.id).linkedAccount.email, "owner@resources.test");
    const [quote] = await db.insert(quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "small", serviceMode: "general_point_to_point" }).returning();
    const [job] = await db.insert(dispatchAssignments).values({ quoteId: quote.id, moverProfileId: company.id, proposedBy: actors.operator,
      status: "accepted", startsAt: new Date("2040-06-04T14:00Z"), endsAt: new Date("2040-06-04T18:00Z") }).returning();
    await db.insert(assignmentCrews).values({ assignmentId: job.id, crewId: person.id, vehicleId: vehicle.id, source: "manual" });
    await db.insert(assignmentVehicles).values({ assignmentId: job.id, vehicleId: vehicle.id });
    await db.insert(personnelAllocations).values({ companyId: company.id, crewId: person.id, vehicleId: vehicle.id, kind: "regular",
      startsAt: new Date("2040-01-01"), reason: "Synthetic allocation", actorId: actors.operator });
    const [docType] = await db.insert(documentTypes).values({ key: "resource-fixture-license", nameEs: "Licencia", nameEn: "License", scope: "personnel", isRequired: true }).returning();
    const missing = await json(await request(`${base}/personnel/${person.id}/context`));
    assert.equal(missing.documents.requirements.find((d: any) => d.id === docType.id).status, "missing");
    await db.insert(partnerDocuments).values({ moverProfileId: company.id, crewId: person.id, documentTypeId: docType.id,
      fileName: "synthetic.pdf", scope: "personnel", status: "approved", expiresOn: "2020-01-01" });
    const context = await json(await request(`${base}/personnel/${person.id}/context`));
    assert.equal(context.documents.requirements.find((d: any) => d.id === docType.id).status, "expired");
    assert.equal(context.history.jobs[0].id, job.id);
    assert.equal(context.history.allocations[0].vehicleId, vehicle.id);
    assert.ok(!JSON.stringify(context).includes("Synthetic origin"), "history does not expose quote payload");
    await db.update(adminPermissions).set({ canManageMovers: false }).where(eq(adminPermissions.userId, actors.operator));
    assert.equal((await json(await request(`${base}/capabilities`))).canManage, true, "historical false cannot veto current management");
    await db.delete(platformRoleModules).where(and(eq(platformRoleModules.roleId, manager.id), eq(platformRoleModules.moduleKey, "action:companies:manage")));
    assert.equal((await request(`${base}/personnel`, "POST", personBody)).status, 403, "permission loss takes effect on the next command");
    await grantFixtureRolePermissions(manager.slug, ["action:companies:manage"]);
    await pool.query("ALTER TABLE personnel_allocations RENAME TO unavailable_allocations");
    assert.equal((await json(await request(`${base}/fleet/${vehicle.id}/context`))).history.available, false);
    await pool.query("ALTER TABLE unavailable_allocations RENAME TO personnel_allocations");
    await pool.query("ALTER TABLE partner_documents RENAME TO unavailable_documents");
    assert.equal((await json(await request(`${base}/personnel/${person.id}/context`))).documents.available, false);
    await pool.query("ALTER TABLE unavailable_documents RENAME TO partner_documents");
    await pool.query("ALTER TABLE partner_crews DISABLE TRIGGER trg_partner_personnel_identity");
    assert.equal((await request(`${base}/personnel`, "POST", personBody)).status, 503, "columns alone are not protected write readiness");
    await pool.query("ALTER TABLE partner_crews ENABLE TRIGGER trg_partner_personnel_identity");
    await pool.query("ALTER TABLE partner_crews RENAME COLUMN license_class TO unavailable_license_class");
    assert.equal((await request(`${base}/personnel`)).status, 503, "unprepared personnel is not an empty directory");
    await pool.query("ALTER TABLE partner_crews RENAME COLUMN unavailable_license_class TO license_class");
    assert.ok((await db.select().from(personnelEvents)).length >= 2);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
