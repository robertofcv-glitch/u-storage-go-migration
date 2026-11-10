import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { clerkClient } from "@clerk/express";
import { db, pool } from "./db";
import { freshLaunchState, moverProfiles, companies, partnerCompanyMemberships, partnerVehicles, platformRoles, platformRoleModules, userRoles, documentTypes, partnerDocuments } from "@shared/schema";
import { installPrivateConsole } from "./privateLogging";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { eq } from "drizzle-orm";

test("real document API: authentication, company roles, private compatibility denial, versioned review and switching", { timeout: 120000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_documents";
  process.env.SESSION_SECRET = "synthetic_documents_session";
  await pool.query(await readFile("migrations/0027_partner_document_library.sql", "utf8"));
  await pool.query(await readFile("migrations/0060_operational_personnel.sql", "utf8"));
  await pool.query(await readFile("migrations/0061_partner_team_access.sql", "utf8"));
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const emails: Record<string, string> = { root: INITIAL_ADMIN_EMAIL };
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: emails[id] || `${id}@u-storage.com.mx`, verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json({ limit: "15mb" }));
  app.use((req, _res, next) => {
    const id = req.header("x-fixture-actor");
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: id || null, sessionId: id || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const actorCookies: Record<string, string> = {};
  const request = async (url: string, method = "GET", body?: unknown, actor = "root", cookie?: string, companyScope?: string) => {
    const selectedCookie = cookie || actorCookies[actor];
    const response = await fetch(`http://127.0.0.1:${address.port}${url}`, { method, headers: { "Content-Type": "application/json",
      ...(actor ? { "x-fixture-actor": actor } : {}), ...(selectedCookie ? { cookie: selectedCookie } : {}),
      ...(companyScope ? { "X-Partner-Company": companyScope } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const issued = response.headers.get("set-cookie")?.split(";")[0];
    if (issued && !cookie) actorCookies[actor] = issued;
    return response;
  };
  const ok = async (response: Response) => { assert.ok(response.ok, `${response.status}: ${await response.clone().text()}`); return response.json(); };
  try {
    const identities: Record<string, any> = {};
    for (const actor of ["root", "owner", "other", "fleet", "viewer", "operations", "sales"])
      identities[actor] = (await ok(await request("/api/impersonate/current", "GET", undefined, actor))).user;
    await db.insert(userRoles).values(["owner", "other", "fleet", "viewer"].map(actor => ({ userId: identities[actor].id, role: "mover" })));
    for (const [actor, module] of [["operations", "module:companies"], ["sales", "module:quotes"]]) {
      const [role] = await db.insert(platformRoles).values({ slug: `document-${actor}`, name: actor }).returning();
      await db.insert(platformRoleModules).values((actor === "operations"
        ? [module, "action:companies:manage"] : [module]).map(moduleKey => ({ roleId: role.id, moduleKey })));
      await db.insert(userRoles).values([{ userId: identities[actor].id, role: "ventas" }, { userId: identities[actor].id, role: role.slug }]);
      await ok(await request("/api/admin/active-platform-role", "POST", { role: role.slug }, actor));
    }
    const [company] = await db.insert(moverProfiles).values({ userId: identities.owner.id, companyName: "Synthetic first", partnerStatus: "pending" }).returning();
    const [other] = await db.insert(moverProfiles).values({ userId: identities.other.id, companyName: "Synthetic second", partnerStatus: "pending" }).returning();
    for (const row of [company, other])
      await db.insert(companies).values({ id: row.id, name: row.companyName, moverProfileId: row.id, classification: "partner", ownerUserId: row.userId });
    await db.insert(partnerCompanyMemberships).values([
      { companyId: company.id, userId: identities.owner.id, role: "owner", status: "active" },
      { companyId: company.id, userId: identities.fleet.id, role: "fleet_manager", status: "active" },
      { companyId: company.id, userId: identities.viewer.id, role: "viewer", status: "active" },
      { companyId: other.id, userId: identities.other.id, role: "owner", status: "active" },
      { companyId: other.id, userId: identities.owner.id, role: "owner", status: "active" },
    ]);
    const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: company.id, name: "Synthetic truck" }).returning();
    const [foreignVehicle] = await db.insert(partnerVehicles).values({ moverProfileId: other.id, name: "Foreign truck" }).returning();
    const type = await ok(await request("/api/admin/document-types", "POST", { key: "private", nameEs: "Privado", nameEn: "Private", handlingMode: "private" }, "operations"));
    assert.equal((await request("/api/admin/document-types", "POST", { key: "partner-choice", nameEs: "Interno", nameEn: "Internal" }, "owner")).status, 403, "Only U-Storage staff can define catalogue classifications");
    assert.equal((await request("/api/admin/document-types", "POST", { key: "inconsistent", nameEs: "Inválido", nameEn: "Invalid", isRequired: true, handlingMode: "private" }, "operations")).status, 400);
    const sharedType = await ok(await request("/api/admin/document-types", "POST", { key: "shared", nameEs: "Compartido", nameEn: "Shared", scope: "vehicle", isRequired: true }, "operations"));
    const body = { documentTypeId: type.id, fileName: "safe.pdf", fileType: "application/pdf", fileSize: 999,
      fileData: Buffer.from("%PDF-1.4\nsynthetic\n%%EOF").toString("base64"), expectedCompanyId: company.id };
    assert.equal((await request("/api/mover/documents", "GET", undefined, "")).status, 403);
    for (const actor of ["fleet", "viewer"]) {
      assert.equal((await request("/api/mover/documents", "GET", undefined, actor)).status, 200);
      assert.equal((await request("/api/mover/documents", "POST", body, actor)).status, 403);
    }
    for (const path of ["/api/admin/document-types", "/api/admin/partner-documents", "/api/admin/movers/id/documents", "/api/admin/documents/id/file", "/api/admin/documents/id/history"])
      assert.equal((await request(path, "GET", undefined, "sales")).status, 403, path);
    assert.equal((await request("/api/mover/document-vehicles", "GET", undefined, "owner")).status, 200);
    const privateDoc = await ok(await request("/api/mover/documents", "POST", body, "owner"));
    assert.equal(privateDoc.status, "saved");
    assert.ok(!("fileData" in privateDoc));
    for (const actor of ["root", "operations"]) {
      assert.equal((await ok(await request("/api/admin/partner-documents", "GET", undefined, actor))).length, 0);
      assert.equal((await ok(await request(`/api/admin/movers/${company.id}/documents`, "GET", undefined, actor))).length, 0);
      for (const tail of ["file", "history"])
        assert.equal((await request(`/api/admin/documents/${privateDoc.id}/${tail}`, "GET", undefined, actor)).status, 404);
      assert.equal((await request(`/api/admin/documents/${privateDoc.id}/review`, "PUT", { status: "approved" }, actor)).status, 404);
    }
    for (const tail of ["file", "history"])
      assert.equal((await request(`/api/mover/documents/${privateDoc.id}/${tail}`, "GET", undefined, "other")).status, 404);
    const download = await request(`/api/mover/documents/${privateDoc.id}/file?download=1`, "GET", undefined, "owner");
    assert.equal(download.status, 200);
    assert.match(download.headers.get("cache-control")!, /no-store/);
    assert.match(download.headers.get("content-disposition")!, /attachment/);
    assert.equal(download.headers.get("x-content-type-options"), "nosniff");
    const sharedBody = { ...body, documentTypeId: sharedType.id, vehicleId: vehicle.id, handlingMode: "private", status: "approved", isRequired: false };
    assert.equal((await request("/api/mover/documents", "POST", { ...sharedBody, vehicleId: foreignVehicle.id }, "owner")).status, 404);
    // Explicit request scope wins over body/session preferences. Exercise an
    // actual conflicting editor, not a valid body-scoped switch by a dual owner.
    assert.equal((await request("/api/mover/documents", "POST", { ...body, expectedCompanyId: other.id }, "owner", undefined, company.id)).status, 409);
    assert.equal((await request("/api/mover/documents", "POST", { ...body, fileType: "text/html" }, "owner")).status, 400);
    const original = await ok(await request("/api/mover/documents", "POST", sharedBody, "owner"));
    assert.equal(original.handlingMode, "review", "A partner cannot make a U-Storage requirement internal");
    assert.equal(original.status, "submitted", "Required uploads enter review rather than accepting a forged approval");
    const sessionResponse = await request("/api/partner/companies", "GET", undefined, "owner");
    await ok(sessionResponse);
    const cookie = sessionResponse.headers.get("set-cookie")?.split(";")[0] || actorCookies.owner;
    assert.ok(cookie, "company selection uses authenticated preference session");
    await ok(await request("/api/partner/companies/active", "PUT", { companyId: other.id }, "owner", cookie));
    assert.equal((await ok(await request("/api/mover/documents", "GET", undefined, "owner", cookie))).length, 0);
    assert.equal((await request(`/api/mover/documents/${original.id}/file`, "GET", undefined, "owner", cookie)).status, 404);
    // A tab's explicit scope wins over a shared session; conflicting header/body
    // must still fail rather than silently retargeting an upload.
    assert.equal((await request("/api/mover/documents", "POST", sharedBody, "owner", cookie, other.id)).status, 409);
    assert.equal((await request(`/api/mover/documents/${original.id}/file`, "GET", undefined, "owner", cookie, company.id)).status, 200);
    await ok(await request("/api/partner/companies/active", "PUT", { companyId: company.id }, "owner", cookie));
    await ok(await request(`/api/admin/documents/${original.id}/review`, "PUT", { status: "approved" }, "operations"));
    const replacement = await ok(await request("/api/mover/documents", "POST", sharedBody, "owner"));
    assert.equal((await request(`/api/admin/documents/${original.id}/review`, "PUT", { status: "approved" }, "operations")).status, 409);
    assert.equal((await request(`/api/admin/documents/${replacement.id}/review`, "PUT", { status: "rejected", reviewNote: " " }, "operations")).status, 400);
    await ok(await request(`/api/admin/documents/${replacement.id}/review`, "PUT", { status: "rejected", reviewNote: "Please replace unreadable file" }, "operations"));
    assert.equal((await ok(await request(`/api/admin/documents/${replacement.id}/history`, "GET", undefined, "operations"))).length, 2);
    assert.equal((await request(`/api/mover/documents/${replacement.id}`, "DELETE", {}, "owner")).status, 409);
    await ok(await request(`/api/admin/document-types/${type.id}`, "PUT", { descriptionEs: "Actualizado", sortOrder: 5 }, "operations"));
    assert.equal((await request(`/api/admin/document-types/${type.id}`, "PUT", { handlingMode: "review", isRequired: true }, "operations")).status, 409);
    await ok(await request(`/api/admin/document-types/${type.id}`, "DELETE", undefined, "operations"));
    assert.equal((await request("/api/mover/documents", "POST", body, "owner")).status, 409);
    assert.equal((await request(`/api/mover/documents/${privateDoc.id}/file`, "GET", undefined, "owner")).status, 200);
    await ok(await request(`/api/mover/documents/${privateDoc.id}`, "DELETE", { expectedCompanyId: company.id }, "owner"));
    assert.equal((await request(`/api/mover/documents/${privateDoc.id}/file`, "GET", undefined, "owner")).status, 404);
    // Personnel privacy extends through every existing compatibility/file route.
    await db.update(moverProfiles).set({ partnerStatus: "active", onboardingComplete: true }).where(eq(moverProfiles.id, company.id));
    await db.update(moverProfiles).set({ partnerStatus: "active", onboardingComplete: true }).where(eq(moverProfiles.id, other.id));
    const personBody = { expectedCompanyId: company.id, name: "Synthetic Driver", role: "driver", identityKind: "individual", phone: "private-phone", email: "private@example.test" };
    const person = await ok(await request("/api/partner/dispatch/crews", "POST", personBody, "owner"));
    for (const actor of ["viewer", "other"]) {
      assert.equal((await request("/api/partner/dispatch/personnel", "GET", undefined, actor)).status, actor === "viewer" ? 403 : 200);
      const scope = actor === "viewer" ? company.id : other.id;
      assert.equal((await request(`/api/partner/dispatch/crews/${person.id}`, "PATCH", { name: "Forged", expectedCompanyId: scope }, actor, undefined, scope)).status, actor === "viewer" ? 403 : 404);
    }
    const safePeople = await ok(await request("/api/partner/dispatch/crews", "GET", undefined, "viewer"));
    assert.equal(JSON.stringify(safePeople).includes("private-phone"), false);
    assert.equal(JSON.stringify(safePeople).includes("private@example.test"), false);
    assert.equal((await request("/api/partner/dispatch/crews", "POST", { ...personBody, memberUserId: identities.root.id }, "owner")).status, 400);
    const personnelType = await ok(await request("/api/admin/document-types", "POST", { key: "person-private", nameEs: "Identificación", nameEn: "Identification", scope: "personnel" }, "operations"));
    const personDoc = await ok(await request("/api/mover/documents", "POST", { ...body, documentTypeId: personnelType.id, crewId: person.id }, "owner"));
    for (const actor of ["viewer", "fleet"]) {
      const list = await ok(await request("/api/mover/documents", "GET", undefined, actor));
      assert.equal(list.some((d: any) => d.id === personDoc.id), false);
      assert.equal((await request("/api/mover/document-personnel", "GET", undefined, actor)).status, 403);
      for (const tail of ["file", "history"])
        assert.equal((await request(`/api/mover/documents/${personDoc.id}/${tail}`, "GET", undefined, actor)).status, 404);
    }
    for (const actor of ["root", "operations"]) {
      assert.equal((await ok(await request(`/api/admin/movers/${company.id}/documents`, "GET", undefined, actor))).some((d: any) => d.id === personDoc.id), false);
      for (const tail of ["file", "history"])
        assert.equal((await request(`/api/admin/documents/${personDoc.id}/${tail}`, "GET", undefined, actor)).status, 404);
    }
    assert.equal((await request(`/api/mover/documents/${personDoc.id}/file?download=1`, "GET", undefined, "owner")).status, 200);
    assert.equal((await request(`/api/partner/dispatch/crews/${person.id}`, "PATCH", { ...personBody, expectedCompanyId: other.id }, "owner", undefined, company.id)).status, 409);
    // Reviewed preparation is installed only inside this disposable database.
    await pool.query(await readFile("migrations/0069_mover_lifecycle.sql", "utf8"));
    await pool.query(await readFile("migrations/0070_mover_document_review.sql", "utf8"));
    await pool.query(await readFile("migrations/0070_mover_document_review.sql", "utf8"));
    const onboardingPath = `/api/admin/movers/${company.id}/onboarding`;
    const waiverPath = `/api/admin/movers/${company.id}/document-waivers`;
    const policyPath = `/api/admin/document-types/${sharedType.id}/waiver-policy`;
    const waiver = { documentTypeId: sharedType.id, scope: "vehicle", targetId: vehicle.id,
      action: "grant", expectedVersion: 0, reason: "Synthetic reviewed exception", policyVersion: 1,
      effectiveAt: "2020-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z" };
    const projection = async () => ok(await request(onboardingPath));
    const requirement = async () => (await projection()).requirements.find((r: any) => r.documentTypeId === sharedType.id && r.targetId === vehicle.id);
    assert.equal((await requirement()).policy.waivability, "unknown");
    assert.equal((await request(waiverPath, "POST", waiver)).status, 409);
    for (const actor of ["operations", "owner", "sales"]) {
      assert.equal((await request(waiverPath, "POST", waiver, actor)).status, 403);
      assert.equal((await request(waiverPath, "GET", undefined, actor)).status, 403);
      assert.equal((await request(policyPath, "PUT", { expectedVersion: 0, waivability: "allowed", reason: "Policy review" }, actor)).status, 403);
    }
    await ok(await request(policyPath, "PUT", { expectedVersion: 0, waivability: "forbidden", reason: "Non-waivable policy" }));
    assert.equal((await request(waiverPath, "POST", waiver)).status, 409);
    await ok(await request(policyPath, "PUT", { expectedVersion: 1, waivability: "allowed", reason: "Explicit policy review" }));
    assert.equal((await request(waiverPath, "POST", waiver)).status, 409, "stale policy cannot grant");
    assert.equal((await request(waiverPath, "POST", { ...waiver, policyVersion: 2, targetId: foreignVehicle.id })).status, 404);
    assert.equal((await request(waiverPath, "POST", { ...waiver, policyVersion: 2, reason: " " })).status, 400);
    const concurrent = await Promise.all([1, 2].map(() => request(waiverPath, "POST", { ...waiver, policyVersion: 2 })));
    assert.deepEqual(concurrent.map(r => r.status).sort(), [201, 409]);
    assert.equal((await requirement()).state, "waived");
    assert.equal((await requirement()).approved, false);
    assert.equal((await projection()).lifecycle, "active", "waivers never change lifecycle");
    const revoke = { ...waiver, action: "revoke", policyVersion: 2, expectedVersion: 1, reason: "Exception withdrawn" };
    await ok(await request(waiverPath, "POST", revoke));
    assert.equal((await requirement()).waived, false);
    assert.equal((await requirement()).history.length, 2);
    assert.equal((await ok(await request(onboardingPath, "GET", undefined, "operations"))).requirements.find((r: any) => r.documentTypeId === sharedType.id).history.length, 0);
    assert.equal((await request(waiverPath, "POST", revoke)).status, 409);
    await ok(await request(waiverPath, "POST", { ...waiver, policyVersion: 2, expectedVersion: 2,
      expiresAt: "2021-01-01T00:00:00Z" }));
    assert.equal((await requirement()).waived, false, "expired exception is not current");
    await ok(await request(waiverPath, "POST", { ...waiver, policyVersion: 2, expectedVersion: 3,
      effectiveAt: "2090-01-01T00:00:00Z" }));
    assert.equal((await requirement()).waived, false, "future exceptions do not apply early");
    await ok(await request(waiverPath, "POST", { ...waiver, policyVersion: 2, expectedVersion: 4 }));
    assert.equal((await requirement()).waived, true);
    await ok(await request(`/api/admin/document-types/${sharedType.id}`, "PUT", { descriptionEs: "Requirement reviewed" }));
    assert.equal((await requirement()).waived, false, "changed requirement invalidates waiver, not its history");
    assert.equal((await requirement()).history.length, 5);
    await ok(await request(waiverPath, "POST", { ...waiver, policyVersion: 2, expectedVersion: 5 }));
    await ok(await request(policyPath, "PUT", { expectedVersion: 2, waivability: "forbidden", reason: "Requirement cannot be waived" }));
    assert.equal((await requirement()).waived, false, "policy change invalidates current waiver");
    const revised = await ok(await request("/api/mover/documents", "POST", sharedBody, "owner"));
    await ok(await request(`/api/admin/documents/${revised.id}/review`, "PUT", { status: "changes_requested", reviewNote: "Replace missing endorsement" }, "operations"));
    assert.equal((await requirement()).state, "changes_requested");
    const renewal = await ok(await request("/api/mover/documents", "POST", sharedBody, "owner"));
    assert.equal((await requirement()).state, "submitted");
    assert.equal((await request(`/api/admin/documents/${revised.id}/review`, "PUT", { status: "approved" }, "operations")).status, 409);
    assert.ok((await ok(await request(`/api/admin/documents/${revised.id}/history`))).some((e: any) => e.action === "changes_requested"));
    assert.equal((await request(`/api/admin/documents/${renewal.id}/file`, "GET", undefined, "operations")).status, 200);
    assert.equal((await request(`/api/admin/documents/${personDoc.id}/file`, "GET", undefined, "operations")).status, 404);
    const requiredPerson = await ok(await request("/api/admin/document-types", "POST", {
      key: "required-person", nameEs: "Personal requerido", nameEn: "Required personnel", scope: "personnel", isRequired: true,
    }));
    await ok(await request(`/api/admin/document-types/${requiredPerson.id}/waiver-policy`, "PUT", {
      expectedVersion: 0, waivability: "allowed", reason: "Personnel-specific policy",
    }));
    await ok(await request(waiverPath, "POST", { ...waiver, documentTypeId: requiredPerson.id, scope: "personnel", targetId: person.id }));
    const personnelRequirement = (await projection()).requirements.find((r: any) => r.documentTypeId === requiredPerson.id);
    assert.equal(personnelRequirement.waived, true);
    assert.equal(personnelRequirement.targetId, person.id);
    assert.equal((await request(`/api/admin/movers/${other.id}/document-waivers`, "POST", {
      ...waiver, documentTypeId: requiredPerson.id, scope: "personnel", targetId: person.id,
    })).status, 404, "personnel exceptions cannot cross companies");
    assert.equal((await request(waiverPath, "POST", {
      ...waiver, documentTypeId: requiredPerson.id, scope: "company", targetId: "company",
    })).status, 409, "resource requirements cannot receive blanket company waivers");
    await assert.rejects(pool.query("UPDATE mover_document_waiver_events SET reason='changed'"));
    await assert.rejects(pool.query("DELETE FROM mover_document_policies"));
    await pool.query("ALTER TABLE partner_documents RENAME COLUMN file_data TO fixture_missing_storage");
    assert.equal((await projection()).available, false, "missing storage is a technical blocker");
    await pool.query("ALTER TABLE partner_documents RENAME COLUMN fixture_missing_storage TO file_data");
    assert.equal((await projection()).available, true);
    // Exercise the actual two failed read routes with synthetic persistence
    // failures, without changing permissions or revealing provider/SQL content.
    const lines: string[] = [];
    const restoreConsole = installPrivateConsole(line => lines.push(line));
    try {
      const select = db.select.bind(db);
      for (const [path, table, stage] of [
        ["/api/admin/document-types", documentTypes, "document-catalogue"],
        ["/api/admin/partner-documents", partnerDocuments, "document-review-library"],
      ] as const) {
        for (const code of ["ECONNRESET", "42501", "42P01", "42703", undefined]) {
          const error = new Error("private fixture SQL", { cause: {
            code, message: "private fixture customer", query: "private fixture SELECT", parameters: ["private fixture token"],
          } });
          const patch = mock.method(db, "select", ((...args: any[]) => {
            const builder = (select as any)(...args);
            const from = builder.from.bind(builder);
            builder.from = (target: unknown) => { if (target === table) throw error; return from(target); };
            return builder;
          }) as any);
          try {
            const response = await request(path, "GET", undefined, "operations");
            const body = await response.json();
            assert.equal(response.status, code === "42P01" || code === "42703" ? 503 : 500);
            assert.equal(response.headers.get("cache-control"), "no-store");
            assert.equal(body.code, code === "42P01" || code === "42703" ? "DOCUMENT_SCHEMA_UNAVAILABLE" : "DOCUMENT_OPERATION_UNAVAILABLE");
            assert.match(body.supportReference, /^[0-9a-f-]{36}$/);
            const record = lines.map(line => JSON.parse(line)).find(row => row.supportReference === body.supportReference);
            assert.ok(record);
            assert.equal(record.event, "partner.document_operation_failed");
            assert.equal(record.stage, stage);
            assert.equal(record.code, code);
            assert.equal(record.status, response.status);
            assert.ok(!JSON.stringify(body).includes("private fixture"));
          } finally { patch.mock.restore(); }
        }
        assert.equal((await request(path, "GET", undefined, "operations")).status, 200);
        assert.equal((await request(path, "GET", undefined, "sales")).status, 403);
      }
      assert.ok(!lines.join("\n").includes("private fixture"));
    } finally { restoreConsole(); }
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll(); await pool.end();
  }
});
