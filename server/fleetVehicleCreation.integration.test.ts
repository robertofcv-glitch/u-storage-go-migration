import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { db, pool } from "./db";
import { registerDispatchRouter } from "./dispatchRouter";
import { partnerDocumentRouter } from "./partnerDocumentRouter";
import { companies, companyMemberships, documentTypes, moverProfiles, partnerCompanyMemberships, truckTypes, users } from "@shared/schema";

test("vehicle create/edit/reload and linked file recovery preserve authorization and read-only protection", { timeout: 120000 }, async () => {
  // One physical fixture connection makes the later read-only check deterministic.
  // No real database or connection configuration is changed.
  pool.options.max = 1;
  const [owner, foreign, viewer] = await db.insert(users).values([
    { email: "vehicle-owner@example.test" }, { email: "vehicle-foreign@example.test" }, { email: "vehicle-viewer@example.test" },
  ]).returning();
  const [company, elsewhere] = await db.insert(moverProfiles).values([
    { userId: owner.id, companyName: "Synthetic Mover", partnerStatus: "active", onboardingComplete: true },
    { userId: foreign.id, companyName: "Other Mover", partnerStatus: "active", onboardingComplete: true },
  ]).returning();
  for (const [p, u] of [[company, owner], [elsewhere, foreign]]) {
    await db.insert(companies).values({ id: p.id, name: p.companyName, classification: "partner", moverProfileId: p.id, ownerUserId: u.id });
    const [member] = await db.insert(partnerCompanyMemberships).values({ companyId: p.id, userId: u.id, role: "owner", status: "active" }).returning();
    await db.insert(companyMemberships).values({ id: member.id, companyId: p.id, userId: u.id, role: "owner", status: "active" });
  }
  const [member] = await db.insert(partnerCompanyMemberships).values({ companyId: company.id, userId: viewer.id, role: "viewer", status: "active" }).returning();
  await db.insert(companyMemberships).values({ id: member.id, companyId: company.id, userId: viewer.id, role: "viewer", status: "active" });
  const [type, inactive] = await db.insert(truckTypes).values([true, false].map(isActive => ({
    name: `Synthetic ${isActive}`, nameEs: `Sintético ${isActive}`, capacityTons: "1.00", capacityKg: 1000,
    baseRate: "1", hourlyRate: "1", perKmRate: "1", isActive,
  }))).returning();
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-fixture-user") || owner.id;
    req.session = { activePartnerCompanyId: company.id };
    next();
  });
  app.use("/api", registerDispatchRouter());
  app.use(partnerDocumentRouter);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const request = async (path: string, method = "GET", body?: object, userId = owner.id, companyId = company.id) => {
    const response = await fetch(base + path, {
      method, headers: { "Content-Type": "application/json", "x-fixture-user": userId, "X-Partner-Company": companyId },
      body: body ? JSON.stringify({ expectedCompanyId: companyId, ...body }) : undefined,
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, bytes,
      body: response.headers.get("content-type")?.includes("json") ? JSON.parse(bytes.toString()) : undefined };
  };
  const fleet = "/api/partner/dispatch/fleet";
  try {
    // Reuse the reviewed vehicle migration, not the broader personnel preparation.
    await pool.query(`DROP TABLE vehicle_schedule_events;
      ALTER TABLE partner_vehicles DROP COLUMN make, DROP COLUMN model,
      DROP COLUMN availability_pattern, DROP COLUMN availability_revision`);
    assert.equal((await request(fleet)).status, 503);
    assert.equal((await request(fleet, "GET", undefined, foreign.id)).status, 403, "authorization before schema diagnostics");
    assert.equal((await request("/api/partner/dispatch/truck-types")).status, 200);
    await pool.query(await readFile("migrations/0058_vehicle_availability.sql", "utf8"));
    assert.deepEqual((await request(fleet)).body, [], "real empty state after preparation, no inferred resources");
    const body = { name: "Synthetic truck", make: "Synthetic make", model: "Synthetic model", registration: "TEST-ONLY", truckTypeId: type.id };
    assert.equal((await request(fleet, "POST", { ...body, truckTypeId: inactive.id })).status, 400);
    assert.equal((await request(fleet, "POST", body, viewer.id)).status, 403);
    const created = await request(fleet, "POST", body);
    assert.equal(created.status, 201);
    const vehicle = created.body;
    assert.equal(vehicle.moverProfileId, company.id);
    assert.equal(vehicle.availabilityPattern, null);
    assert.equal(vehicle.availabilityRevision, 0);
    assert.equal((await request(fleet)).body[0].model, body.model);
    assert.equal((await request(`${fleet}/${vehicle.id}`, "PATCH", { name: "Edited truck" }, foreign.id, elsewhere.id)).status, 404);
    assert.equal((await request(`${fleet}/${vehicle.id}`, "PATCH", { name: "Wrong company", expectedCompanyId: elsewhere.id })).status, 409);
    assert.equal((await request(`${fleet}/${vehicle.id}`, "PATCH", { name: "Edited truck", model: "Edited model" })).status, 200);
    const reloaded = (await request(fleet)).body[0];
    assert.equal(reloaded.name, "Edited truck");
    assert.equal(reloaded.model, "Edited model");
    assert.equal(reloaded.availabilityRevision, 1);
    assert.deepEqual((await request(fleet, "GET", undefined, foreign.id, elsewhere.id)).body, []);

    // Document preparation is separate and explicit, ONLY in this disposable DB.
    await pool.query(await readFile("migrations/0027_partner_document_library.sql", "utf8"));
    await pool.query(await readFile("migrations/0060_operational_personnel.sql", "utf8"));
    const [docType] = await db.insert(documentTypes).values({
      key: "synthetic-vehicle-file", nameEs: "Archivo sintético", nameEn: "Synthetic file",
      scope: "vehicle", handlingMode: "private", isRequired: false,
    }).returning();
    const fileBytes = Buffer.from("%PDF-1.4\nSynthetic vehicle test only\n%%EOF");
    const upload = { documentTypeId: docType.id, vehicleId: vehicle.id, fileName: "synthetic.pdf",
      fileType: "application/pdf", fileData: fileBytes.toString("base64") };
    const docs = "/api/mover/documents";
    assert.equal((await request(docs, "POST", { ...upload, fileType: "text/html" })).status, 400);
    assert.equal((await request(docs, "POST", upload, viewer.id)).status, 403);
    await pool.query("ALTER TABLE partner_documents RENAME COLUMN crew_id TO fixture_crew_id");
    const failed = await request(docs, "POST", upload);
    assert.equal(failed.status, 503);
    assert.equal(failed.body.code, "DOCUMENT_SCHEMA_UNAVAILABLE");
    assert.match(failed.body.supportReference, /^[0-9a-f-]{36}$/);
    assert.equal(JSON.stringify(failed.body).includes("crew_id"), false);
    await pool.query("ALTER TABLE partner_documents RENAME COLUMN fixture_crew_id TO crew_id");
    const uploaded = await request(docs, "POST", upload);
    assert.equal(uploaded.status, 201, "same upload can be retried after preparation");
    assert.equal(uploaded.body.vehicleId, vehicle.id);
    assert.equal(uploaded.body.handlingMode, "private");
    assert.equal("fileData" in uploaded.body, false);
    assert.equal((await request(docs)).body[0].id, uploaded.body.id);
    const file = `/api/mover/documents/${uploaded.body.id}/file`;
    const retrieved = await request(file);
    assert.equal(retrieved.status, 200);
    assert.deepEqual(retrieved.bytes, fileBytes);
    assert.match(retrieved.headers.get("cache-control")!, /no-store/);
    assert.equal((await request(file, "GET", undefined, foreign.id, elsewhere.id)).status, 404);

    // Exercise the actual PostgreSQL error through both real persistence paths.
    pool.options.options = "-c default_transaction_read_only=on";
    await pool.query("SET default_transaction_read_only=on");
    const blocked = await request(fleet, "POST", body);
    assert.equal(blocked.status, 423);
    assert.equal(blocked.body.code, "DISPATCH_READ_ONLY");
    assert.equal((await request(`${fleet}/${vehicle.id}`, "PATCH", { name: "Must not persist" })).status, 423);
    const blockedUpload = await request(docs, "POST", upload);
    assert.equal(blockedUpload.status, 423);
    assert.equal(blockedUpload.body.code, "DOCUMENT_READ_ONLY");
    assert.equal((await request(fleet)).body.length, 1);
    assert.equal((await request(fleet)).body[0].name, "Edited truck");
    assert.equal((await request(docs)).body.length, 1);
    assert.deepEqual((await request(file)).bytes, fileBytes, "existing file remains readable");
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
