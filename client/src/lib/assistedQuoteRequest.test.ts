import assert from "node:assert/strict";
import test from "node:test";
import { assistedCompletionMessage } from "./assistedQuoteRequest";

test("known submission rejections identify fields/access/conflicts instead of claiming an uncertain send", () => {
  for (const es of [true, false]) {
    const invalid = assistedCompletionMessage({ status: 422, fields: ["fromAddress", "inventoryItems.0.quantity", "unsafe.raw.detail"] }, es);
    assert.equal(invalid.uncertain, false);
    assert.match(invalid.message, es ? /origen.*inventario/ : /pickup address.*inventory/);
    assert.doesNotMatch(invalid.message, /unsafe|uncertain|confirmar el envío/);
    assert.match(assistedCompletionMessage({ status: 403 }, es).message, es ? /acceso a Ventas/ : /access Sales/);
    assert.match(assistedCompletionMessage({ status: 409 }, es).message, es ? /misma cotización/ : /same quote/);
    assert.match(assistedCompletionMessage({ status: 429 }, es).message, es ? /demasiadas/ : /Too many/);
    for (const error of [new TypeError("network"), { status: 408 }, { status: 503 }])
      assert.equal(assistedCompletionMessage(error, es).uncertain, true);
  }
});
