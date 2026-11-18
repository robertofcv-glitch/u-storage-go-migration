import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSizeConstraint, fillFromAnchor, fleetLabel, NoSizeValidFleetError, oversizedLines, requireSizeCoverFleet,
  savedSizeConstraint, selectSingleTypeFleet, sizeCoverFleet,
  sizeAwareCandidates, sizeDriverLines, sizeInventoryRows, SIZE_AWARE_METHODOLOGY,
} from "./truckSizeConstraint";
import { SUGGESTED_TRUCK_DIMENSIONS } from "./catalogDimensions";
import { estimateInputs, savedEstimateMetrics } from "./estimateEvidence";

const spec = {
  "0.75 Ton": { kg: 750, m3: 6 }, "1.5 Ton": { kg: 1500, m3: 10 }, "2.5 Ton": { kg: 2500, m3: 16 },
} as const;
type Name = keyof typeof spec;
const trucks = (Object.keys(spec) as Name[]).map(name => ({
  truckTypeId: `t-${name}`, name, nameEs: null, capacityKg: spec[name].kg,
  weightCapacity: spec[name].kg, usableVolume: spec[name].m3 * 0.85,
}));
const rows = (Object.keys(spec) as Name[]).map(name => ({ id: `t-${name}`, name, ...SUGGESTED_TRUCK_DIMENSIONS[name] }));
const categories = [
  { key: "sofas_large", estLengthM: "3.00", estWidthM: "1.00", estHeightM: "0.90", mustStayUpright: false },
  { key: "boxes" },
  { key: "giant", estLengthM: "9.00", estWidthM: "3.00", estHeightM: "3.00", mustStayUpright: false },
];
const byName = (name: Name) => trucks.find(truck => truck.name === name)!;

test("a large sofa rules out 0.75 Ton-only fleets and explains the larger truck", () => {
  const size = buildSizeConstraint(sizeInventoryRows([{ itemName: "Sofá grande", category: "sofas_large", quantity: 1 }]),
    categories, trucks, rows);
  assert.equal(size.active, true);
  assert.equal(size.carries([byName("0.75 Ton"), byName("0.75 Ton")]), false);
  assert.equal(size.carries([byName("0.75 Ton"), byName("1.5 Ton")]), true);
  // 3.0 m sofa: does not fit 2.4 m cargo, fits 3.0 m (1.5 Ton).
  assert.deepEqual(size.anchors().map(anchor => anchor.map(truck => truck.name)), [["1.5 Ton"], ["2.5 Ton"]]);
  const candidates = sizeAwareCandidates([[byName("0.75 Ton")]], size, { volume: 3, weight: 300 },
    [...trucks].sort((a, b) => a.usableVolume - b.usableVolume), [...trucks].sort((a, b) => b.usableVolume - a.usableVolume));
  assert.ok(candidates.length > 0);
  assert.ok(candidates.every(fleet => fleet.some(truck => truck.name !== "0.75 Ton")));
  const evidence = size.explain([byName("1.5 Ton")], [byName("0.75 Ton")])!;
  assert.equal(evidence.methodology, SIZE_AWARE_METHODOLOGY);
  assert.equal(evidence.changedSelection, true);
  assert.deepEqual(sizeDriverLines(evidence), ["Se requiere camión de 1.5 Ton por: Sofá grande (largo)"]);
  assert.deepEqual(evidence.oversized, []);
});

test("small items impose no constraint and produce no evidence", () => {
  const size = buildSizeConstraint(sizeInventoryRows([{ itemName: "Caja", category: "boxes", quantity: 20 }]), categories, trucks, rows);
  assert.equal(size.active, false);
  assert.equal(size.carries([byName("0.75 Ton")]), true);
  assert.equal(size.explain([byName("0.75 Ton")], [byName("0.75 Ton")]), null);
});

test("an item no truck fits falls back to the largest truck and is flagged", () => {
  const size = buildSizeConstraint(sizeInventoryRows([{ itemName: "Escultura", category: "giant", quantity: 1 }]), categories, trucks, rows);
  assert.equal(size.largest?.name, "2.5 Ton");
  assert.equal(size.carries([byName("1.5 Ton")]), false);
  assert.equal(size.carries([byName("2.5 Ton")]), true);
  const evidence = size.explain([byName("2.5 Ton")], [byName("0.75 Ton")])!;
  assert.equal(evidence.oversized.length, 1);
  assert.equal(evidence.oversized[0].fallbackTruck, "2.5 Ton");
  assert.equal(evidence.preliminary, true, "fallback is a price baseline, not transport confirmation");
  assert.match(oversizedLines(evidence)[0], /^Escultura \((ancho|largo), alto\) · 9\.0 × 3\.0 × 3\.0 m · se cotizó con 2\.5 Ton$/);
});

test("staff measurements override the category estimate only when allowed", () => {
  const item = { itemName: "Sofá", category: "sofas_large", quantity: 1, measuredLengthM: "2.20", measuredWidthM: "0.90", measuredHeightM: "0.80" };
  const customer = buildSizeConstraint(sizeInventoryRows([item]), categories, trucks, rows);
  const staff = buildSizeConstraint(sizeInventoryRows([item], true), categories, trucks, rows);
  assert.equal(customer.carries([byName("0.75 Ton")]), false);
  assert.equal(staff.carries([byName("0.75 Ton")]), true);
});

test("single-type recalculation checks weight, usable volume and size together", () => {
  const none = buildSizeConstraint([], categories, trucks, rows);
  // Weight alone would pick 0.75 Ton; 8 m³ needs 1.5 Ton (8.5 usable).
  assert.deepEqual(selectSingleTypeFleet(trucks, { weight: 300, volume: 8 }, none)!.fleet.map(t => t.name), ["1.5 Ton"]);
  // Too much for one truck: largest, counted by the stricter of weight and volume.
  const many = selectSingleTypeFleet(trucks, { weight: 3000, volume: 40 }, none)!;
  assert.deepEqual(many.fleet.map(t => t.name), ["2.5 Ton", "2.5 Ton", "2.5 Ton"]);
  const sofa = buildSizeConstraint(sizeInventoryRows([{ itemName: "Sofá grande", category: "sofas_large" }]), categories, trucks, rows);
  const sized = selectSingleTypeFleet(trucks, { weight: 100, volume: 1 }, sofa)!;
  assert.deepEqual(sized.fleet.map(t => t.name), ["1.5 Ton"]);
  assert.deepEqual(sized.unconstrained.map(t => t.name), ["0.75 Ton"]);
});

// Complementary trucks: a long, low van and a short, tall box truck. A 3.2 m
// ladder fits only the van; a 2.4 m-tall wardrobe fits only the box truck.
const complementary = [
  { truckTypeId: "t-van", name: "Van larga", nameEs: null, capacityKg: 2000, weightCapacity: 2000, usableVolume: 10 },
  { truckTypeId: "t-box", name: "Caja alta", nameEs: null, capacityKg: 1500, weightCapacity: 1500, usableVolume: 9 },
];
const complementaryRows = [
  { id: "t-van", name: "Van larga", cargoLengthM: "3.50", cargoWidthM: "1.80", cargoHeightM: "1.40" },
  { id: "t-box", name: "Caja alta", cargoLengthM: "2.50", cargoWidthM: "1.80", cargoHeightM: "2.60" },
];
const complementaryCategories = [
  { key: "ladder", estLengthM: "3.20", estWidthM: "0.50", estHeightM: "0.20", mustStayUpright: false },
  { key: "tall_wardrobe", estLengthM: "1.00", estWidthM: "0.60", estHeightM: "2.40", mustStayUpright: true },
];

test("items needing complementary trucks get a mixed fleet, never the largest truck alone", () => {
  const size = buildSizeConstraint(sizeInventoryRows([
    { itemName: "Escalera", category: "ladder" }, { itemName: "Ropero alto", category: "tall_wardrobe" },
  ]), complementaryCategories, complementary, complementaryRows);
  assert.equal(size.carries([complementary[0]]), false);
  assert.equal(size.carries([complementary[1]]), false);
  const selection = selectSingleTypeFleet(complementary, { weight: 200, volume: 2 }, size)!;
  assert.deepEqual(selection.fleet.map(t => t.name).sort(), ["Caja alta", "Van larga"]);
  assert.equal(size.carries(selection.fleet), true);
  const evidence = size.explain(selection.fleet, selection.unconstrained);
  assert.deepEqual(evidence?.oversized ?? [], [], "items that fit some truck are never flagged as oversized");
  assert.equal(fleetLabel(selection.fleet).split(" + ").length, 2);
  // Heavy load: the cover is completed for weight/volume and stays size-valid.
  const heavy = selectSingleTypeFleet(complementary, { weight: 5000, volume: 30 }, size)!;
  assert.equal(size.carries(heavy.fleet), true);
  assert.ok(heavy.fleet.reduce((sum, t) => sum + t.weightCapacity, 0) >= 5000);
  assert.ok(heavy.fleet.reduce((sum, t) => sum + t.usableVolume, 0) >= 30);
  const cover = sizeCoverFleet(size, { volume: 2, weight: 200 }, [...complementary].sort((a, b) => a.usableVolume - b.usableVolume))!;
  assert.equal(size.carries(cover), true);
});

test("trucks without volume capacity never carry volume in recalculations", () => {
  const none = buildSizeConstraint([], categories, trucks, rows);
  const noVolume = { ...byName("2.5 Ton"), truckTypeId: "t-novol", name: "Sin volumen", capacityKg: 3000, weightCapacity: 3000, usableVolume: 0 };
  // Weight-cheap but volume-heavy: the volume-less truck cannot be the answer.
  const picked = selectSingleTypeFleet([...trucks, noVolume], { weight: 100, volume: 8 }, none)!;
  assert.deepEqual(picked.fleet.map(t => t.name), ["1.5 Ton"]);
  // Too much for one truck: count copies of the largest truck that has volume.
  const counted = selectSingleTypeFleet([...trucks, noVolume], { weight: 100, volume: 40 }, none)!;
  assert.deepEqual(counted.fleet.map(t => t.name), ["2.5 Ton", "2.5 Ton", "2.5 Ton"]);
  // Only volume-less trucks: explicit failure, not a truck that cannot carry the load.
  assert.equal(selectSingleTypeFleet([noVolume], { weight: 100, volume: 2 }, none), null);
  const sofa = buildSizeConstraint(sizeInventoryRows([{ itemName: "Sofá grande", category: "sofas_large" }]), categories,
    [noVolume], [{ id: "t-novol", name: "Sin volumen", cargoLengthM: "4.00", cargoWidthM: "2.00", cargoHeightM: "2.00" }]);
  assert.equal(selectSingleTypeFleet([noVolume], { weight: 100, volume: 2 }, sofa), null);
});

test("no valid fleet is an explicit failure, not an undersized truck", () => {
  const empty = complementary.map(truck => ({ ...truck, usableVolume: 0, weightCapacity: 0 }));
  const size = buildSizeConstraint(sizeInventoryRows([
    { itemName: "Escalera", category: "ladder" }, { itemName: "Ropero alto", category: "tall_wardrobe" },
  ]), complementaryCategories, empty, complementaryRows);
  assert.equal(sizeCoverFleet(size, { volume: 5, weight: 500 }, empty), null);
  assert.throws(() => requireSizeCoverFleet(size, { volume: 5, weight: 500 }, empty),
    (error: any) => error instanceof NoSizeValidFleetError && error.code === "NO_SIZE_VALID_FLEET");
  assert.equal(selectSingleTypeFleet(empty.map(t => ({ ...t, capacityKg: 1 })), { weight: 500, volume: 5 },
    buildSizeConstraint(sizeInventoryRows([{ itemName: "Escalera", category: "ladder" }, { itemName: "Ropero alto", category: "tall_wardrobe" }]),
      complementaryCategories, empty.map(t => ({ ...t, capacityKg: 1 })), complementaryRows)), null);
});

test("ordinary search limits never suppress a priceable large mixed fleet", () => {
  const size = buildSizeConstraint(sizeInventoryRows([
    { itemName: "Escalera", category: "ladder" }, { itemName: "Ropero alto", category: "tall_wardrobe" },
  ]), complementaryCategories, complementary, complementaryRows);
  const totals = { volume: 5000, weight: 500000 };
  assert.equal(sizeCoverFleet(size, totals, complementary, 200), null);
  const fleet = requireSizeCoverFleet(size, totals, complementary);
  assert.ok(fleet.length > 200);
  assert.ok(size.carries(fleet));
  assert.ok(fleet.reduce((n, truck) => n + truck.usableVolume, 0) >= totals.volume);
  assert.ok(fleet.reduce((n, truck) => n + truck.weightCapacity, 0) >= totals.weight);
});

test("anchor filling covers the remaining load without looping forever", () => {
  const asc = [...trucks].sort((a, b) => a.usableVolume - b.usableVolume);
  assert.deepEqual(fillFromAnchor([byName("1.5 Ton")], byName("2.5 Ton"), { volume: 20, weight: 1000 }, asc)!.map(t => t.name),
    ["1.5 Ton", "2.5 Ton"]);
  const empty = { ...byName("0.75 Ton"), usableVolume: 0, weightCapacity: 0 };
  assert.equal(fillFromAnchor([], empty, { volume: 100, weight: 100 }, [empty]), null);
});

test("saved evidence is read defensively and passes through saved metrics", () => {
  const size = buildSizeConstraint(sizeInventoryRows([{ itemName: "Sofá grande", category: "sofas_large" }]), categories, trucks, rows);
  const evidence = size.explain([byName("1.5 Ton")], [byName("0.75 Ton")]);
  assert.deepEqual(savedSizeConstraint(JSON.parse(JSON.stringify(evidence))), evidence);
  assert.equal(savedSizeConstraint({ version: 1, methodology: "other", drivers: [], oversized: [] }), null);
  assert.equal(savedSizeConstraint({ ...evidence, drivers: [{ truck: 1, items: [] }] }), null);
  assert.deepEqual(savedEstimateMetrics({ truckCount: 1, sizeConstraint: evidence })?.sizeConstraint, evidence);
  assert.equal(savedEstimateMetrics({ truckCount: 1, sizeConstraint: { bogus: true } })?.sizeConstraint, undefined);
});

test("measurements enter estimate inputs only when recorded", () => {
  const quote = { fromAddress: "A", toAddress: "B" };
  const plain = estimateInputs(quote, [{ itemName: "Sofá", quantity: 1, category: "sofas_large", measuredLengthM: null }])!;
  assert.equal(JSON.stringify(plain.inventory).includes("measured"), false);
  const measured = estimateInputs(quote, [{ itemName: "Sofá", quantity: 1, category: "sofas_large", measuredLengthM: "2.20" }])!;
  assert.equal((measured.inventory[0] as any).measuredLengthM, "2.20");
});
