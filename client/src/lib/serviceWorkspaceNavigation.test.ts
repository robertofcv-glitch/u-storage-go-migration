import test from "node:test";
import assert from "node:assert/strict";
import { buildServiceReturnUrl, safeServiceReturnUrl } from "./serviceWorkspaceNavigation";

test("service returns preserve supported filters and the exact originating workspace", () => {
  const value = buildServiceReturnUrl("?workspace=admin-customer-care&search=Ana&stage=unknown&view=board&assignment=unassigned&alerts=true&quoteWorkspace=admin-sales&returnTo=https://example.test");
  const url = new URL(value, "https://fixture.invalid");
  assert.equal(url.pathname, "/admin/dashboard/services");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    workspace: "admin-customer-care", quoteWorkspace: "admin-sales", search: "Ana",
    stage: "unknown", view: "board", assignment: "unassigned", alerts: "true",
  });
  assert.equal(safeServiceReturnUrl(value, "admin-operations"), value);
});

test("service returns reject external, nested and unsupported destinations", () => {
  for (const value of ["https://example.test/admin/dashboard/services", "//example.test/admin/dashboard/services",
    "/admin/dashboard/quotes", "/admin/dashboard/services/another", "javascript:alert(1)"])
    assert.equal(safeServiceReturnUrl(value, "admin-customer-care"), "/admin/dashboard/services?workspace=admin-customer-care");
  assert.equal(buildServiceReturnUrl("?workspace=admin-system&stage=not_a_stage&view=drag&alerts=yes"), "/admin/dashboard/services");
  assert.equal(new URL(buildServiceReturnUrl(`?search=${"x".repeat(500)}`), "https://fixture.invalid").searchParams.get("search")?.length, 200);
});

test("old completed filters return to the unified destination without dropping other choices", () => {
  for (const stage of ["closed", "finished", "completed", "post_service"]) {
    const result = buildServiceReturnUrl(`?stage=${stage}&workspace=admin-customer-care&view=board&search=Ana&alerts=true`);
    const params = new URL(result, "https://fixture.invalid").searchParams;
    assert.equal(params.get("stage"), "service_performed");
    assert.equal(params.get("workspace"), "admin-customer-care");
    assert.equal(params.get("view"), "board");
    assert.equal(params.get("search"), "Ana");
    assert.equal(params.get("alerts"), "true");
  }
  assert.equal(buildServiceReturnUrl(""), "/admin/dashboard/services");
});
test("survey substatus survives service details and rejects unsupported values", () => {
  const url = buildServiceReturnUrl("?workspace=admin-customer-care&stage=service_performed&survey=unrated&view=board");
  assert.equal(new URL(url, "https://fixture.invalid").searchParams.get("survey"), "unrated");
  assert.equal(safeServiceReturnUrl(url), url);
  assert.equal(buildServiceReturnUrl("?survey=invented"), "/admin/dashboard/services");
});
