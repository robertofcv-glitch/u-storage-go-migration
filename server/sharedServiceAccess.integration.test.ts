import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { freshLaunchState, users, userRoles, platformRoles, platformRoleModules, quotes, operationalServices, adminWorkspaceSections } from "@shared/schema";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT, SHARED_SERVICE_DESTINATIONS } from "@shared/adminWorkspaces";
import { installSyntheticAllocationGuards } from "./testSupport/serviceAllocationFixture";

test("shared services enforce real active-role requests and round-trip dual workspace layouts", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_service_test_secret";
  await installSyntheticAllocationGuards();
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" }).onConflictDoNothing();
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: subject === "root" ? INITIAL_ADMIN_EMAIL : `service-${subject}@u-storagelogistics.com`, verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const cookies: Record<string, string> = {};
  const request = async (actor: string, path: string, method = "GET", body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api${path}`, {
      method, headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${address.port}`, Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  try {
    const policies: Record<string, string[]> = {
      ops: [C.SERVICE_READ, C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_OPERATIONS_EXECUTE],
      cx: [C.SERVICE_READ, C.SERVICE_CX_PREPARE, C.SERVICE_CX_CLOSE],
      both: [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_OPERATIONS_EXECUTE, C.SERVICE_CX_PREPARE, C.SERVICE_CX_CLOSE],
      reader: ["module:quotes"], denied: [], finance: ["module:payments"],
    };
    for (const actor of ["root", ...Object.keys(policies)]) {
      const response = await request(actor, "/impersonate/current");
      assert.equal(response.status, 200, await response.clone().text());
      if (actor === "root") continue;
      const user = (await response.json()).user;
      const [role] = await db.insert(platformRoles).values({ slug: `service_fixture_${actor}`, name: actor }).returning();
      await db.insert(userRoles).values([{ userId: user.id, role: "admin" }, { userId: user.id, role: role.slug }]);
      if (policies[actor].length) await db.insert(platformRoleModules).values(policies[actor].map(moduleKey => ({ roleId: role.id, moduleKey })));
    }
    const [quote] = await db.insert(quotes).values({ fromAddress: "Origin", toAddress: "Destination", homeSize: "small", serviceMode: "general_point_to_point", workflowMode: "dispatch" }).returning()
      .catch(error => { throw error.cause || error; });
    const [service] = await db.insert(operationalServices).values({ quoteId: quote.id, snapshot: {}, stage: "confirmed" }).returning();
    const path = `/admin/services/${service.id}`;
    for (const actor of ["ops", "cx"]) {
      const vehicles = await request(actor, `/admin/dispatch/quotes/${quote.id}/vehicle-selection?companyId=synthetic-company`);
      assert.equal(vehicles.status, 200, `${actor}: ${await vehicles.clone().text()}`);
      assert.equal((await vehicles.json()).canSelect, true, "shared preparation needs no Commercial management grant");
      const dispatch = await request(actor, `/admin/dispatch/quotes/${quote.id}/detail`);
      assert.equal(dispatch.status, 200);
      assert.equal((await dispatch.json()).quote.id, quote.id);
      assert.equal((await request(actor, `/admin/quotes/${quote.id}/sourcing/select`, "POST", {})).status, 400,
        "shared preparation reaches command validation without Commercial section access");
      assert.equal((await request(actor, `/admin/quotes/${quote.id}/sourcing/route`, "POST", {})).status, 403,
        "shared preparation does not authorize commercial route changes");
      assert.equal((await request(actor, `/admin/quotes/${quote.id}/sourcing/confirm-internal`, "POST", {})).status, 403,
        "shared preparation does not expand internal acceptance authority");
    }
    assert.equal((await request("finance", `/admin/dispatch/quotes/${quote.id}/vehicle-selection`)).status, 403);
    await db.execute(sql`alter table service_preparations rename column departed_at to fixture_hidden_departure`);
    try {
      const unavailable = await request("cx", `/admin/quotes/${quote.id}/sourcing/select`, "POST", {});
      const body = await unavailable.json();
      assert.equal(unavailable.status, 503, JSON.stringify(body));
      assert.equal(body.code, "SERVICE_ASSIGNMENT_SETUP_REQUIRED");
      assert.doesNotMatch(body.message, /select .*from|parameters:|fixture_hidden_departure/i, "setup responses never expose SQL or customer data");
    } finally {
      await db.execute(sql`alter table service_preparations rename column fixture_hidden_departure to departed_at`);
    }
    for (const actor of ["root", "ops", "cx", "both", "reader"]) {
      for (const workspace of ["admin-operations", "admin-customer-care"]) {
        const detail = await request(actor, `${path}?workspace=${workspace}`);
        assert.equal(detail.status, 200, `${actor} ${await detail.clone().text()}`);
        const body = await detail.json();
        assert.equal(body.service.id, service.id);
        assert.equal(body.lifecycle.cxApproval, null);
        assert.equal(body.lifecycle.cxClosure, null);
        assert.equal((await request(actor, path + "/timeline")).status, 200);
      }
    }
    assert.equal((await request("denied", path)).status, 403);
    for (const actor of ["reader", "cx", "denied"]) assert.equal((await request(actor, path + "/transition", "POST", { toStage: "on_hold", reason: "test" })).status, 403);
    for (const actor of ["ops", "cx", "both", "reader"]) assert.equal((await request(actor, path + "/bank-transfer", "POST", {})).status, 403);
    assert.equal((await request("finance", path + "/bank-transfer", "POST", {})).status, 400, "finance passes policy and reaches payload validation");
    for (const action of ["chat", "estimate"]) {
      for (const actor of ["reader", "finance", "denied"])
        assert.equal((await request(actor, `${path}/inventory/${action}`, "POST", {})).status, 403, `${actor} cannot ${action} a service inventory`);
      for (const actor of ["root", "ops", "cx", "both"])
        assert.equal((await request(actor, `${path}/inventory/${action}`, "POST", {})).status, 400, `${actor} reaches validated ${action} without a Commercial bypass`);
    }
    for (const [actor, key, status] of [
      ["ops", "fleet", 200], ["ops", "contact", 403],
      ["cx", "contact", 200], ["cx", "crew", 403],
      ["both", "contact", 200], ["both", "crew", 200],
      ["reader", "contact", 403], ["root", "crew", 200],
    ] as const) assert.equal((await request(actor, `${path}/checklist/${key}`, "PATCH", { completed: true })).status, status, `${actor} ${key}`);
    for (const actor of ["root", "ops", "both"]) {
      assert.equal((await request(actor, path + "/transition", "POST", { toStage: "en_route", overrideReason: "bypass" })).status, 409);
      assert.equal((await request(actor, path + "/transition", "POST", { toStage: "closed" })).status, 409);
    }
    // The public command paths must enforce the same active-role boundary as
    // direct database commands. Entry is advisory; actual execution stays protected.
    for (const [actor, command, status] of [
      ["ops", "begin_preparation", 200], ["cx", "begin_preparation", 409],
       ["ops", "complete_preparation", 409], ["cx", "complete_preparation", 409],
       ["reader", "complete_preparation", 403], ["finance", "complete_preparation", 403],
      ["cx", "edit_cx", 410], ["ops", "edit_cx", 410],
      ["cx", "approve_operations", 403], ["ops", "approve_cx", 403],
      ["finance", "depart", 403], ["reader", "perform", 403], ["root", "depart", 409],
    ] as const) {
      const response = await request(actor, `${path}/commands/${command}`, "POST",
        // Entry above saved revision 1. Exercise the retired-command response,
        // rather than accidentally stopping at the stale-version guard.
        { expectedVersion: command === "edit_cx" ? 1 : 0, key: `synthetic-${actor}-${command}`, evidenceReference: "synthetic" });
      assert.equal(response.status, status, `${actor} ${command}: ${await response.clone().text()}`);
      if (actor === "root" && command === "depart") {
        const failure = await response.json();
        assert.equal(failure.code, "SERVICE_VERSION_CHANGED");
        assert.match(failure.message, /El servicio cambió/);
      }
    }
    for (const actor of ["root", "ops", "both"]) {
      for (const target of ["on_hold", "exception", "hold", "ON_HOLD", " on_hold "]) {
        assert.equal((await request(actor, path + "/transition", "POST", { toStage: target, reason: "review" })).status, 409);
        assert.ok([400, 403].includes((await request(actor, path + `/commands/${target}`, "POST",
          { expectedVersion: 1, key: `retired-${actor}-${target}` })).status));
      }
    }
    for (const stage of ["on_hold", "exception", "retained_custom_stage"]) {
      await db.update(operationalServices).set({ stage }).where(eq(operationalServices.id, service.id));
      for (const view of ["all", "on_hold", "exception", "unknown"]) {
        const response = await request("ops", `/admin/services?view=${view}`);
        assert.equal(response.status, 200);
        assert.ok((await response.json()).services.some((row: any) => row.id === service.id));
      }
      const detail = await (await request("cx", path)).json();
      assert.equal(detail.service.stage, stage);
      assert.equal(detail.lifecycle.stage, null);
      assert.equal((await request("ops", path + "/commands/begin_preparation", "POST",
        { expectedVersion: 1, key: `no-implicit-${stage}` })).status, 409);
      assert.equal((await request("cx", path + "/transition", "POST", { toStage: "confirmed", expectedVersion: 1 })).status, 403);
      assert.equal((await request("ops", path + "/transition", "POST", { toStage: "confirmed", expectedVersion: 0 })).status, 409);
      if (stage === "retained_custom_stage") {
        assert.equal((await request("ops", path + "/transition", "POST", { toStage: "confirmed", expectedVersion: 3 })).status, 409);
      } else {
        const version = stage === "on_hold" ? 1 : 2;
        const response = await request("ops", path + "/transition", "POST", { toStage: "confirmed", expectedVersion: version });
        assert.equal(response.status, 200, await response.clone().text());
        assert.equal((await response.json()).stage, "preparing");
        assert.equal((await request("ops", path + "/transition", "POST", { toStage: "confirmed", expectedVersion: version })).status, 409);
      }
    }
    await db.update(operationalServices).set({ stage: "preparing" }).where(eq(operationalServices.id, service.id));
    const [both] = await db.select().from(users).where(eq(users.email, "service-both@u-storagelogistics.com"));
    await db.insert(userRoles).values({ userId: both.id, role: "service_fixture_ops" });
    assert.equal((await request("both", "/admin/active-platform-role", "POST", { role: "service_fixture_ops" })).status, 200);
    assert.equal((await request("both", path + "/checklist/contact", "PATCH", { completed: true })).status, 403, "assigned roles do not implicitly union");
    assert.equal((await request("both", path + "/commands/approve_cx", "POST",
      { expectedVersion: 0, key: "synthetic-active-role", evidenceReference: "synthetic" })).status, 403);
    assert.equal((await request("both", "/admin/active-platform-role", "POST", { role: "service_fixture_both" })).status, 200);
    assert.equal((await request("both", path + "/checklist/contact", "PATCH", { completed: true })).status, 200);

    // A historical terminal record remains closed while authorized staff attach
    // an actual-truck attestation through the real HTTP boundary.
    await db.update(operationalServices).set({ stage: "post_service" }).where(eq(operationalServices.id, service.id));
    const truckBody = { key: crypto.randomUUID(), expectedVersion: 0, reason: "Historical actual truck",
      trucks: [{ source: "off_platform", name: "Manual van", licensePlate: "", companyName: "External Mover", truckType: "", notes: "" }] };
    for (const actor of ["reader", "finance", "denied"]) {
      const response = await request(actor, path + "/actual-trucks", "POST", truckBody);
      assert.equal(response.status, 403, `${actor}: ${await response.clone().text()}`);
      assert.equal((await request(actor, path + "/actual-trucks/fleet?q=truck")).status, 403);
    }
    const actual = await request("cx", path + "/actual-trucks", "POST", truckBody);
    assert.equal(actual.status, 200, await actual.clone().text());
    const savedActual = await actual.json();
    assert.equal(savedActual.version, 1);
    const detailWithActual = await (await request("reader", path)).json();
    assert.equal(detailWithActual.service.stage, "post_service");
    assert.equal(detailWithActual.actualTrucks.trucks[0].source, "off_platform");
    assert.equal(detailWithActual.actualTrucks.history[0].reason, truckBody.reason);
    assert.deepEqual(await (await request("cx", path + "/actual-trucks", "POST", truckBody)).json(), savedActual);
    assert.equal((await request("ops", path + "/actual-trucks", "POST", { ...truckBody, key: crypto.randomUUID() })).status, 409);
    const crossOrigin = await fetch(`http://127.0.0.1:${address.port}/api${path}/actual-trucks`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: "https://other.example.test",
        Cookie: `fixture_provider=cx; ${cookies.cx || ""}` }, body: JSON.stringify(truckBody),
    });
    assert.equal(crossOrigin.status, 403);

    const layout = DEFAULT_ADMIN_WORKSPACE_LAYOUT.map(item =>
      item.href === "/admin/dashboard/payments" ? { ...item, workspaceKey: "admin-growth", position: 9 } : item);
    const save = await request("root", "/admin/workspace-layout", "PUT", { layout });
    assert.equal(save.status, 200, await save.clone().text());
    const loaded = await (await request("cx", "/admin/workspace-layout")).json();
    assert.deepEqual(loaded.layout.filter((item: any) => item.href.endsWith("/services")).map((item: any) => item.workspaceKey), ["admin-operations", "admin-customer-care"]);
    for (const href of SHARED_SERVICE_DESTINATIONS) {
      assert.deepEqual(loaded.layout.filter((item: any) => item.href === href).map((item: any) => item.workspaceKey), ["admin-operations", "admin-customer-care"]);
      assert.equal((await db.select().from(adminWorkspaceSections)).filter(item => item.href === href).length, 1, "each shared page has one persisted route identity");
    }
    assert.equal(loaded.layout.find((item: any) => item.href.endsWith("/payments")).workspaceKey, "admin-growth");
    assert.equal((await db.select().from(adminWorkspaceSections)).filter(item => item.href.endsWith("/services")).length, 1);
    assert.equal((await request("root", "/admin/workspace-layout", "PUT", { layout: loaded.layout })).status, 200, "reconciled layouts can be saved again");
    const wrongWorkspace = loaded.layout.map((item: any) => item.href === "/admin/dashboard/service-stages" ? { ...item, workspaceKey: "admin-system" } : item);
    assert.equal((await request("root", "/admin/workspace-layout", "PUT", { layout: wrongWorkspace })).status, 400, "shared destinations stay in the authorized service contexts");
    assert.equal((await request("ops", "/admin/workspace-layout", "PUT", { layout })).status, 403);
    const duplicates = [...layout, layout.find(item => item.href.endsWith("/payments"))];
    assert.equal((await request("root", "/admin/workspace-layout", "PUT", { layout: duplicates })).status, 400);
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
