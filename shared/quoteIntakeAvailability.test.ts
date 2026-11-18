import assert from "node:assert/strict";
import test from "node:test";
import { projectIntakeAvailability, requestedIntakeWindows, type IntakeFleetEvidence } from "./quoteIntakeAvailability";

const quote = { originTimezone: "America/Mexico_City", moveAvailabilityStart: "2027-01-01", moveAvailabilityEnd: "2027-01-03",
  preferredMoveDates: ["2027-01-02"], blockedMoveDates: ["2027-01-03"],
  requiredVehicleVolumeM3: "10", requiredVehicleWeightKg: 500 };
const window = requestedIntakeWindows(quote).windows[0];
const fleet: IntakeFleetEvidence = {
  vehicleId: "private-id", partnerName: "Synthetic mover", vehicleName: "Truck", capacityKg: 3500, capacityM3: 20,
  windows: [{ startsAt: window.startsAt, endsAt: window.endsAt, isAvailable: true, updatedAt: new Date("2026-12-30") }],
  reservations: [], blackouts: [],
};
test("candidate windows honor blocked/preferred days and explicit Mexico City timezone, not full-range coverage", () => {
  const projection = projectIntakeAvailability(quote, [fleet]);
  assert.equal(projection.windows.length, 4);
  assert.equal(projection.windows[0].startsAt, "2027-01-01T14:00:00.000Z");
  assert.equal(projection.windows[0].endsAt, "2027-01-01T19:00:00.000Z");
  assert.equal(projection.windows[2].preferred, true);
  assert.equal(projection.windows[0].candidates[0].availability, "available");
  assert.equal(projection.windows[1].candidates[0].availability, "unknown");
  assert.equal(projection.windows[0].candidates[0].suitability, "suitable");
  assert.equal(projection.windows[0].candidates[0].evidenceUpdatedAt, "2026-12-30T00:00:00.000Z");
  assert.equal(JSON.stringify(projection).includes("private-id"), false);
});
test("unknown, unavailable, insufficient and no matching fleet are distinct", () => {
  assert.equal(projectIntakeAvailability(quote, []).status, "no_matching_results");
  assert.equal(projectIntakeAvailability({}, [fleet]).status, "unknown");
  for (const field of ["reservations", "blackouts"] as const) {
    const result = projectIntakeAvailability(quote, [{ ...fleet, [field]: [{ startsAt: window.startsAt, endsAt: window.endsAt }] }]);
    assert.equal(result.windows[0].candidates[0].availability, "unavailable");
  }
  const unavailable = projectIntakeAvailability(quote, [{ ...fleet, windows: [...fleet.windows, {
    startsAt: new Date(window.startsAt.getTime() + 1000), endsAt: window.endsAt, isAvailable: false,
  }] }]);
  assert.equal(unavailable.windows[0].candidates[0].availability, "unavailable");
  assert.equal(projectIntakeAvailability(quote, [{ ...fleet, capacityKg: 100 }]).windows[0].candidates[0].suitability, "insufficient");
  assert.equal(projectIntakeAvailability(quote, [{ ...fleet, capacityM3: null }]).windows[0].candidates[0].suitability, "unknown");
  assert.equal(projectIntakeAvailability({ ...quote, requiredVehicleVolumeM3: null }, [fleet]).windows[0].candidates[0].suitability, "unknown");
});
test("malformed, incomplete and excessive ranges stay explicit and bounded", () => {
  assert.equal(requestedIntakeWindows({ moveAvailabilityStart: "2027-02-30", moveAvailabilityEnd: "2027-03-02" }).reason, "missing_or_invalid_dates");
  assert.equal(requestedIntakeWindows({ moveAvailabilityStart: "2027-01-01", moveDate: "2027-01-01" }).windows.length, 0);
  assert.equal(requestedIntakeWindows({ originTimezone: "America/Tijuana", moveAvailabilityStart: "2027-01-01", moveAvailabilityEnd: "2028-01-01" }).truncated, true);
  assert.equal(requestedIntakeWindows({ originTimezone: "America/Tijuana", moveDate: "2027-01-01", blockedMoveDates: ["2027-01-01"] }).reason, "all_dates_blocked");
  assert.equal(requestedIntakeWindows({ moveDate: "2027-01-01" }).reason, "city_timezone_review");
  assert.equal(requestedIntakeWindows({ originTimezone: "America/Cancun", moveDate: "2027-01-01" }).windows[0].startsAt.toISOString(), "2027-01-01T13:00:00.000Z");
});
test("oversized items mark too-small vehicles, keep unconfirmed truck dimensions neutral and skip quotes without them", () => {
  const sizeRequirements = [{ rowIndex: 0, label: "Refrigerador", category: "fridges", quantity: 1, basis: "category" as const,
    dimensions: { lengthM: 0.8, widthM: 0.7, heightM: 1.9 }, mustStayUpright: true }];
  const truck = (cargoHeightM: number | null) => ({ id: "type", name: "Type", cargoLengthM: 3, cargoWidthM: 1.8, cargoHeightM });
  const candidate = (row: IntakeFleetEvidence, requirements = sizeRequirements) =>
    projectIntakeAvailability({ ...quote, sizeRequirements: requirements }, [row]).windows[0].candidates[0];
  const small = candidate({ ...fleet, truck: truck(1.5) });
  assert.equal(small.sizeFit, "not_fit");
  assert.equal(small.suitability, "insufficient", "volume and weight alone cannot make a too-small vehicle suitable");
  assert.deepEqual(small.sizeBlockers, [{ label: "Refrigerador", codes: ["too_tall"] }]);
  const tall = candidate({ ...fleet, truck: truck(2.2) });
  assert.equal(tall.sizeFit, "fit");
  assert.equal(tall.suitability, "suitable");
  for (const unknown of [{ ...fleet, truck: null }, { ...fleet, truck: { id: "type", name: "No sizes" } }]) {
    const result = candidate(unknown);
    assert.equal(result.sizeFit, "unknown", "medidas sin confirmar: neither a pass nor a fail");
    assert.equal(result.suitability, "suitable");
  }
  assert.equal(candidate({ ...fleet, truck: truck(1.5) }, []).sizeFit, null);
});
