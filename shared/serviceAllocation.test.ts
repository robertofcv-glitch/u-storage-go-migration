import assert from "node:assert/strict";
import test from "node:test";
import { rosterEntries, rosterShapeIssues, personnelPreferences, allocationCommand, sameRosterSlots } from "./serviceAllocation";

test("multi-vehicle service functions count individuals once and cover every driver seat", () => {
  const roster = [
    { crewId: "dual", vehicleId: "van-a", function: "driver" as const },
    { crewId: "driver-b", vehicleId: "van-b", function: "driver" as const },
    { crewId: "helper", vehicleId: "van-a", function: "helper" as const },
  ];
  assert.deepEqual(rosterShapeIssues(roster, ["van-a", "van-b"], 3), []);
  assert.ok(rosterShapeIssues(roster, ["van-a", "van-b"], 4).includes("insufficient_distinct_personnel"));
  assert.ok(rosterShapeIssues(roster.slice(1), ["van-a", "van-b"], 1).includes("driver_required:van-a"));
  assert.equal(rosterEntries.safeParse([...roster, { ...roster[0], vehicleId: "van-b", function: "helper" }]).success, false);
  assert.ok(rosterShapeIssues([{ ...roster[0], vehicleId: "foreign" }], ["van-a"], 1).includes("personnel_vehicle_not_validated"));
});
test("automatic rechecking is confined to the same vehicle/function slots and headcount", () => {
  const driver = { crewId: "original", vehicleId: "van", function: "driver" as const };
  assert.equal(sameRosterSlots([driver], [{ ...driver, crewId: "replacement" }]), true);
  assert.equal(sameRosterSlots([driver], [driver, { crewId: "extra", vehicleId: "van", function: "helper" }]), false);
  assert.equal(sameRosterSlots([driver], [{ ...driver, function: "helper" }]), false);
  assert.equal(sameRosterSlots([driver], [{ ...driver, vehicleId: "new-van" }]), false);
});
test("preference and command schemas never accept permission or credential authority", () => {
  const preference = { expectedCompanyId: "company", expectedVersion: 0, habitualVehicleId: null, capabilities: ["driver", "helper"] };
  assert.equal(personnelPreferences.safeParse(preference).success, true);
  for (const field of ["role", "approved", "userId", "isAdmin"])
    assert.equal(personnelPreferences.safeParse({ ...preference, [field]: true }).success, false);
  assert.equal(allocationCommand.safeParse({ command: "confirm", key: "command-1", expectedVersion: 0, reason: "Reviewed",
    approved: true }).success, false);
});
