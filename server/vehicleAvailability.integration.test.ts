import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { clerkClient } from "@clerk/express";
import { db, pool } from "./db";
import { freshLaunchState, moverProfiles, companies, partnerCompanyMemberships, partnerVehicles, truckTypes } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";

test("real fleet API company isolation, role denials, both calendars and dispatch search agree", { timeout: 120000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_availability";
  process.env.SESSION_SECRET = "synthetic_availability_session";
  await pool.query(await readFile("migrations/0058_vehicle_availability.sql", "utf8"));
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({ id, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: id === "root" ? INITIAL_ADMIN_EMAIL : `${id}@u-storage.com.mx`, verification: { status: "verified" } }] }));
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const actor = req.header("x-fixture-actor");
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: actor || null, sessionId: actor || null }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app); await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const request = (path: string, method = "GET", body?: unknown, actor = "owner", cookie?: string) => fetch(`http://127.0.0.1:${address.port}${path}`, {
    method, headers: { "Content-Type": "application/json", ...(actor ? { "x-fixture-actor": actor } : {}), ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const ok = async (response: Response) => { assert.ok(response.ok, `${response.status}: ${await response.clone().text()}`); return response.json(); };
  try {
    const identities: Record<string, any> = {};
    for (const actor of ["root", "owner", "other", "fleet", "viewer", "dispatcher"]) identities[actor] = (await ok(await request("/api/impersonate/current", "GET", undefined, actor))).user;
    const [company, other] = await db.insert(moverProfiles).values([
      { userId: identities.owner.id, companyName: "", partnerStatus: "active", onboardingComplete: false, operatingToolsOverride: true },
      { userId: identities.other.id, companyName: "Other fleet", partnerStatus: "active", onboardingComplete: true },
    ]).returning();
    for (const c of [company, other]) await db.insert(companies).values({ id: c.id, name: c.companyName, moverProfileId: c.id, classification: "partner", ownerUserId: c.userId });
    await db.insert(partnerCompanyMemberships).values([
      { companyId: company.id, userId: identities.owner.id, role: "owner", status: "active" },
      { companyId: company.id, userId: identities.fleet.id, role: "fleet_manager", status: "active" },
      { companyId: company.id, userId: identities.viewer.id, role: "viewer", status: "active" },
      { companyId: company.id, userId: identities.dispatcher.id, role: "dispatcher", status: "active" },
      { companyId: other.id, userId: identities.other.id, role: "owner", status: "active" },
      { companyId: other.id, userId: identities.owner.id, role: "owner", status: "active" },
    ]);
    const [type] = await db.insert(truckTypes).values({ name: "Synthetic official", nameEs: "Oficial sintético", capacityKg: 1000, capacityTons: "1", baseRate: "100", hourlyRate: "50", perKmRate: "10" }).returning();
    const base = "/api/partner/dispatch";
    const vehicle = await ok(await request(`${base}/fleet`, "POST", { name: "EV-001", truckTypeId: type.id, expectedCompanyId: company.id }));
    assert.equal(vehicle.availabilityPattern, null); assert.equal(vehicle.make, null);
    await ok(await request(`${base}/fleet/${vehicle.id}`, "PATCH", { make: "Known", model: "Known model", expectedCompanyId: company.id }, "fleet"));
    assert.equal((await request(`${base}/fleet/${vehicle.id}`, "PATCH", { name: "Denied", expectedCompanyId: company.id }, "dispatcher")).status, 403);
    assert.equal((await request(`${base}/fleet/${vehicle.id}`, "DELETE", { expectedCompanyId: company.id }, "viewer")).status, 403);
    assert.equal((await request(`${base}/fleet/${vehicle.id}`, "PATCH", { name: "Denied", expectedCompanyId: other.id }, "other")).status, 404);
    assert.equal((await request(`${base}/fleet`, "GET", undefined, "")).status, 401);
    const from = "2040-01-02T06:00:00.000Z", to = "2040-01-03T06:00:00.000Z";
    const range = `from=${from}&to=${to}`;
    const pattern = { baseline: "available", weekdays: [1, 2, 3, 4, 5], blockCount: 1, closingTime: "17:00", effectiveFrom: "2040-01-02" };
    const previewPath = `${base}/fleet/${vehicle.id}/schedule/preview`;
    assert.equal((await request(previewPath, "POST", { pattern: { ...pattern, effectiveFrom: "2000-01-01" }, from, to, expectedCompanyId: company.id }, "dispatcher")).status, 400);
    assert.equal((await request(previewPath, "POST", { pattern: { ...pattern, weekdays: [] }, from, to, expectedCompanyId: company.id }, "dispatcher")).status, 400);
    assert.equal((await request(previewPath, "POST", { pattern, from, to, expectedCompanyId: company.id }, "viewer")).status, 403);
    assert.equal((await request(previewPath, "POST", { pattern, from, to, expectedCompanyId: other.id }, "other")).status, 404);
    const preview = await ok(await request(`${base}/fleet/${vehicle.id}/schedule/preview`, "POST", { pattern, from, to, expectedCompanyId: company.id }, "dispatcher"));
    assert.deepEqual(preview.before, []); assert.equal(preview.after.length, 1);
    assert.equal((await request(`${base}/fleet/${vehicle.id}/schedule`, "PUT", { pattern, expectedRevision: preview.revision, confirmed: true, expectedCompanyId: company.id }, "viewer")).status, 403);
    await ok(await request(`${base}/fleet/${vehicle.id}/schedule`, "PUT", { pattern, expectedRevision: preview.revision, confirmed: true, expectedCompanyId: company.id }, "dispatcher"));
    const reloaded = (await ok(await request(`${base}/fleet`))).find((v: any) => v.id === vehicle.id);
    assert.deepEqual(reloaded.availabilityPattern, pattern);
    assert.equal(reloaded.availabilityRevision, preview.revision + 1);
    const beforeStart = await ok(await request(`${base}/effective-availability?from=2040-01-01T06:00:00.000Z&to=${from}`));
    assert.deepEqual(beforeStart.vehicles[0].intervals, [], "future pattern never opens earlier dates");
    assert.equal((await request(`${base}/fleet/${vehicle.id}/schedule`, "PUT", { pattern, expectedRevision: preview.revision, confirmed: true, expectedCompanyId: company.id })).status, 409);
    const effective = await ok(await request(`${base}/effective-availability?${range}`));
    const calendar = await ok(await request(`${base}/calendar?${range}`));
    assert.deepEqual(calendar.vehicles.map((x: any) => ({ startsAt: x.window.startsAt, endsAt: x.window.endsAt })), effective.vehicles[0].intervals);
    const search = "/api/admin/dispatch/availability/search?startsAt=2040-01-02T14:00:00.000Z&endsAt=2040-01-02T23:00:00.000Z";
    assert.equal((await ok(await request(search, "GET", undefined, "root"))).length, 1);
    const blocked = await ok(await request("/api/admin/dispatch/availability", "POST", { vehicleId: vehicle.id, startsAt: "2040-01-02T16:00Z", endsAt: "2040-01-02T17:00Z", isAvailable: false }, "root"));
    assert.equal((await ok(await request(search, "GET", undefined, "root"))).length, 0);
    assert.equal((await request("/api/admin/dispatch/availability/" + blocked.id, "PATCH", { endsAt: "2040-01-02T15:00Z" }, "root")).status, 400);
    assert.equal((await request(`${base}/availability/${blocked.id}`, "DELETE", { expectedCompanyId: other.id }, "other")).status, 404);
    await ok(await request(`${base}/availability/${blocked.id}`, "DELETE", { expectedCompanyId: company.id }, "dispatcher"));
    assert.equal((await ok(await request(search, "GET", undefined, "root"))).length, 1);
    assert.equal((await request(`${base}/calendar/schedule`, "PUT", {})).status, 409);
    assert.equal((await request(`${base}/calendar?from=2040-01-01&to=2041-01-01`)).status, 400);
    const session = await request("/api/partner/companies"); await ok(session);
    const cookie = session.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
    await ok(await request("/api/partner/companies/active", "PUT", { companyId: other.id }, "owner", cookie));
    assert.equal((await request(`${base}/fleet/${vehicle.id}/schedule`, "PUT", { pattern, expectedRevision: 0, confirmed: true, expectedCompanyId: company.id }, "owner", cookie)).status, 409);
    assert.deepEqual((await ok(await request(`${base}/effective-availability?${range}`, "GET", undefined, "owner", cookie))).vehicles, []);
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll(); await pool.end();
  }
});
