import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { spawnSync } from "node:child_process";
import { installPrivateConsole, logEvent, normalizedRoute, requestLogging, safeErrorMetadata } from "./privateLogging";
import { quoteFeatureReadFailure } from "./quoteFeatureReadFailure";
import { measureInvitationPhase } from "./services/platformInvitationTiming";
import { classifyDeletionDatabaseError, deletionDatabaseGuardName } from "./adminDeletion/policy";

const privateValues = ["fixture-password", "fixture-reset-token", "fixture-auth-key",
  "fixture-person@example.invalid", "Fixture Customer", "Fixture Private Address",
  "fixture-session-token", "fixture-private-subject"];
const sensitive = {
  password: privateValues[0], resetUrl: `https://example.invalid/reset?token=${privateValues[1]}`,
  headers: { Authorization: `Bearer ${privateValues[2]}`, Cookie: privateValues[6] },
  customer: { email: privateValues[3], name: privateValues[4], address: privateValues[5] },
};

test("contest diagnostics retain safe boundary, status and support correlation without private provider errors", async () => {
  const { contestDeliveryFailure } = await import("./services/contestDeliveryDiagnostics");
  const { markBeforeProviderDispatch, DefinitiveRejection } = await import("./services/durableDelivery");
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  const supportReference = "00000000-0000-4000-8000-000000000786";
  try {
    const blocked = contestDeliveryFailure(markBeforeProviderDispatch(Object.assign(new Error(privateValues.join(" ")),
      { code: "HUMAN_TAKEOVER", status: 423, ...sensitive })), supportReference);
    const rejected = contestDeliveryFailure(new DefinitiveRejection(privateValues.join(" "), 403), supportReference);
    const unknown = contestDeliveryFailure(Object.assign(new Error(privateValues.join(" ")), { code: privateValues[3] }), supportReference);
    const late = contestDeliveryFailure(Object.assign(new Error(privateValues[3]), { code: "42501" }), supportReference, "outcome-write");
    assert.equal(blocked.status, "failed"); assert.match(blocked.reason, /atención humana/);
    assert.equal(rejected.stage, "provider-rejected"); assert.equal(rejected.providerStatus, 403);
    assert.equal(unknown.status, "review"); assert.equal(unknown.code, "UNKNOWN");
    assert.equal(late.status, "review");
    logEvent("contest.delivery_failed", { stage: privateValues[3], contestCode: privateValues[3], supportReference: privateValues[3] });
    const records = lines.map(line => JSON.parse(line));
    assert.equal(records[0].contestCode, "HUMAN_TAKEOVER");
    assert.equal(records[0].supportReference, supportReference);
    assert.equal(records[1].providerStatus, 403);
    assert.equal(records[4].contestCode, undefined);
    assert.equal(records[4].stage, undefined);
    assertPrivate(lines);
    assertPrivate([JSON.stringify([blocked, rejected, unknown, late])]);
  } finally { restore(); }
});

test("correction setup diagnostics distinguish rollout gates without exposing private database errors", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    for (const reason of ["managed_schema_missing", "predecessor_missing", "installation_missing", "partial_installation",
      "fingerprint_changed", "binding_disabled", "dependency_schema_missing", "signing_unavailable", "inspection_failed"]) {
      logEvent("quote.correction_setup", { reason, stage: "startup", result: "blocked",
        error: Object.assign(new Error(privateValues.join(" ")), { code: "42P01", query: "SELECT private", ...sensitive }) }, "warn");
      assert.equal(JSON.parse(lines.at(-1)!).reason, reason);
      assert.equal(JSON.parse(lines.at(-1)!).stage, "startup");
    }
    logEvent("quote.correction_setup", { reason: privateValues[0], stage: privateValues[1] });
    assert.equal(JSON.parse(lines.at(-1)!).reason, undefined);
    assert.equal(JSON.parse(lines.at(-1)!).stage, undefined);
    assertPrivate(lines);
    assert.doesNotMatch(lines.join(""), /SELECT private/);
  } finally { restore(); }
});

test("quotation test diagnostics retain safe outcome and reference without private error contents", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    logEvent("quote.test_failed", { result: "review", supportReference: "12345678-1234-1234-1234-123456789abc",
      error: Object.assign(new Error(privateValues.join(" ")), { code: "42501", ...sensitive }) }, "error");
    const event = JSON.parse(lines[0]);
    assert.equal(event.result, "review");
    assert.equal(event.code, "42501");
    assert.equal(event.supportReference, "12345678-1234-1234-1234-123456789abc");
    assertPrivate(lines);
  } finally { restore(); }
});

test("manual-loss startup diagnostics retain authored repair categories without SQL or customer data", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    logEvent("quote.manual_loss_install", { result: "installed" });
    logEvent("quote.manual_loss_install", { result: "failed",
      error: Object.assign(new Error(privateValues.join(" ")), { code: "LOSS_INSTALL_GUARD_DRIFT", ...sensitive }) }, "warn");
    const events = lines.map(line => JSON.parse(line));
    assert.equal(events[0].result, "installed");
    assert.equal(events[1].code, "LOSS_INSTALL_GUARD_DRIFT");
    logEvent("service.preparation_guard_install", { result: "installed" });
    logEvent("service.preparation_guard_install", { result: "failed",
      error: Object.assign(new Error(privateValues.join(" ")), { code: "SERVICE_PREPARATION_INSTALL_DRIFT", ...sensitive }) }, "warn");
    assert.equal(JSON.parse(lines[2]).result, "installed");
    assert.equal(JSON.parse(lines[3]).code, "SERVICE_PREPARATION_INSTALL_DRIFT");
    assertPrivate(lines);
  } finally { restore(); }
});

test("shutdown and proxy diagnostics allow only authored stages and safe classifications", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    logEvent("server.stopping", { stage: "sigterm" });
    logEvent("server.stopped", { result: "ready" });
    logEvent("auth.proxy_failed", { stage: "proxy-request", status: 502,
      error: Object.assign(new Error(privateValues.join(" ")), { code: "ECONNRESET" }) }, "warn");
    logEvent("auth.proxy_failed", { stage: privateValues[0] });
    logEvent("server.stopping", { stage: privateValues[3] });
    const events = lines.map(line => JSON.parse(line));
    assert.equal(events[0].stage, "sigterm");
    assert.equal(events[1].result, "ready");
    assert.equal(events[2].stage, "proxy-request");
    assert.equal(events[2].code, "ECONNRESET");
    assert.equal(events[3].stage, undefined);
    assert.equal(events[4].stage, undefined);
    assertPrivate(lines);
  } finally {
    restore();
  }
});

test("deletion failures identify only authored guards and never expose SQL context or messages", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    const error = Object.assign(new Error(privateValues.join(" ")), {
      code: "P0001", where: `PL/pgSQL function public.guard_quote_delete() line 4 at RAISE\nSQL statement: ${privateValues.join(" ")}`,
    });
    assert.equal(classifyDeletionDatabaseError(error), "DELETION_DATABASE_GUARD");
    assert.equal(deletionDatabaseGuardName(error), "guard_quote_delete");
    assert.equal(classifyDeletionDatabaseError(Object.assign(new Error(
      "Paid or cancelled quote history and obligations cannot be deleted"), { code: "P0001" })), "DELETION_PROTECTED_HISTORY");
    assert.equal(classifyDeletionDatabaseError(Object.assign(new Error("provider unavailable"), { code: "ECONNRESET" })), undefined);
    assert.equal(deletionDatabaseGuardName(Object.assign(new Error("unknown"), {
      where: "PL/pgSQL function unexpected_private_function() line 1 at RAISE",
    })), undefined);
    logEvent("admin.deletion_failed", { error, stage: "deletion-root", deletionGuard: deletionDatabaseGuardName(error) }, "warn");
    logEvent("admin.deletion_failed", { stage: privateValues[0], deletionGuard: privateValues[3] }, "warn");
    logEvent("http.error", { deletionGuard: "guard_quote_delete" }, "warn");
    const events = lines.map(line => JSON.parse(line));
    assert.equal(events[0].stage, "deletion-root");
    assert.equal(events[0].deletionGuard, "guard_quote_delete");
    assert.equal(events[0].code, "P0001");
    assert.equal(events[1].stage, undefined);
    assert.equal(events[1].deletionGuard, undefined);
    assert.equal(events[2].deletionGuard, undefined);
    for (const value of privateValues) assert.ok(!lines.join("\n").includes(value));
    assert.doesNotMatch(lines.join("\n"), /SQL statement|where|message|unexpected_private_function/);
  } finally { restore(); }
});

test("invitation phase timings preserve safe stages and classifications without payloads", async () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    for (const stage of ["invitation-authorization", "invitation-readiness", "invitation-intent",
      "invitation-delivery", "invitation-outcome", "invitation-provider-verification", "invitation-provider-send"] as const) {
      assert.equal(await measureInvitationPhase(stage, async () => sensitive), sensitive);
    }
    const failure = Object.assign(new Error(privateValues.join(" ")), { code: "ECONNRESET", ...sensitive });
    await assert.rejects(measureInvitationPhase("invitation-provider-send", async () => { throw failure; }),
      error => error === failure);
    logEvent("admin.invitation_phase", { stage: privateValues[3], durationMs: 1, result: "completed" });
    const events = lines.map(line => JSON.parse(line));
    assert.equal(events.length, 9);
    for (const event of events) {
      assert.equal(event.event, "admin.invitation_phase");
      assert.ok(Number.isFinite(event.durationMs) && event.durationMs >= 0);
    }
    assert.deepEqual(events.slice(0, 7).map(event => event.stage), ["invitation-authorization", "invitation-readiness",
      "invitation-intent", "invitation-delivery", "invitation-outcome", "invitation-provider-verification", "invitation-provider-send"]);
    assert.equal(events[7].result, "failed");
    assert.equal(events[7].code, "ECONNRESET");
    assert.equal(events[8].stage, undefined, "untrusted stages are not emitted");
    for (const value of privateValues) assert.ok(!lines.join("\n").includes(value));
  } finally { restore(); }
});

test("quote diagnostics expose authored missing prerequisites, not arbitrary database identifiers", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    logEvent("quote.schema_checked", {
      result: "not-ready", reason: "quote-schema-not-ready", component: "quote_client_intakes",
      missingIdentifiers: ["quote_client_intakes.quote_id", "client_prospects.index.claimable_email",
        "quote_prospects.fk.user_id", ...privateValues],
    }, "error");
    assert.deepEqual(JSON.parse(lines[0]).missingIdentifiers, [
      "quote_client_intakes.quote_id", "client_prospects.index.claimable_email", "quote_prospects.fk.user_id",
    ]);
    assert.equal(JSON.parse(lines[0]).reason, "quote-schema-not-ready");
    assertPrivate(lines);
    for (const path of ["/api/quotes/partial", "/api/quote-access/prepare"]) {
      assert.equal(normalizedRoute({ originalUrl: path + "?email=" + privateValues[3] } as any), path);
    }
    assert.equal(normalizedRoute({ originalUrl: "/api/quotes/" + privateValues[3] } as any), "/[unmatched]");
  } finally { restore(); }
});

test("measurement failures expose readiness separately from permissions without customer input", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    logEvent("quote.persistence_failed", {
      stage: "assisted-save", status: 503, result: "blocked",
      reason: "storage-measurements-unavailable", error: { message: privateValues.join(" ") },
    }, "warn");
    const entry = JSON.parse(lines[0]);
    assert.equal(entry.reason, "storage-measurements-unavailable");
    assert.equal(entry.status, 503);
    assert.equal(entry.stage, "assisted-save");
    assertPrivate(lines);
  } finally { restore(); }
});

test("website collection warnings keep only fixed failure categories", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    for (const reason of ["storage-unavailable", "read-only", "permission-denied", "connection-unavailable", "write-failed",
      "approval-required", "disabled", privateValues[0]])
      logEvent("website.collection_failed", { reason, error: { message: privateValues.join(" ") } }, "warn");
    const reasons = lines.map(line => JSON.parse(line).reason);
    assert.deepEqual(reasons, ["storage-unavailable", "read-only", "permission-denied", "connection-unavailable", "write-failed",
      undefined, undefined, undefined]);
    assertPrivate(lines);
  } finally { restore(); }
});
test("auth diagnostics expose only authored reasons, schema components and bounded error classifications", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    logEvent("auth.schema_checked", {
      result: "not-ready", component: "existing_staff_signup_exemptions",
      reason: "schema-not-ready", missingCount: 2, stage: "schema-readiness",
      missingIdentifiers: ["partner_company_memberships.role", "partner_company_memberships.personnel_id", privateValues[3]],
    }, "error");
    logEvent("auth.identity_failed", {
      stage: "staff-signup",
      error: new Error(privateValues[0], { cause: { code: "42P01", message: privateValues[3], query: sensitive } }),
    }, "error");
    logEvent("auth.access_blocked", {
      component: privateValues[3], reason: privateValues[0],
      result: privateValues[2], accountMode: privateValues[4], stage: privateValues[5],
    }, "error");
    const cyclic: any = { code: privateValues[2], message: privateValues[3] };
    cyclic.cause = cyclic;
    assert.deepEqual(safeErrorMetadata(cyclic), {});
  } finally { restore(); }
  const records = lines.map(line => JSON.parse(line));
  assert.equal(records[0].component, "existing_staff_signup_exemptions");
  assert.equal(records[0].reason, "schema-not-ready");
  assert.equal(records[0].missingCount, 2);
  assert.deepEqual(records[0].missingIdentifiers, ["partner_company_memberships.role", "partner_company_memberships.personnel_id"]);
  assert.equal(records[1].code, "42P01");
  assert.equal(records[1].stage, "staff-signup");
  for (const field of ["component", "reason", "result", "accountMode", "stage"]) {
    assert.equal(records[2][field], undefined);
  }
  assertPrivate(lines);
});

function assertPrivate(lines: string[]) {
  for (const value of privateValues) assert.ok(!lines.join("\n").includes(value), `Leaked synthetic value ${value}`);
}

test("sales attribution failures stay unavailable and expose only safe transaction classifications", async () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    const failure = new Error(privateValues[3], {
      cause: { code: "25001", message: JSON.stringify(sensitive), query: sensitive },
    });
    let unavailable = false;
    const attribution = { mine: ["synthetic-quote"], unknown: [], scope: "all_available_history" };
    const handler = routeHandler("get", "/api/admin/quotes/sales-attribution", {
      getCallerUserId: () => "synthetic-staff",
      getSalesAttribution: async () => { if (unavailable) throw failure; return attribution; },
      logEvent,
      quoteFeatureReadFailure,
    });
    const res = {
      statusCode: 200, body: undefined as any, cache: "",
      set(_header: string, value: string) { this.cache = value; return this; },
      status(value: number) { this.statusCode = value; return this; },
      json(body: unknown) { this.body = body; return this; },
    };
    await handler({}, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.cache, "no-store");
    assert.deepEqual(res.body, attribution);
    unavailable = true;
    await handler({}, res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, "SALES_ATTRIBUTION_UNAVAILABLE");
    assert.equal(res.body.mine, undefined, "failed history reads are never empty sales totals");
    const record = JSON.parse(lines[0]);
    assert.equal(record.event, "quote.read_failed");
    assert.equal(record.code, "25001");
    assert.equal(record.stage, "quote-sales-attribution");
    assert.equal(record.supportReference, res.body.supportReference);
    assert.equal(record.message, undefined);
    assertPrivate(lines);
  } finally { restore(); }
});

// Execute the actual narrow route callback without importing DB, auth, workers,
// or restored fixtures. Dependencies are explicitly synthetic/in-memory.
test("sales results log the original classification and never substitute zero totals", async () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    let fail = true;
    const handler = routeHandler("get", "/api/admin/quotes/my-sales-results", {
      getCallerUserId: () => "synthetic-staff", logEvent,
      getQuoteFunnel: async () => {
        if (fail) throw new Error(privateValues[3], { cause: { code: "42703", query: sensitive } });
        return { salesResults: { confirmed: 3 } };
      },
    });
    const res = { statusCode: 200, body: null as any, set() { return this; },
      status(value: number) { this.statusCode = value; return this; },
      json(value: unknown) { this.body = value; return this; } };
    await handler({}, res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.confirmed, undefined);
    assert.equal(JSON.parse(lines[0]).stage, "sales-results");
    assert.equal(JSON.parse(lines[0]).code, "42703");
    assertPrivate([...lines, JSON.stringify(res.body)]);
    fail = false;
    res.statusCode = 200;
    await handler({}, res);
    assert.deepEqual(res.body, { confirmed: 3 });
  } finally { restore(); }
});

test("branch activation saves normally, validates eligibility and explains genuine database outages without raw errors", async () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    let updated = 0, audited = 0, fail = false;
    const branch = { id: "synthetic-branch", catalogStatus: "official", address: "Synthetic",
      googlePlaceId: "synthetic-place", lat: "1", lng: "1", isActive: false };
    const handler = routeHandler("patch", "/api/admin/ustorage/branches/:id", {
      db: { execute: async () => { throw new Error("no general-connection capability probe"); } }, sql: () => ({}), logEvent,
      getUserId: () => "synthetic-staff",
      storage: {
        getUstorageBranch: async () => branch,
        updateUstorageBranch: async () => { if (fail) throw new Error(privateValues[3], { cause: { code: "25006" } }); updated++; return { ...branch, isActive: true }; },
        logActivity: async () => { audited++; },
      },
    });
    const req = { body: { isActive: true as any }, params: { id: branch.id }, get() {}, ip: "synthetic" };
    const res = { statusCode: 200, body: null as any,
      status(value: number) { this.statusCode = value; return this; },
      json(value: unknown) { this.body = value; return this; } };
    await handler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(updated, 1); assert.equal(audited, 1);
    branch.catalogStatus = "unverified";
    await handler(req, res);
    assert.equal(res.statusCode, 409);
    assert.equal(updated, 1);
    req.body.isActive = "yes";
    await handler(req, res);
    assert.equal(res.statusCode, 400);
    req.body.isActive = true; branch.catalogStatus = "official"; fail = true;
    await handler(req, res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, "BRANCH_UPDATE_UNAVAILABLE");
    assert.match(res.body.message, /not accepting changes/);
    assert.equal(updated, 1); assert.equal(audited, 1);
    assert.equal(JSON.parse(lines.at(-1)!).code, "25006");
    assertPrivate([...lines, JSON.stringify(res.body)]);
  } finally { restore(); }
});

function routeHandler(method: string, path: string, dependencies: Record<string, unknown>) {
  const source = ts.createSourceFile("routes.ts", readFileSync("server/routes.ts", "utf8"), ts.ScriptTarget.Latest, true);
  let handler: string | undefined;
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(source) === "app" && node.expression.name.text === method &&
      ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === path) {
      handler = node.arguments[node.arguments.length - 1].getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(handler, `Missing ${method} ${path}`);
  const js = ts.transpile(`const handler = ${handler};`, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
  return new Function(...Object.keys(dependencies), `${js}; return handler;`)(...Object.values(dependencies));
}

function emailHandler(name: string, dependencies: Record<string, unknown>) {
  const source = ts.createSourceFile("emailService.ts", readFileSync("server/emailService.ts", "utf8"), ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(declaration);
  const text = declaration.getText(source).replace(/^export /, "");
  const js = ts.transpile(text, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
  return new Function(...Object.keys(dependencies), `${js}; return ${name};`)(...Object.values(dependencies));
}

test("legacy console discards strings, payloads, SDK errors, and session records", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    const error = Object.assign(new Error(JSON.stringify(sensitive)), {
      code: "ECONNRESET", status: 503, config: sensitive, response: { data: sensitive },
    });
    console.error("Failure " + privateValues[3], error);
    console.log(sensitive, JSON.stringify(sensitive));
    console.dir(sensitive);
    console.table(sensitive);
    console.trace(privateValues[1]);
    console.assert(false, privateValues[0]);
    console.time(privateValues[2]);
    console.timeEnd(privateValues[2]);
    console.group(privateValues[4]);
    assertPrivate(lines);
    const record = JSON.parse(lines[0]);
    assert.equal(record.level, "error");
    assert.equal(record.code, "ECONNRESET");
    assert.equal(record.providerStatus, 503);
    assert.match(record.source, /^server\/privateLogging.test.ts:\d+$/);
    assert.ok(!("message" in record));
  } finally { restore(); }
});

test("API logs preserve normalized route, status, duration and generated correlation, not bodies or headers", async () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  const app = express();
  app.use(requestLogging);
  app.use(express.json());
  app.post("/api/admin/users/:id", (req, res) => {
    console.error("Provider rejected request", Object.assign(new Error(JSON.stringify(req.body)), { status: 401 }));
    res.status(403).json({ ...sensitive, adminCredentials: privateValues[2] });
  });
  app.get("/api/malformed", (_req, res) => res.json({}));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as any).port;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/users/${privateValues[1]}?token=${privateValues[6]}`, {
      method: "POST", body: JSON.stringify(sensitive), headers: {
        "Content-Type": "application/json", Authorization: privateValues[2],
        Cookie: privateValues[6], "X-Request-ID": privateValues[3],
      },
    });
    assert.equal(response.status, 403);
    assert.deepEqual((await response.json()).customer, sensitive.customer); // Logging doesn't alter the response.
    const request = lines.map(line => JSON.parse(line)).find(record => record.event === "http.request");
    assert.equal(request.method, "POST");
    assert.equal(request.route, "/api/admin/users/:id");
    assert.equal(request.status, 403);
    assert.ok(request.durationMs >= 0);
    assert.match(request.requestId, /^[0-9a-f-]{36}$/);
    assert.equal(request.requestId, response.headers.get("X-Request-ID"));
    const error = lines.map(line => JSON.parse(line)).find(record => record.level === "error");
    assert.equal(error.requestId, request.requestId);
    assert.equal(error.providerStatus, 401);
    await fetch(`http://127.0.0.1:${port}/api/${privateValues[1]}?email=${privateValues[3]}`);
    assert.equal(JSON.parse(lines.at(-1)!).route, "/[unmatched]");
    assertPrivate(lines);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    restore();
  }
});

test("actual forgot-password failure logs no token, reset URL, recipient or subject; audit is retained", async () => {
  const lines: string[] = [];
  const audits: any[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    const handler = routeHandler("post", "/api/auth/forgot-password", {
      storage: {
        getUserByEmail: async () => ({ id: "fixture-user", email: privateValues[3] }),
        getRecentPasswordResetToken: async () => null,
        createPasswordResetToken: async () => {},
        logActivity: async (record: any) => audits.push(record),
      },
      sendPasswordResetEmail: async (email: string, url: string) => {
        assert.equal(email, privateValues[3]);
        assert.match(url, /reset-password\?token=/);
        return false;
      },
      logEvent,
    });
    let body: any;
    await handler({ body: { email: privateValues[3] }, protocol: "https" }, { json: (value: any) => { body = value; } });
    assert.equal(body.success, true);
    assert.equal(audits[0].action, "password_reset.requested");
    assert.equal(audits[0].details.email, privateValues[3]);
    assert.equal(JSON.parse(lines[0]).event, "auth.reset_delivery_failed");
    assertPrivate(lines);
    assert.doesNotMatch(lines.join(""), /https?:|token=|[0-9a-f]{64}/);
  } finally { restore(); }
});

test("actual Places provider failure records status without provider body, query or credentials", async () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    const handler = routeHandler("get", "/api/places/autocomplete", {
      process: { env: { GOOGLE_PLACES_API_KEY: privateValues[2] } },
      fetch: async () => ({
        ok: false, status: 429,
        text: async () => { throw new Error("Provider body must not be read for logging"); },
      }),
      logEvent,
    });
    let status: number | undefined;
    const res = { status: (value: number) => { status = value; return res; }, json: () => {} };
    await handler({ query: { input: privateValues[5] } }, res);
    assert.equal(status, 500);
    assert.equal(JSON.parse(lines[0]).event, "provider.places_failed");
    assert.equal(JSON.parse(lines[0]).providerStatus, 429);
    assertPrivate(lines);
  } finally { restore(); }
});

test("email delivery is blocked in migration mode without exposing reset link or recipient", async () => {
  assert.equal(process.env.MIGRATION_MODE, "true", "Run with MIGRATION_MODE=true");
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    const { sendPasswordResetEmail } = await import("./emailService");
    assert.equal(await sendPasswordResetEmail(privateValues[3], sensitive.resetUrl), false);
    assert.equal(JSON.parse(lines[0]).event, "email.failed");
    assertPrivate(lines);
  } finally { restore(); }
});

test("actual email provider failures omit SDK headers, MIME content, subject and customer data", async () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    const error = Object.assign(new Error(JSON.stringify(sensitive)), {
      status: 401, code: "invalid_api_key",
      config: { headers: sensitive.headers, body: JSON.stringify(sensitive) },
      response: { data: sensitive },
    });
    for (const name of ["sendEmail", "sendEmailWithAttachment"]) {
      const send = emailHandler(name, {
        sendAutomatedSupportEmail: async () => { throw error; },
        applyUStorageGoEmailBrand: (html: string) => html,
        logEvent,
      });
      assert.equal(await send(privateValues[3], privateValues[7], sensitive.resetUrl, {
        filename: privateValues[4], mimeType: "application/pdf", data: privateValues[0],
      }), false);
    }
    assert.deepEqual(lines.map(line => JSON.parse(line).event), ["email.failed", "email.attachment_failed"]);
    for (const line of lines) {
      assert.equal(JSON.parse(line).providerStatus, 401);
      assert.equal(JSON.parse(line).code, "invalid_api_key");
    }
    assertPrivate(lines);
    assert.ok(!lines.join("").includes(Buffer.from(JSON.stringify(sensitive)).toString("base64")));
  } finally { restore(); }
});

test("untrusted error fields and unknown routes fail closed", () => {
  assert.deepEqual(safeErrorMetadata({ name: privateValues[4], code: privateValues[2], status: privateValues[0] }), {});
  assert.deepEqual(safeErrorMetadata({ get name() { throw new Error(privateValues[0]); } }), {});
  assert.equal(normalizedRoute({ path: sensitive.resetUrl } as any), "/[unmatched]");
  assert.equal(normalizedRoute({ originalUrl: `/api/impersonate/current?secret=${privateValues[2]}` } as any), "/api/impersonate/current");
  assert.equal(normalizedRoute({ originalUrl: `/api/auth/user/${privateValues[3]}` } as any), "/[unmatched]");
  assert.equal(normalizedRoute({ baseUrl: "/api", route: { path: "/companies/:id" } } as any), "/api/companies/:id");
  assert.equal(normalizedRoute({ baseUrl: `/api/${privateValues[3]}`, route: { path: "/details" } } as any), "/details");
  assert.equal(normalizedRoute({ route: { path: ["/api/admin/assisted-quotes/drafts/:id", "/api/admin/quotes/assisted/drafts/:id"] },
    originalUrl: `/api/admin/assisted-quotes/drafts/${privateValues[3]}?token=${privateValues[1]}` } as any),
  "/api/admin/assisted-quotes/drafts/:id");
  assert.equal(normalizedRoute({ baseUrl: "/api", route: { path: ["/admin/users/:userId", "/admin/accounts/:userId"] } } as any), "/api/admin/users/:userId");
  assert.equal(normalizedRoute({ route: { path: [] }, originalUrl: `/${privateValues[3]}` } as any), "/[unmatched]");
  assert.equal(normalizedRoute({ route: { path: [privateValues[3]] } } as any), "/[unmatched]");
});

test("draft access failures stay closed and log classifications without exception contents", async () => {
  const source = ts.createSourceFile("routes.ts", readFileSync("server/routes.ts", "utf8"), ts.ScriptTarget.Latest, true);
  let guard = "";
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === "assistedDraftGuard") {
      let value = node.initializer!;
      while (ts.isAsExpression(value)) value = value.expression;
      assert.ok(ts.isArrayLiteralExpression(value));
      guard = value.elements[3].getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(guard);
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    const failure = new Error(privateValues.join(" "), { cause: { code: "42703", query: sensitive } });
    class ControlledDraftError extends Error {}
    const js = ts.transpile(`const handler = ${guard}`, { target: ts.ScriptTarget.ES2022 });
    let deny = true;
    const handler = new Function("assertAssistedDraftAccess", "getCallerUserId", "AssistedDraftError", "logEvent",
      `${js}; return handler`)(async () => { if (deny) throw failure; }, () => "synthetic-actor", ControlledDraftError, logEvent);
    const res = { statusCode: 200, body: null as any,
      status(code: number) { this.statusCode = code; return this; }, json(body: unknown) { this.body = body; return this; } };
    let nextCount = 0;
    await handler({ params: { id: "synthetic-draft" }, session: {} }, res, () => nextCount++);
    assert.equal(nextCount, 0);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, "ASSISTED_DRAFT_ACCESS_UNAVAILABLE");
    assert.equal(JSON.parse(lines[0]).stage, "assisted-access");
    assert.equal(JSON.parse(lines[0]).code, "42703");
    assertPrivate(lines);
    assertPrivate([JSON.stringify(res.body)]);
    deny = false;
    await handler({ params: { id: "synthetic-draft" }, session: {} }, res, () => nextCount++);
    assert.equal(nextCount, 1);
  } finally { restore(); }
});

test("fatal failures exit without Node printing the unsanitized error", () => {
  for (const code of [
    `setTimeout(() => { throw new Error(${JSON.stringify(privateValues.join(" "))}); }, 0)`,
    `Promise.reject(new Error(${JSON.stringify(privateValues.join(" "))}))`,
  ]) {
    const child = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
      `import "./server/loggingBootstrap.ts"; ${code}`], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, MIGRATION_MODE: "true" },
      encoding: "utf8",
    });
    assert.equal(child.status, 1);
    assertPrivate([child.stdout, child.stderr]);
    assert.equal(child.stderr, "");
    assert.equal(JSON.parse(child.stdout).event, "server.start_failed");
  }
});
