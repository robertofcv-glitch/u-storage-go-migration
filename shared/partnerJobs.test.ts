import test from "node:test";
import assert from "node:assert/strict";
import { partnerCommandSchema, operationsPartnerCommandSchema, PARTNER_JOB_POLICY, terminalPartnerJob } from "./partnerJobs";
import { serviceLifecycleForRecord, serviceTransitionBlock } from "./serviceLifecycle";
import { partnerProfileAccessRevoked } from "./partnerAccess";

const envelope = { key: "stable-command", expectedCompanyId: "company", expectedAssignmentId: "assignment", expectedVersion: "a".repeat(64) };
test("membership-only access never resurrects an explicitly revoked partner profile", () => {
  assert.equal(partnerProfileAccessRevoked([]), false);
  assert.equal(partnerProfileAccessRevoked([{ role: "client", isActive: true }]), false);
  assert.equal(partnerProfileAccessRevoked([{ role: "mover", isActive: false }]), true);
  assert.equal(partnerProfileAccessRevoked([{ role: "mover", isActive: null }]), true);
  assert.equal(partnerProfileAccessRevoked([{ role: "mover", isActive: false }, { role: "client", isActive: true }]), true);
  assert.equal(partnerProfileAccessRevoked([{ role: "mover", isActive: true }]), false);
  assert.equal(partnerProfileAccessRevoked([{ role: "mover", isActive: false }, { role: "admin", isActive: true }]), false);
});
test("partner commands cannot smuggle stage, money, team ownership or legal mandatory policy", () => {
  const report = { ...envelope, command: "report", kind: "departure", occurredAt: "2026-01-01T12:00:00Z", note: "Actual departure" };
  assert.ok(partnerCommandSchema.safeParse(report).success);
  for (const field of ["toStage", "completedAt", "amount", "paymentEvidence", "operationsApproval", "cxApproval"]) {
    assert.equal(partnerCommandSchema.safeParse({ ...report, [field]: "forged" }).success, false);
  }
  assert.equal(partnerCommandSchema.safeParse({ ...envelope, command: "transition" }).success, false);
  assert.equal(partnerCommandSchema.safeParse({ ...envelope, command: "check", checkKey: "truck", state: "not_applicable", note: " " }).success, false);
  const check = { key: "truck", titleEs: "Unidad", titleEn: "Truck", description: "Review truck",
    applicability: "When assigned", owner: "partner", state: "active" };
  assert.ok(operationsPartnerCommandSchema.safeParse({ ...envelope, command: "configure", checks: [check] }).success);
  for (const changed of [{ ...check, required: true }, { ...check, owner: "operations" }, { ...check, owner: "cx" }]) {
    assert.equal(operationsPartnerCommandSchema.safeParse({ ...envelope, command: "configure", checks: [changed] }).success, false);
  }
  assert.equal(operationsPartnerCommandSchema.safeParse({ ...envelope, command: "configure", checks: [check, check] }).success, false);
  assert.equal(PARTNER_JOB_POLICY.stageAuthority, "report_only");
});
test("canonical labels and terminal compatibility do not enable future progress commands", () => {
  for (const stage of ["preparing", "ready_for_service", "service_performed", "closed"]) {
    assert.equal(serviceLifecycleForRecord({ stage }).stage, stage);
    assert.notEqual(serviceTransitionBlock("confirmed", stage), null);
  }
  assert.equal(serviceLifecycleForRecord({ stage: "unrecognized" }).stage, null);
  assert.equal(serviceLifecycleForRecord({ stage: "team_assigned" }).stage, "preparing");
  for (const stage of ["finished", "cancelled", "closed", "service_performed"]) assert.equal(terminalPartnerJob(stage), true);
  assert.equal(terminalPartnerJob("in_progress"), false);
});
