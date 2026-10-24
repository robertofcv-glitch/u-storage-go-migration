import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, pool } from "../db";
import { users, moverProfiles, partnerVehicles, documentTypes, partnerDocuments, partnerDocumentEvents } from "@shared/schema";
import {
  saveDocumentType, uploadLibraryDocument, reviewLibraryDocument, listLibrary, libraryHistory,
  getLibraryDocument, deletePrivateDocuments, archiveDocumentType, installDocumentTemplates,
  validateDocumentUpload, validExpiry,
} from "./partnerDocuments";

after(() => pool.end());
const pdf = (text = "synthetic") => ({
  fileName: "test.pdf", fileType: "application/pdf", fileSize: 1,
  fileData: Buffer.from(`%PDF-1.4\n${text}\n%%EOF`).toString("base64"),
});
test("document library migration, lifecycle, isolation and immutable evidence", { timeout: 120000 }, async t => {
  const [owner] = await db.insert(users).values({ email: "documents-owner@example.test" }).returning();
  const [reviewer] = await db.insert(users).values({ email: "documents-review@example.test" }).returning();
  const [company] = await db.insert(moverProfiles).values({ userId: owner.id, companyName: "Synthetic library" }).returning();
  const [foreign] = await db.insert(moverProfiles).values({ userId: reviewer.id, companyName: "Other synthetic company" }).returning();
  const vehicles = await db.insert(partnerVehicles).values([
    { moverProfileId: company.id, name: "One" }, { moverProfileId: company.id, name: "Two" },
    { moverProfileId: foreign.id, name: "Foreign" },
  ]).returning();
  const [legacyType] = await db.insert(documentTypes).values({ key: "legacy", nameEs: "Anterior", nameEn: "Legacy" }).returning();
  const legacyDate = new Date("2020-01-01T00:00:00Z");
  const [legacy] = await db.insert(partnerDocuments).values({
    moverProfileId: company.id, documentTypeId: legacyType.id, ...pdf("legacy"),
    status: "approved", reviewerId: reviewer.id, reviewedAt: legacyDate, reviewNote: "Legacy evidence",
  }).returning();
  // Exercise a genuinely old schema, not merely new columns with old values.
  await pool.query(`DROP TABLE partner_document_events; DROP TABLE document_type_events;
    ALTER TABLE document_types DROP COLUMN scope, DROP COLUMN handling_mode,
      DROP COLUMN requires_expiry, DROP COLUMN archived_at;
    ALTER TABLE partner_documents DROP COLUMN vehicle_id, DROP COLUMN scope,
      DROP COLUMN handling_mode, DROP COLUMN expires_on, DROP COLUMN is_current, DROP COLUMN uploaded_by;`);
  const migration = await readFile("migrations/0027_partner_document_library.sql", "utf8");
  await pool.query(migration);
  await pool.query(migration);
  await t.test("legacy exact files and review evidence survive idempotent migration", async () => {
    const row = await getLibraryDocument(legacy.id, company.id);
    assert.equal(row.fileData, legacy.fileData);
    assert.equal(row.reviewedAt?.toISOString(), legacyDate.toISOString());
    assert.equal(row.handlingMode, "review");
    assert.equal((await libraryHistory(legacy.id, undefined, true))[1].note, "Legacy evidence");
    await assert.rejects(pool.query("UPDATE partner_documents SET file_data='changed' WHERE id=$1", [legacy.id]), /immutable/);
  });
  const privateType = await saveDocumentType(null, {
    key: "private-record", nameEs: "Archivo privado", nameEn: "Private record", handlingMode: "private", isRequired: false,
  }, owner.id);
  const sharedType = await saveDocumentType(null, {
    key: "vehicle-review", nameEs: "Seguro", nameEn: "Insurance", handlingMode: "review",
    scope: "vehicle", requiresExpiry: true, isRequired: true,
  }, reviewer.id);
  await t.test("U-Storage classification couples requirements to review and keeps other types internal", async () => {
    await assert.rejects(saveDocumentType(null, {
      key: "invalid-required", nameEs: "Inválido", nameEn: "Invalid", isRequired: true, handlingMode: "private",
    }), /Required documents/);
    await assert.rejects(saveDocumentType(null, {
      key: "invalid-optional", nameEs: "Inválido", nameEn: "Invalid", isRequired: false, handlingMode: "review",
    }), /Required documents/);
    const internal = await saveDocumentType(null, { key: "internal-default", nameEs: "Interno", nameEn: "Internal" }, reviewer.id);
    assert.equal(internal.handlingMode, "private");
    const internalFile = await uploadLibraryDocument(company.id, owner.id, {
      documentTypeId: internal.id, ...pdf(), handlingMode: "review", isRequired: true, status: "submitted",
    });
    assert.equal(internalFile.handlingMode, "private", "Partners cannot choose a review destination");
    assert.equal(internalFile.status, "saved");
    await assert.rejects(getLibraryDocument(internalFile.id, undefined, true), /not found/);
    await assert.rejects(saveDocumentType(internal.id, { isRequired: true }, reviewer.id), /retain/);
    const required = await saveDocumentType(null, { key: "required-default", nameEs: "Obligatorio", nameEn: "Required", isRequired: true }, reviewer.id);
    assert.equal(required.handlingMode, "review");
    const updated = await saveDocumentType(required.id, { descriptionEn: "Metadata only" }, reviewer.id);
    assert.equal(updated.isRequired, true);
    assert.equal(updated.handlingMode, "review");
  });
  let privateId: string;
  await t.test("private metadata, file and history excluded for every administrative read", async () => {
    const row = await uploadLibraryDocument(company.id, owner.id, { documentTypeId: privateType.id, ...pdf("secret") });
    privateId = row.id;
    assert.equal(row.status, "saved");
    assert.equal(row.fileSize, Buffer.from(pdf("secret").fileData, "base64").length);
    assert.ok(!("fileData" in row));
    assert.ok((await listLibrary(company.id)).some(d => d.id === row.id));
    assert.ok(!(await listLibrary(undefined, true)).some(d => d.id === row.id));
    assert.ok(!(await listLibrary(company.id, true)).some(d => d.id === row.id));
    await assert.rejects(getLibraryDocument(row.id, undefined, true), /not found/);
    await assert.rejects(libraryHistory(row.id, undefined, true), /not found/);
    await assert.rejects(reviewLibraryDocument(row.id, reviewer.id, { status: "approved" }), /not found/);
    await assert.rejects(getLibraryDocument(row.id, foreign.id), /not found/);
    await assert.rejects(saveDocumentType(privateType.id, { handlingMode: "review", isRequired: true }), /retain/);
    await assert.rejects(saveDocumentType(privateType.id, { scope: "vehicle" }), /retain/);
  });
  let first: string;
  await t.test("same type supports multiple vehicles, forged target denied, expiry required", async () => {
    const body = { documentTypeId: sharedType.id, ...pdf(), expiresOn: "2026-11-23" };
    await assert.rejects(uploadLibraryDocument(company.id, owner.id, { ...body, vehicleId: vehicles[2].id }), /not found/);
    await assert.rejects(uploadLibraryDocument(company.id, owner.id, { ...body, vehicleId: null }), /target/);
    await assert.rejects(uploadLibraryDocument(company.id, owner.id, { ...body, vehicleId: vehicles[0].id, expiresOn: null }), /required/);
    first = (await uploadLibraryDocument(company.id, owner.id, { ...body, vehicleId: vehicles[0].id })).id;
    await uploadLibraryDocument(company.id, owner.id, { ...body, vehicleId: vehicles[1].id });
    assert.equal((await listLibrary(company.id)).filter(r => r.documentTypeId === sharedType.id && r.isCurrent).length, 2);
  });
  await t.test("renewal retains approved evidence and stale review cannot approve replacement", async () => {
    await assert.rejects(reviewLibraryDocument(first, reviewer.id, { status: "rejected" }), /reason/);
    await reviewLibraryDocument(first, reviewer.id, { status: "approved", reviewNote: "Exact first version" });
    const renewal = await uploadLibraryDocument(company.id, owner.id, { documentTypeId: sharedType.id, vehicleId: vehicles[0].id, ...pdf("renewal"), expiresOn: "2027-01-01" });
    assert.notEqual(renewal.id, first);
    assert.equal((await getLibraryDocument(first, company.id)).status, "approved");
    assert.equal((await getLibraryDocument(first, company.id)).isCurrent, false);
    await assert.rejects(reviewLibraryDocument(first, reviewer.id, { status: "approved" }), /replaced/);
    assert.equal((await getLibraryDocument(renewal.id, company.id)).status, "submitted");
    await reviewLibraryDocument(renewal.id, reviewer.id, { status: "rejected", reviewNote: "Upload readable endorsement" });
    const history = await libraryHistory(renewal.id, undefined, true);
    assert.equal(history[1].actorId, reviewer.id);
    assert.equal(history[1].note, "Upload readable endorsement");
    await assert.rejects(deletePrivateDocuments(renewal.id, company.id), /retained/);
    await assert.rejects(pool.query("DELETE FROM partner_document_events WHERE document_id=$1", [renewal.id]), /append-only/);
    await assert.rejects(pool.query("DELETE FROM partner_documents WHERE id=$1", [renewal.id]), /retained/);
  });
  await t.test("concurrent upload versus review serializes to an exact version", async () => {
    const current = (await listLibrary(company.id)).find(r => r.documentTypeId === sharedType.id && r.vehicleId === vehicles[1].id && r.isCurrent)!;
    const results = await Promise.allSettled([
      uploadLibraryDocument(company.id, owner.id, { documentTypeId: sharedType.id, vehicleId: vehicles[1].id, ...pdf("race"), expiresOn: "2028-01-01" }),
      reviewLibraryDocument(current.id, reviewer.id, { status: "approved" }),
    ]);
    assert.equal(results[0].status, "fulfilled");
    const latest = (await listLibrary(company.id)).find(r => r.documentTypeId === sharedType.id && r.vehicleId === vehicles[1].id && r.isCurrent)!;
    assert.equal(latest.status, "submitted");
    assert.notEqual(latest.id, current.id);
  });
  await t.test("private sharing requires explicit confirmation and purge removes all private versions", async () => {
    const copyType = await saveDocumentType(null, { key: "company-review", nameEs: "Compartido", nameEn: "Shared", isRequired: true });
    await assert.rejects(uploadLibraryDocument(company.id, owner.id, { documentTypeId: copyType.id }, privateId!), /confirmation/);
    const copy = await uploadLibraryDocument(company.id, owner.id, { documentTypeId: copyType.id, confirmSharing: true }, privateId!);
    assert.equal(copy.handlingMode, "review");
    const [optionalLegacy] = await db.insert(documentTypes).values({
      key: "optional-legacy-review", nameEs: "Revisión anterior", nameEn: "Legacy review",
      isRequired: false, handlingMode: "review",
    }).returning();
    await assert.rejects(uploadLibraryDocument(company.id, owner.id, { documentTypeId: optionalLegacy.id, confirmSharing: true }, privateId!), /confirmation/);
    await uploadLibraryDocument(company.id, owner.id, { documentTypeId: privateType.id, ...pdf("replacement") });
    await deletePrivateDocuments(privateId!, company.id);
    assert.equal((await db.select().from(partnerDocuments).where(eq(partnerDocuments.documentTypeId, privateType.id))).length, 0);
    assert.equal((await db.select().from(partnerDocumentEvents).where(eq(partnerDocumentEvents.documentId, privateId!))).length, 0);
    await assert.rejects(getLibraryDocument(privateId!, company.id), /not found/);
    assert.ok((await getLibraryDocument(copy.id, company.id)).fileData);
  });
  await t.test("archival retains files but prevents future submissions; templates opt-in idempotent", async () => {
    await archiveDocumentType(sharedType.id);
    await assert.rejects(saveDocumentType(sharedType.id, { isActive: true }), /reactivated/);
    await assert.rejects(uploadLibraryDocument(company.id, owner.id, { documentTypeId: sharedType.id, vehicleId: vehicles[0].id, ...pdf() }), /archived/);
    assert.ok((await getLibraryDocument(first, company.id)).fileData);
    const once = await installDocumentTemplates(owner.id);
    const twice = await installDocumentTemplates(owner.id);
    assert.equal(once.length, twice.length);
    assert.equal(twice.filter(t => t.key.startsWith("example-")).length, 17);
    assert.ok(twice.filter(t => t.key.startsWith("example-")).every(t => !t.isRequired));
    assert.ok(twice.filter(t => t.key.startsWith("example-")).every(t => t.handlingMode === "private"));
  });
});
test("strict bytes, signatures, filenames, MIME and calendar dates", () => {
  assert.throws(() => validateDocumentUpload({ ...pdf(), fileData: "YWJj!" }), /base64/);
  assert.throws(() => validateDocumentUpload({ ...pdf(), fileData: Buffer.from("disguised").toString("base64") }), /matching/);
  assert.throws(() => validateDocumentUpload({ ...pdf(), fileType: "text/html" }), /matching/);
  assert.throws(() => validateDocumentUpload({ ...pdf(), fileData: Buffer.alloc(10 * 1024 * 1024 + 1).toString("base64") }), /10 MB/);
  assert.throws(() => validExpiry("2026-02-30"), /Invalid/);
  assert.throws(() => validExpiry("tomorrow"), /Invalid/);
  assert.equal(validExpiry("2028-02-29"), "2028-02-29");
  assert.ok(!validateDocumentUpload({ ...pdf(), fileName: "../evil\r\n\".pdf" }).fileName.includes("\n"));
  const large = Buffer.alloc(10 * 1024 * 1024, 32);
  large.write("%PDF-1.4"); large.write("%%EOF", large.length - 5);
  assert.equal(validateDocumentUpload({ ...pdf(), fileData: large.toString("base64") }).fileSize, large.length);
  assert.equal(validateDocumentUpload({ fileName: "one.jpg", fileType: "image/jpeg", fileData: Buffer.from([255,216,255,224,0,2,255,217]).toString("base64") }).fileType, "image/jpeg");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHfoAAAAASUVORK5CYII=", "base64");
  assert.equal(validateDocumentUpload({ fileName: "one.png", fileType: "image/png", fileData: png.toString("base64") }).fileType, "image/png");
});
