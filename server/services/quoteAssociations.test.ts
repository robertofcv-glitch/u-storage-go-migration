import test from "node:test";
import assert from "node:assert/strict";
import { loadQuoteAssociations } from "./quoteAssociations";

type AssociationStorage = Parameters<typeof loadQuoteAssociations>[0];

test("quote associations start together and retain their response mapping", async () => {
  const calls: string[] = [];
  const releases: Array<() => void> = [];
  const read = (kind: string, rows: unknown[]) => (id: string) => {
    calls.push(`${kind}:${id}`);
    return new Promise<unknown[]>(resolve => releases.push(() => resolve(rows)));
  };
  const inventory = [{ id: "synthetic-inventory" }];
  const services = [{ id: "synthetic-service" }];
  const addOns = [{ id: "synthetic-addon", quantity: 2 }];
  const database = {
    getInventoryByQuote: read("inventory", inventory),
    getQuoteServices: read("services", services),
    getQuoteAddOns: read("addOns", addOns),
  } as unknown as AssociationStorage;
  const pending = loadQuoteAssociations(database, "synthetic-quote");
  assert.deepEqual(calls, [
    "inventory:synthetic-quote", "services:synthetic-quote", "addOns:synthetic-quote",
  ], "all three reads start before any one finishes");
  releases[2]();
  releases[0]();
  releases[1]();
  const result = await pending;
  assert.equal(result.inventory, inventory);
  assert.equal(result.services, services);
  assert.equal(result.addOns, addOns);
});

test("empty associations remain empty without invented fallback rows", async () => {
  assert.deepEqual(await loadQuoteAssociations({
    getInventoryByQuote: async () => [],
    getQuoteServices: async () => [],
    getQuoteAddOns: async () => [],
  }, "synthetic-empty"), { inventory: [], services: [], addOns: [] });
});

for (const failedRead of ["getInventoryByQuote", "getQuoteServices", "getQuoteAddOns"] as const) {
  test(`failure of ${failedRead} rejects the whole quote read without retry`, async () => {
    const failure = new Error("synthetic read failure");
    let attempts = 0;
    const database = {
      getInventoryByQuote: async () => [],
      getQuoteServices: async () => [],
      getQuoteAddOns: async () => [],
      [failedRead]: async () => { attempts++; throw failure; },
    };
    await assert.rejects(loadQuoteAssociations(database, "synthetic-failure"), error => error === failure);
    assert.equal(attempts, 1);
  });
}
