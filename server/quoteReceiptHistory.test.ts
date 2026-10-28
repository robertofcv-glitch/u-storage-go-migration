import assert from "node:assert/strict";
import test from "node:test";
import { readQuoteReceipt, rememberQuoteReceipt } from "../client/src/lib/quoteReceiptHistory";

test("public receipts survive refresh state without carrying private access or leaking between surfaces", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  } });
  const history = {
    state: { existingRouterState: true } as Record<string, unknown>,
    replaceState(next: Record<string, unknown>) { this.state = next; },
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    history, location: { href: "https://example.test/mudanza/reserva" },
  } });
  try {
    assert.equal(readQuoteReceipt("reservation"), "");
    rememberQuoteReceipt("reservation", "RK-SYNTHETIC");
    assert.equal(readQuoteReceipt("reservation"), "RK-SYNTHETIC");
    assert.equal(readQuoteReceipt("embed"), "");
    assert.deepEqual(history.state, {
      existingRouterState: true,
      quoteReceipt: { surface: "reservation", reference: "RK-SYNTHETIC" },
    });
    history.state = {};
    assert.equal(readQuoteReceipt("reservation"), "RK-SYNTHETIC", "refresh fallback keeps the same surface's public reference");
    assert.equal(readQuoteReceipt("public"), "");
    assert.equal(readQuoteReceipt("embed"), "");
    rememberQuoteReceipt("reservation", "");
    assert.equal(readQuoteReceipt("reservation"), "", "explicit restart retires the receipt");
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, "sessionStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
