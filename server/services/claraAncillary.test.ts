import test from "node:test";
import assert from "node:assert/strict";
import { fallbackAncillaryServices } from "@shared/ancillaryServices";
import { applyClaraAncillaryChanges, customerAncillaryChoices } from "@shared/claraAncillary";
import { claraAncillaryPrompt, loadClaraAncillary, validateClaraAncillaryChanges } from "./claraAncillary";
import { loadClaraContext } from "./claraContext";
import { isClaraResponse } from "../aiContracts";

const service = { ...fallbackAncillaryServices()[1], pricingMode: "catalog" as const, fixedAmount: null,
  items: [{ id: "small", name: "Small box", nameEs: "Caja chica", unitPrice: "10.00", active: true }] };
const catalog = { status: "ready" as const, services: [service] };
const empty = { ids: [], quantities: {} };
for (const language of ["es", "en"]) {
  const select = language === "es" ? "Sí, agrega dos cajas chicas" : "Yes, add two small boxes";
  const remove = language === "es" ? "Quita las cajas" : "Remove the boxes";
  test(`${language}: acceptance, correction, idempotence, removal and late/manual changes`, () => {
    const change = { serviceId: service.id, action: "select", consent: select, itemQuantities: { small: 2 } };
    const changes = validateClaraAncillaryChanges([change], select, empty, catalog);
    const selected = applyClaraAncillaryChanges(empty, empty, changes);
    assert.deepEqual(selected, { ids: [service.id], quantities: { [service.id]: { small: 2 } } });
    assert.deepEqual(applyClaraAncillaryChanges(selected, selected, changes), selected);
    const correction = language === "es" ? "Cambia a 3 cajas chicas" : "Change to 3 small boxes";
    const corrected = applyClaraAncillaryChanges(selected, selected, validateClaraAncillaryChanges([
      { ...change, consent: correction, itemQuantities: { small: 3 } },
    ], correction, selected, catalog));
    assert.equal(corrected.quantities[service.id].small, 3);
    const removals = validateClaraAncillaryChanges([{ serviceId: service.id, action: "remove", consent: remove }],
      remove, selected, { status: "unavailable", services: [], selectedReferences: [service] });
    assert.deepEqual(applyClaraAncillaryChanges(selected, selected, removals), empty);
    assert.deepEqual(applyClaraAncillaryChanges(empty, selected, changes), empty, "late reply cannot restore manual removal");
    assert.deepEqual(applyClaraAncillaryChanges(corrected, selected, changes), corrected, "late reply cannot overwrite manual quantity");
    assert.deepEqual(applyClaraAncillaryChanges({ ...empty, revision: 2 }, { ...empty, revision: 0 }, changes),
      { ...empty, revision: 2 }, "manual select-then-remove retires even an identical older snapshot");
  });
  test(`${language}: questions, decline and mentions cannot become acceptance`, () => {
    for (const message of language === "es" ? ["¿Cuánto cuestan las cajas?", "No agrega cajas", "Tengo cajas", "Tal vez quiero cajas"]
      : ["How much are boxes?", "Do not add boxes", "I have boxes", "Maybe I want boxes"]) {
      assert.throws(() => validateClaraAncillaryChanges([{ serviceId: service.id, action: "select", consent: message }], message, empty, catalog));
      assert.deepEqual(validateClaraAncillaryChanges([], message, empty, catalog), []);
    }
    assert.throws(() => validateClaraAncillaryChanges([{ serviceId: service.id, action: "select", consent: "add" }],
      "Do not add boxes", empty, catalog), "cannot cherry-pick evidence out of a decline");
  });
  test(`${language}: unavailable, invented identities and invalid quantities are rejected without fabricating details`, () => {
    const change = { serviceId: service.id, action: "select", consent: select };
    for (const services of [[], [{ ...service, items: [{ ...service.items[0], active: false }] }]]) {
      assert.throws(() => validateClaraAncillaryChanges([{ ...change, itemQuantities: { small: 2 } }], select, empty, { status: "ready", services }));
    }
    for (const itemQuantities of [{ invented: 2 }, { small: 0 }, { small: -1 }, { small: 1.5 }, { small: 10000 }, { small: 5 }])
      assert.throws(() => validateClaraAncillaryChanges([{ ...change, itemQuantities }], select, empty, catalog));
    assert.throws(() => validateClaraAncillaryChanges([{ ...change, serviceId: "invented" }], select, empty, catalog));
    const incomplete = applyClaraAncillaryChanges(empty, empty, validateClaraAncillaryChanges([change], select, empty, catalog));
    assert.deepEqual(incomplete, { ids: [service.id], quantities: {} });
    const affirmation = language === "es" ? "Sí" : "Yes";
    const offered = language === "es" ? "¿Quieres agregar 2 Caja chica?" : "Would you like to add 2 Small box?";
    assert.equal(validateClaraAncillaryChanges([{ ...change, consent: affirmation, itemQuantities: { small: 2 } }],
      affirmation, empty, catalog, offered)[0].itemQuantities?.small, 2);
    assert.throws(() => validateClaraAncillaryChanges([{ ...change, consent: affirmation }],
      affirmation, empty, catalog, "Is your inventory complete?"));
    for (const status of ["ready", "unavailable"] as const) {
      const prompt = claraAncillaryPrompt({ status, services: [] }, empty);
      assert.match(prompt, /do not pitch any extras/);
      assert.match(prompt, /AUTHORITATIVE OVERRIDE/);
      assert.match(prompt, /base estimate entirely separate/);
    }
  });
}
for (const language of ["es", "en"]) {
  test(`${language}: consent cannot select another service or swap quantities between items`, () => {
    const insurance = { ...fallbackAncillaryServices()[0], pricingMode: "fixed" as const, fixedAmount: "20.00" };
    const boxes = { ...service, items: [
      { ...service.items[0], name: "Small", nameEs: "Chica" },
      { ...service.items[0], id: "large", name: "Large", nameEs: "Grande" },
    ] };
    const current = { status: "ready" as const, services: [insurance, boxes] };
    const message = language === "es" ? "Sí agrega seguro adicional" : "Yes add additional insurance";
    assert.throws(() => validateClaraAncillaryChanges([{ serviceId: boxes.id, action: "select", consent: message }], message, empty, current));
    const mention = language === "es" ? "Agrega seguro adicional. Tengo cajas" : "Add additional insurance. I have boxes";
    assert.throws(() => validateClaraAncillaryChanges([{ serviceId: boxes.id, action: "select", consent: mention }], mention, empty, current));
    assert.equal(validateClaraAncillaryChanges([{ serviceId: insurance.id, action: "select", consent: message }], message, empty, current)[0].serviceId, insurance.id);
    const quantityMessage = language === "es" ? "Agrega 2 chicas y 3 grandes" : "Add 2 small and 3 large";
    const change = { serviceId: boxes.id, action: "select", consent: quantityMessage };
    assert.throws(() => validateClaraAncillaryChanges([{ ...change, itemQuantities: { small: 3, large: 2 } }], quantityMessage, empty, current));
    const commaMessage = language === "es" ? "Agrega 2 chicas, 3 grandes" : "Add 2 small, 3 large";
    assert.throws(() => validateClaraAncillaryChanges([{ ...change, consent: commaMessage, itemQuantities: { small: 3, large: 3 } }],
      commaMessage, empty, current), "the next item's quantity cannot be read backwards as this item's quantity");
    assert.deepEqual(validateClaraAncillaryChanges([{ ...change, itemQuantities: { small: 2, large: 3 } }], quantityMessage, empty, current)[0].itemQuantities, { small: 2, large: 3 });
    const affirmation = language === "es" ? "Sí" : "Yes";
    const bareChange = { serviceId: boxes.id, action: "select", consent: affirmation, itemQuantities: { small: 2 } };
    const ambiguous = language === "es" ? "¿Quieres seguro adicional o 2 chicas?" : "Would you like additional insurance or 2 small?";
    assert.throws(() => validateClaraAncillaryChanges([bareChange], affirmation, empty, current, ambiguous));
    for (const separateOffers of language === "es"
      ? ["¿Quieres cajas. Quieres seguro adicional?", "¿Quieres cajas? ¿Quieres seguro adicional?"]
      : ["Would you like boxes. Would you like additional insurance?", "Would you like boxes? Would you like additional insurance?"]) {
      for (const proposed of [boxes, insurance]) {
        assert.throws(() => validateClaraAncillaryChanges([{ serviceId: proposed.id, action: "select", consent: affirmation }],
          affirmation, empty, current, separateOffers));
      }
    }
    const unrelated = language === "es" ? "Cajas. ¿Tu inventario está completo?" : "Boxes. Is your inventory complete?";
    assert.throws(() => validateClaraAncillaryChanges([bareChange], affirmation, empty, current, unrelated));
  });
}
test("eligible current catalog only, configured order, currency and explicit failure without fallback", async () => {
  const active = { ...service, id: "custom", name: "Configured name", nameEs: "Nombre configurado", sortOrder: 0 };
  const addOns = [service, active, { ...service, id: "inactive", active: false }, { ...service, id: "internal", customerVisible: false },
    { ...service, id: "retired", retired: true }, { ...service, id: "unpriced", pricingMode: "review" as const },
    { ...service, id: "usd", currency: "USD" as const }];
  assert.deepEqual(customerAncillaryChoices({ ready: true, addOns }, "MXN").map(s => s.id), ["custom", service.id]);
  assert.deepEqual(customerAncillaryChoices({ ready: false, addOns }), []);
  assert.deepEqual(await loadClaraAncillary(async () => { throw new Error("Private database failure"); }, "MXN"),
    { status: "unavailable", services: [] });
  let current = addOns;
  const read = () => Promise.resolve({ ready: true, addOns: current });
  assert.equal((await loadClaraAncillary(read, "MXN")).services.length, 2);
  current = [];
  assert.deepEqual(await loadClaraAncillary(read, "MXN"), { status: "ready", services: [] });
  const context = await loadClaraContext({
    getResolvedPricing: async () => ({ truckPricing: [] } as any), getActiveAiPricingPrompt: async () => undefined,
    getInventoryCategories: async () => [], getInventoryRooms: async () => [], getTruckTypes: async () => [], getCatalogItems: async () => [],
  }, undefined, undefined, async () => { throw new Error("catalog offline"); });
  assert.deepEqual(context.catalogItems, []);
  assert.equal(context.ancillary.status, "unavailable", "optional catalog outage does not block inventory");
  assert.equal(isClaraResponse({ message: "ok", ancillaryChanges: [{ serviceId: service.id, action: "select", consent: "yes", itemQuantities: { small: -1 } }] }), false);
});
