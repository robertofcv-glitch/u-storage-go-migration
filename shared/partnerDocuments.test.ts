import test from "node:test";
import assert from "node:assert/strict";
import { documentExpiry, PARTNER_DOCUMENT_TEMPLATES } from "./partnerDocuments";
import { canAccessAdminPage } from "./adminPageAccess";
import { capabilityForRoute } from "./adminCapabilities";

test("expiry is independent of review; exact today and 30-day boundaries", () => {
  assert.equal(documentExpiry(null, "2026-10-24"), "none");
  assert.equal(documentExpiry("2026-10-23", "2026-10-24"), "expired");
  assert.equal(documentExpiry("2026-10-24", "2026-10-24"), "expiring");
  assert.equal(documentExpiry("2026-11-23", "2026-10-24"), "expiring");
  assert.equal(documentExpiry("2026-11-24", "2026-10-24"), "current");
});
test("company-management permission protects page, new and compatibility routes", () => {
  for (const permissions of [["module:companies"], ["*"]]) {
    assert.equal(canAccessAdminPage("/admin/dashboard/partner-documents", permissions), true);
  }
  for (const permissions of [[], ["module:quotes"], ["module:users"], ["module:settings"]])
    assert.equal(canAccessAdminPage("/admin/dashboard/partner-documents", permissions), false);
  for (const path of ["/api/admin/document-types", "/api/admin/partner-documents", "/api/admin/documents/id/file", "/api/admin/movers/id/documents"])
    assert.equal(capabilityForRoute(path)?.module, "module:companies");
  assert.equal(PARTNER_DOCUMENT_TEMPLATES.length, 20);
});
