import test from "node:test";
import assert from "node:assert/strict";
import { canAccessAdminPage, canSeeAdminLink } from "./adminPageAccess";
import { PLATFORM_CAPABILITIES as C, PLATFORM_ROLE_PERMISSIONS, permissionsForPlatformRoles, validatePlatformRoleModules } from "./platformAdmin";
import { canAccessServiceRequest, serviceLifecycleForRecord, serviceTransitionBlock, serviceVisibleFilter, SERVICE_LIFECYCLE, SERVICE_TIMING_CONTRACT } from "./serviceLifecycle";

test("service capabilities are editable, read-compatible and action-specific", () => {
  const ops = permissionsForPlatformRoles(["operations"]);
  const cx = permissionsForPlatformRoles(["customer_service"]);
  const both = permissionsForPlatformRoles(["operations", "customer_service"]);
  for (const permissions of [ops, cx, both, ["*"], ["module:quotes"], [C.SERVICE_READ]]) {
    assert.equal(canAccessAdminPage("/admin/dashboard/services/one", permissions), true);
    assert.equal(canSeeAdminLink({ permission: C.SERVICE_READ }, permissions), true);
    assert.equal(canAccessServiceRequest(permissions, "GET", "/admin/services/one/timeline"), true);
  }
  assert.equal(canAccessAdminPage("/admin/dashboard/services", []), false);
  assert.equal(canAccessServiceRequest(["module:quotes"], "POST", "/admin/services/one/transition"), false);
  assert.equal(canAccessServiceRequest(["module:quotes"], "PATCH", "/admin/services/one/checklist/fleet"), false);
  assert.equal(canAccessServiceRequest(ops, "PATCH", "/admin/services/one/checklist/fleet"), true);
  assert.equal(canAccessServiceRequest(ops, "PATCH", "/admin/services/one/checklist/contact"), false);
  assert.equal(canAccessServiceRequest(cx, "PATCH", "/admin/services/one/checklist/contact"), true);
  assert.equal(canAccessServiceRequest(cx, "POST", "/admin/services/one/transition"), false);
  assert.equal(canAccessServiceRequest(both, "PATCH", "/admin/services/one/checklist/contact"), true);
  assert.equal(canAccessServiceRequest(both, "PATCH", "/admin/services/one/checklist/fleet"), true);
  for (const permissions of [ops, cx, ["module:quotes"], [C.SERVICE_CX_CLOSE]]) {
    assert.equal(canAccessServiceRequest(permissions, "POST", "/admin/services/one/collection/refund"), false);
  }
  assert.equal(canAccessServiceRequest(["module:payments"], "POST", "/admin/services/one/collection/refund"), true);
  assert.equal(canAccessServiceRequest(["*"], "POST", "/admin/services/one/checklist/nonexistent"), false);
  assert.equal(validatePlatformRoleModules([C.SERVICE_CX_PREPARE, C.SERVICE_CX_CLOSE]).valid, true);
  assert.ok(!PLATFORM_ROLE_PERMISSIONS.operations.includes(C.SERVICE_CX_CLOSE));
});

test("legacy read projections preserve evidence gaps and terminality", () => {
  for (const raw of ["scheduled", "team_assigned", "finished", "completed"]) {
    const view = serviceLifecycleForRecord({ stage: raw });
    assert.equal(view.rawStage, raw);
    assert.equal(view.operationsApproval, null);
    assert.equal(view.cxApproval, null);
    assert.equal(view.cxClosure, null);
    assert.equal(view.physicalCompletionEvidence, null);
    assert.equal(view.stage, ["finished", "completed"].includes(raw) ? "service_performed" : "preparing");
    assert.notEqual(view.stage, "closed");
  }
  assert.equal(serviceLifecycleForRecord({ stage: "unknown" }).stage, null);
  assert.equal(serviceLifecycleForRecord({ stage: "finished", finishedAt: "evidence" }).physicalCompletionEvidence, "evidence");
  assert.ok(serviceTransitionBlock("team_assigned", "en_route"));
  assert.ok(serviceTransitionBlock("in_progress", "finished"));
  assert.ok(serviceTransitionBlock("finished", "confirmed"));
  assert.ok(serviceTransitionBlock("on_hold", "nonsense"));
  assert.ok(serviceTransitionBlock("confirmed", "on_hold"));
  assert.equal(serviceTransitionBlock("on_hold", "confirmed"), null);
  assert.deepEqual(SERVICE_TIMING_CONTRACT, { preparationDays: 7, amberHours: 48, redHours: 24 });
});

test("retired and unknown values are compatibility data, never active destinations", () => {
  for (const raw of ["on_hold", "exception", "retained_custom_stage", "toString", "__proto__", "constructor", ""]) {
    const record = { stage: raw, finishedAt: null, completedAt: null };
    const before = structuredClone(record);
    const view = serviceLifecycleForRecord(record);
    assert.deepEqual(record, before);
    assert.equal(view.stage, null);
    assert.equal(view.rawStage, raw);
    assert.equal(view.compatibility, "compatibility_only");
    assert.equal(view.retiredPaused, ["on_hold", "exception"].includes(raw));
    for (const target of ["on_hold", "exception", "hold"]) assert.ok(serviceTransitionBlock(raw, target));
    assert.equal(serviceTransitionBlock(raw, "confirmed") === null, ["on_hold", "exception"].includes(raw));
  }
  assert.ok(!SERVICE_LIFECYCLE.some(item => ["on_hold", "exception", "unknown", "unclassified"].includes(item.key)));
  for (const key of ["on_hold", "exception", "unknown", "unclassified", "historical"])
    assert.equal(serviceVisibleFilter(key), "all");
});

test("one visible completion destination preserves raw evidence and cannot reopen terminals", () => {
  assert.equal(SERVICE_LIFECYCLE.filter(s => s.key === "service_performed").length, 1);
  assert.ok(!SERVICE_LIFECYCLE.some(s => String(s.key) === "closed"));
  for (const stage of ["service_performed", "closed", "finished", "completed", "post_service", "cancelled"]) {
    const record = { stage, finishedAt: null, completedAt: null };
    const before = structuredClone(record);
    const view = serviceLifecycleForRecord(record);
    assert.deepEqual(record, before, "read grouping does not mutate stored data");
    assert.equal(view.rawStage, stage);
    assert.equal(view.stage, stage === "cancelled" ? "cancelled" : "service_performed");
    assert.equal(serviceVisibleFilter(stage), view.stage);
    assert.equal(view.physicalCompletionEvidence, null);
    assert.equal(view.cxClosure, null);
    for (const target of SERVICE_LIFECYCLE) assert.ok(serviceTransitionBlock(stage, target.key));
  }
});

test("service inventory proposals and previews reuse preparation capabilities, not commercial or finance access", () => {
  for (const action of ["chat", "estimate"]) {
    const path = `/admin/services/one/inventory/${action}`;
    for (const permissions of [[C.SERVICE_CX_PREPARE], [C.SERVICE_OPERATIONS_PREPARE], ["*"]])
      assert.equal(canAccessServiceRequest(permissions, "POST", path), true);
    for (const permissions of [[], ["module:quotes"], ["module:payments"], [C.SERVICE_READ], [C.SERVICE_CX_CLOSE]])
      assert.equal(canAccessServiceRequest(permissions, "POST", path), false);
  }
});
