import test from "node:test";
import assert from "node:assert/strict";
import { fallbackAncillaryServices } from "@shared/ancillaryServices";
import { translateAncillaryContent } from "./ancillaryTranslation";

test("Spanish authoring produces English service, description and item text without translating identities", async () => {
  const source = { name: "Cuidado frágil", description: "Manejo de 3 cajas", items: [{ id: "stable-id", name: "Caja chica" }] };
  const result = await translateAncillaryContent(source, undefined, async texts => {
    assert.deepEqual(texts, { name: "Cuidado frágil", description: "Manejo de 3 cajas", item0: "Caja chica" });
    return { name: "Fragile care", description: "Handling of 3 boxes", item0: "Small box" };
  });
  assert.deepEqual(result, { name: "Fragile care", description: "Handling of 3 boxes", items: [{ id: "stable-id", name: "Small box" }] });
  assert.equal(source.name, "Cuidado frágil");
});

test("unchanged Spanish reuses existing English: price/order-only edits do not call a provider", async () => {
  const old = { ...fallbackAncillaryServices()[1], description: "Old English description", descriptionEs: "Descripción anterior",
    items: [{ id: "small", name: "Small", nameEs: "Chica", unitPrice: "10.00", active: true }] };
  const source = { name: old.nameEs, description: old.descriptionEs, items: [{ id: "small", name: "Chica" }] };
  const original = structuredClone(old);
  const result = await translateAncillaryContent(source, old, async () => { throw new Error("Provider must not be called"); });
  assert.equal(result.name, old.name);
  assert.equal(result.description, old.description);
  assert.equal(result.items[0].name, "Small");
  assert.deepEqual(old, original, "Existing snapshots/configurations are not mutated");
});

test("only changed Spanish is translated, item order uses stable identities, empty descriptions clear English", async () => {
  const old = { ...fallbackAncillaryServices()[1], description: "Old description", descriptionEs: "Anterior",
    items: [{ id: "small", name: "Small", nameEs: "Chica", unitPrice: null, active: true },
      { id: "large", name: "Large", nameEs: "Grande", unitPrice: null, active: true }] };
  const result = await translateAncillaryContent({ name: old.nameEs, description: "", items: [
    { id: "large", name: "Grande" }, { id: "small", name: "Muy chica" },
  ] }, old, async texts => {
    assert.deepEqual(texts, { item1: "Muy chica" });
    return { item1: "Very small" };
  });
  assert.equal(result.description, "");
  assert.deepEqual(result.items, [{ id: "large", name: "Large" }, { id: "small", name: "Very small" }]);
});

test("invalid, partial, numeric-changing and failed translations reject instead of saving Spanish as fake English", async () => {
  const input = { name: "Caja 3", description: "", items: [] };
  for (const translate of [
    async () => ({}),
    async () => ({ name: "Box 4" }),
    async () => ({ name: "Box 3", unexpected: "text" }),
    async () => ({ name: "" }),
    async () => { throw new Error("Provider unavailable"); },
  ]) await assert.rejects(translateAncillaryContent(input, undefined, translate));
  await assert.rejects(translateAncillaryContent({ ...input, items: [
    { id: "same", name: "Uno" }, { id: "same", name: "Dos" },
  ] }));
});
