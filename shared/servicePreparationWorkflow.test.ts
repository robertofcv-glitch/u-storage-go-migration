import test from "node:test";
import assert from "node:assert/strict";
import { serviceExecutionCommand, serviceCommandPermissions } from "./servicePreparation";
import { SERVICE_LIFECYCLE, canAccessServiceRequest, serviceLifecycleForRecord } from "./serviceLifecycle";
import { PLATFORM_CAPABILITIES as C } from "./platformAdmin";

test("canonical preparation phases and Operations decisions keep explicit capability boundaries", () => {
  assert.equal(SERVICE_LIFECYCLE.find(s => s.key === "preparing")!.es, "Preparación Experiencia del Cliente");
  assert.equal(SERVICE_LIFECYCLE.find(s => s.key === "ready_for_service")!.es, "Lista para servicio");
  assert.equal(serviceLifecycleForRecord({ stage: "operations_preparing" }).stage, "operations_preparing");
  for (const command of ["review_operations", "note_operations", "return_to_cx", "complete_operations"]) {
    assert.deepEqual(serviceCommandPermissions(command), [C.SERVICE_OPERATIONS_PREPARE]);
    const path = `/admin/services/synthetic/commands/${command}`;
    assert.ok(canAccessServiceRequest([C.SERVICE_OPERATIONS_PREPARE], "POST", path));
    assert.ok(canAccessServiceRequest(["*"], "POST", path));
    for (const permission of [C.SERVICE_CX_PREPARE, C.SERVICE_OPERATIONS_EXECUTE, "module:quotes", "module:payments"])
      assert.equal(canAccessServiceRequest([permission], "POST", path), false);
  }
});
test("handoff commands reject forged actors, empty reasons and unrelated command fields", () => {
  const base = { key: "synthetic-handoff-command", expectedVersion: 0 };
  for (const extra of [
    { command: "return_to_cx", unresolvedSections: ["route"], note: " " },
    { command: "return_to_cx", unresolvedSections: [], note: "Access" },
    { command: "return_to_cx", unresolvedSections: ["unknown"], note: "Access" },
    { command: "note_operations", note: "" },
    { command: "complete_operations", operationsReview: { section: "contact", status: "confirmed" } },
    { command: "depart", response: "Forged response" },
    { command: "review_operations", operationsReview: { section: "contact", status: "confirmed", actorId: "forged" } },
  ]) assert.equal(serviceExecutionCommand.safeParse({ ...base, ...extra }).success, false);
  assert.ok(serviceExecutionCommand.safeParse({ ...base, command: "return_to_cx", unresolvedSections: ["route"], note: "Confirm access" }).success);
});
