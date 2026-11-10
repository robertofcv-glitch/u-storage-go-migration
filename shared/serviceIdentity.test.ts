import assert from "node:assert/strict";
import test from "node:test";
import { serviceReference } from "./serviceIdentity";
import { quoteMoveHref, originatingQuoteHref } from "./adminWorkspaces";

test("service references never manufacture quote or UUID fallbacks", () => {
  assert.equal(serviceReference("USG-000042", "en"), "USG-000042");
  assert.equal(serviceReference(null, "es"), "Histórico · sin número de servicio");
  assert.equal(serviceReference(undefined, "en"), "Historical · no service number");
});
test("quote/move reciprocal links preserve Operations, CX and Sales without arbitrary URLs", () => {
  for (const workspace of ["admin-operations", "admin-customer-care"]) {
    assert.equal(quoteMoveHref("move-id", workspace), `/admin/dashboard/services/move-id?workspace=${workspace}`);
    assert.equal(originatingQuoteHref("quote-id", workspace), `/admin/dashboard/quotes/quote-id?workspace=${workspace}`);
  }
  assert.equal(quoteMoveHref("move-id", "admin-sales"),
    "/admin/dashboard/services/move-id?workspace=admin-operations&quoteWorkspace=admin-sales");
  assert.equal(originatingQuoteHref("quote-id", "admin-operations", "admin-sales"),
    "/admin/dashboard/quotes/quote-id?workspace=admin-sales");
  assert.equal(originatingQuoteHref("quote-id", null, "https://example.invalid"),
    "/admin/dashboard/quotes/quote-id?workspace=admin-operations");
});
