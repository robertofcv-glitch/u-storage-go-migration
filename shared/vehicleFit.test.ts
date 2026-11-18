import test from "node:test";
import assert from "node:assert/strict";
import {
  checkItemFitsTruck, buildOversizedItemRequirements, evaluateTruckEligibility, truckFromRow,
  describeFitReason, describeFitNote, evaluateGroupSizeFit, describeSizeBlocker, describeSizeFit, bestSizeFit,
  type FitItem, type FitTruck,
} from "./vehicleFit";
import { SUGGESTED_CATEGORY_DIMENSIONS, SUGGESTED_TRUCK_DIMENSIONS } from "./catalogDimensions";

const truck = (cargo: [number | null, number | null, number | null], door: [number | null, number | null] = [null, null]): FitTruck => ({
  id: "t", name: "T", cargo: { lengthM: cargo[0], widthM: cargo[1], heightM: cargo[2] }, door: { widthM: door[0], heightM: door[1] },
});
const item = (dims: [number | null, number | null, number | null], mustStayUpright = false): FitItem => ({
  label: "Item", dimensions: { lengthM: dims[0], widthM: dims[1], heightM: dims[2] }, mustStayUpright,
});

test("rotation lets a tall item lie down along the cargo length", () => {
  // Wardrobe 1.2 × 0.6 × 2.0 in a 2.4 × 1.6 × 1.5 cargo box: too tall standing, fits lying.
  const result = checkItemFitsTruck(item([1.2, 0.6, 2.0]), truck([2.4, 1.6, 1.5]));
  assert.equal(result.fits, true);
  assert.deepEqual(result.reasons, []);
});

test("upright items keep height vertical under the cargo roof", () => {
  const result = checkItemFitsTruck(item([0.9, 0.8, 1.8], true), truck([2.4, 1.6, 1.5]));
  assert.equal(result.fits, false);
  assert.deepEqual(result.reasons.map(reason => reason.code), ["too_tall"]);
  assert.equal(result.reasons[0].itemM, 1.8);
  assert.equal(result.reasons[0].limitM, 1.5);
  assert.equal(checkItemFitsTruck(item([0.9, 0.8, 1.8], true), truck([3.0, 1.8, 1.9])).fits, true);
});

test("upright items may still swap length and width on the floor", () => {
  // 1.7 long upright TV fits across the length of a 2.4 × 1.6 box (not across 1.6 width).
  assert.equal(checkItemFitsTruck(item([0.2, 1.7, 1.05], true), truck([2.4, 1.6, 1.5])).fits, true);
});

test("too long, too wide and too tall are reported for the closest orientation", () => {
  const long = checkItemFitsTruck(item([3.0, 1.0, 0.9]), truck([2.4, 1.6, 1.5]));
  assert.equal(long.fits, false);
  assert.deepEqual(long.reasons.map(reason => reason.code), ["too_long"]);
  const wide = checkItemFitsTruck(item([2.0, 1.95, 0.35]), truck([2.4, 1.6, 1.5]));
  assert.equal(wide.fits, false);
  assert.deepEqual(wide.reasons.map(reason => reason.code), ["too_wide"]);
  const all = checkItemFitsTruck(item([5, 4, 4]), truck([2.4, 1.6, 1.5]));
  assert.deepEqual(all.reasons.map(reason => reason.code).sort(), ["too_long", "too_tall", "too_wide"]);
});

test("a door smaller than the cargo area limits passage", () => {
  // Fits inside the 3.0 × 1.8 × 1.9 box (lying 1.8 × 0.9 cross-section)...
  const fridge = item([0.9, 0.8, 1.8]);
  assert.equal(checkItemFitsTruck(fridge, truck([3.0, 1.8, 1.9])).fits, true);
  // ...but a 0.7 × 1.5 door cannot pass a 0.8 × 0.9 cross-section.
  const doorLimited = checkItemFitsTruck(fridge, truck([3.0, 1.8, 1.9], [0.7, 1.5]));
  assert.equal(doorLimited.fits, false);
  assert.deepEqual(doorLimited.reasons.map(reason => reason.code), ["does_not_pass_door"]);
  assert.equal(doorLimited.reasons[0].opening?.basis, "door");
  // Upright: height must pass under the door height even when the cargo is tall enough.
  const upright = checkItemFitsTruck(item([0.9, 0.8, 1.8], true), truck([3.0, 1.8, 1.9], [1.7, 1.7]));
  assert.equal(upright.fits, false);
  assert.equal(upright.reasons[0].code, "does_not_pass_door");
  assert.equal(upright.reasons[0].itemM, 1.8);
  assert.equal(upright.reasons[0].limitM, 1.7);
});

test("a partial door size falls back to the cargo dimension for the other side", () => {
  const result = checkItemFitsTruck(item([2.0, 1.2, 0.3]), truck([3.0, 1.8, 1.9], [1.0, null]));
  // Cross-section 0.3 × 1.2 passes a 1.0 wide × 1.9 tall opening (rotated on edge).
  assert.equal(result.fits, true);
  const blocked = checkItemFitsTruck(item([2.0, 1.2, 1.1]), truck([3.0, 1.8, 1.9], [1.0, null]));
  assert.equal(blocked.fits, false);
  assert.deepEqual(blocked.reasons.map(reason => reason.code), ["does_not_pass_door"]);
});

test("without a door size the cargo opening never adds a duplicate reason", () => {
  const result = checkItemFitsTruck(item([3.0, 1.0, 0.9]), truck([2.4, 1.6, 1.5]));
  assert.ok(!result.reasons.some(reason => reason.code === "does_not_pass_door"));
});

test("missing dimensions on either side mean no limit", () => {
  const unknownItem = checkItemFitsTruck(item([null, null, null]), truck([2.4, 1.6, 1.5]));
  assert.equal(unknownItem.fits, true);
  assert.deepEqual(unknownItem.notes, ["item_dimensions_unknown"]);
  const unknownTruck = checkItemFitsTruck(item([5, 5, 5]), truck([null, null, null]));
  assert.equal(unknownTruck.fits, true);
  assert.deepEqual(unknownTruck.notes, ["truck_dimensions_unknown"]);
  // Partial data: only the known dimensions constrain.
  assert.equal(checkItemFitsTruck(item([2.3, null, null]), truck([2.4, 1.6, 1.5])).fits, true);
  assert.equal(checkItemFitsTruck(item([2.5, null, null]), truck([2.4, 1.6, 1.5])).fits, false);
  assert.equal(checkItemFitsTruck(item([5, 1, 1]), truck([null, 1.6, 1.5])).fits, true);
  assert.equal(checkItemFitsTruck(item([1, 1, 1.7], true), truck([2.4, 1.6, null])).fits, true);
});

test("exact boundary dimensions fit", () => {
  assert.equal(checkItemFitsTruck(item([2.4, 1.6, 1.5]), truck([2.4, 1.6, 1.5])).fits, true);
});

test("measured dimensions take priority over category estimates, per dimension", () => {
  const categories = [
    { key: "sofas_large", estLengthM: "3.00", estWidthM: "1.00", estHeightM: "0.90", mustStayUpright: false },
    { key: "appliances_large", estLengthM: "0.90", estWidthM: "0.80", estHeightM: "1.80", mustStayUpright: true },
    { key: "boxes", estLengthM: null, estWidthM: null, estHeightM: null, mustStayUpright: null },
  ];
  const requirements = buildOversizedItemRequirements([
    { itemName: "Sectional", category: "sofas_large", quantity: 1 },
    { itemName: "Compact sofa", category: "sofas_large", quantity: 2, measuredLengthM: "2.10", measuredWidthM: "0.90", measuredHeightM: "0.80" },
    { itemName: "Fridge", category: "appliances_large", measuredHeightM: "1.60" },
    { itemName: "Box", category: "boxes", quantity: 20 },
    { itemName: "Unknown", category: "not-configured" },
    { itemName: "Measured only", category: null, measuredLengthM: "1.5" },
  ], categories);
  assert.deepEqual(requirements.map(requirement => [requirement.label, requirement.basis]), [
    ["Sectional", "category"], ["Compact sofa", "measured"], ["Fridge", "mixed"], ["Measured only", "measured"],
  ]);
  assert.deepEqual(requirements[1].dimensions, { lengthM: 2.1, widthM: 0.9, heightM: 0.8 });
  assert.equal(requirements[1].quantity, 2);
  assert.deepEqual(requirements[2].dimensions, { lengthM: 0.9, widthM: 0.8, heightM: 1.6 });
  assert.equal(requirements[2].mustStayUpright, true);
  assert.equal(requirements[0].rowIndex, 0);
  assert.equal(requirements[3].rowIndex, 5);
});

test("eligible truck types carry every oversized item; reasons explain the rest", () => {
  const trucks = Object.entries(SUGGESTED_TRUCK_DIMENSIONS).map(([name, dims]) => ({ id: name, name, ...dims }));
  const categories = Object.entries(SUGGESTED_CATEGORY_DIMENSIONS).map(([key, dims]) => ({
    key, estLengthM: dims.lengthM, estWidthM: dims.widthM, estHeightM: dims.heightM, mustStayUpright: dims.mustStayUpright,
  }));
  const requirements = buildOversizedItemRequirements([
    { itemName: "Sala seccional", category: "sofas_large" },
    { itemName: "Refrigerador", category: "appliances_large" },
    { itemName: "Caja", category: "boxes" },
  ], categories);
  const result = evaluateTruckEligibility(requirements, trucks);
  assert.equal(result.noTruckFits, false);
  assert.deepEqual(result.eligibleTruckIds, ["1.5 Ton", "2.5 Ton", "3.5 Ton", "5 Ton", "10 Ton"]);
  const small = result.trucks.find(entry => entry.truck.id === "0.75 Ton")!;
  assert.equal(small.eligible, false);
  assert.deepEqual(small.blockers.map(blocker => [blocker.requirement.label, blocker.reasons.map(reason => reason.code)]), [
    ["Sala seccional", ["too_long"]], ["Refrigerador", ["too_tall"]],
  ]);
});

test("no truck fits is reported explicitly", () => {
  const requirements = buildOversizedItemRequirements([{ itemName: "Piano de cola", category: null, measuredLengthM: "9", measuredWidthM: "3.4", measuredHeightM: "3" }], []);
  const result = evaluateTruckEligibility(requirements, [
    { id: "a", name: "A", cargoLengthM: "2.40", cargoWidthM: "1.60", cargoHeightM: "1.50" },
    { id: "b", name: "B", cargoLengthM: "7.20", cargoWidthM: "2.40", cargoHeightM: "2.60" },
  ]);
  assert.equal(result.noTruckFits, true);
  assert.deepEqual(result.eligibleTruckIds, []);
  // An empty truck list is not "no truck fits"; it is no catalog at all.
  assert.equal(evaluateTruckEligibility(requirements, []).noTruckFits, false);
});

test("no oversized items means every truck stays eligible", () => {
  const result = evaluateTruckEligibility([], [{ id: "a", name: "A", cargoLengthM: "2.4", cargoWidthM: "1.6", cargoHeightM: "1.5" }]);
  assert.deepEqual(result.eligibleTruckIds, ["a"]);
});

test("stored rows are read null-safely", () => {
  const parsed = truckFromRow({ id: "x", name: "X", cargoLengthM: "", cargoWidthM: "abc", cargoHeightM: "-1", doorWidthM: undefined, doorHeightM: "0" });
  assert.deepEqual(parsed.cargo, { lengthM: null, widthM: null, heightM: null });
  assert.deepEqual(parsed.door, { widthM: null, heightM: null });
});

test("reasons have plain Spanish and English descriptions", () => {
  const long = checkItemFitsTruck(item([3.0, 1.0, 0.9]), truck([2.4, 1.6, 1.5])).reasons[0];
  assert.equal(describeFitReason(long, "es"), "Demasiado largo (3.0 m > 2.4 m)");
  assert.equal(describeFitReason(long, "en"), "Too long (3.0 m > 2.4 m)");
  const door = checkItemFitsTruck(item([0.9, 0.8, 1.8]), truck([3.0, 1.8, 1.9], [0.7, 1.5])).reasons[0];
  assert.match(describeFitReason(door, "es"), /^No pasa por la puerta \(0\.8 m > 0\.7 m; puerta 0\.7 × 1\.5 m\)$/);
  assert.match(describeFitReason(door, "en"), /^Does not pass the door/);
  const tall = checkItemFitsTruck(item([0.9, 0.8, 1.8], true), truck([2.4, 1.6, 1.5])).reasons[0];
  assert.match(describeFitReason(tall, "es"), /^Demasiado alto/);
  const wide = checkItemFitsTruck(item([2.0, 1.95, 0.35]), truck([2.4, 1.6, 1.5])).reasons[0];
  assert.match(describeFitReason(wide, "en"), /^Too wide/);
  assert.match(describeFitNote("item_dimensions_unknown", "es"), /sin límite/);
  assert.match(describeFitNote("truck_dimensions_unknown", "en"), /no size limit/);
});

test("vehicle groups: one fitting vehicle carries an item, unmeasured vehicles are unconfirmed, misfits name the item", () => {
  const requirements = buildOversizedItemRequirements(
    [{ itemName: "Refrigerador", category: "fridges" }, { itemName: "Sofá", category: "sofas" }],
    [{ key: "fridges", estLengthM: "0.8", estWidthM: "0.7", estHeightM: "1.9", mustStayUpright: true },
      { key: "sofas", estLengthM: "2.2", estWidthM: "0.9", estHeightM: "0.8" }]);
  const low = { id: "low", name: "Low", cargoLengthM: "3.0", cargoWidthM: "1.8", cargoHeightM: "1.5" };
  const tall = { id: "tall", name: "Tall", cargoLengthM: "3.0", cargoWidthM: "1.8", cargoHeightM: "2.2" };
  const short = { id: "short", name: "Short", cargoLengthM: "1.5", cargoWidthM: "1.2", cargoHeightM: "2.2" };
  const unmeasured = { id: "none", name: "None" };
  assert.deepEqual(evaluateGroupSizeFit(requirements, [low]), { state: "not_fit", blockers: [{ label: "Refrigerador", codes: ["too_tall"] }], unconfirmed: [] });
  assert.equal(evaluateGroupSizeFit(requirements, [low, tall]).state, "fit");
  assert.equal(evaluateGroupSizeFit(requirements, [low, short]).state, "fit", "each item may travel in a different vehicle");
  assert.deepEqual(evaluateGroupSizeFit(requirements, [unmeasured]), { state: "unknown", blockers: [], unconfirmed: ["Refrigerador", "Sofá"] });
  assert.deepEqual(evaluateGroupSizeFit(requirements, [null]).state, "unknown", "no truck type is unconfirmed, never a pass");
  const mixed = evaluateGroupSizeFit(requirements, [low, unmeasured]);
  assert.deepEqual(mixed, { state: "unknown", blockers: [], unconfirmed: ["Refrigerador"] });
  assert.equal(evaluateGroupSizeFit([], [low]).state, "fit");
  const blocker = { label: "Refrigerador", codes: ["too_tall" as const, "does_not_pass_door" as const] };
  assert.equal(describeSizeBlocker({ label: "Refrigerador", codes: ["too_tall"] }), "Refrigerador no cabe (alto)");
  assert.equal(describeSizeBlocker(blocker, "en"), "Refrigerador does not fit (height, door)");
  assert.equal(describeSizeFit({ state: "not_fit", blockers: [blocker, { label: "Piano", codes: ["too_long"] }], unconfirmed: [] }),
    "Refrigerador no cabe (alto, puerta); Piano no cabe (largo)");
  assert.equal(bestSizeFit([evaluateGroupSizeFit(requirements, [low]), mixed])?.state, "unknown");
  assert.equal(bestSizeFit([]), null);
});
