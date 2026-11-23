import assert from "node:assert/strict";
import type { Page } from "playwright";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT, type AdminWorkspaceLayoutItem } from "../../shared/adminWorkspaces";
import { PLATFORM_CAPABILITIES as C } from "../../shared/platformAdmin";

export const sharedServiceFixture = {
  id: "shared-service", stage: "scheduled", customerName: "Synthetic shared customer",
  snapshot: {}, checklist: [{ key: "contact", required: true, completed: false }, { key: "fleet", required: true, completed: false }],
  timeline: [{ id: "same-timeline", type: "service.created", label: "Shared historical timeline" }],
};

export async function checkSharedServices(
  page: Page, origin: string,
  setContext: (permissions: string[], layout: AdminWorkspaceLayoutItem[]) => void,
) {
  const base = "/admin/dashboard/services";
  const layout = DEFAULT_ADMIN_WORKSPACE_LAYOUT.filter(item =>
    item.href !== base || item.workspaceKey === "admin-operations").map(item =>
    item.href === "/admin/dashboard/payments" ? { ...item, workspaceKey: "admin-growth" as const } : item);
  setContext(["*"], layout);
  for (const workspace of ["admin-operations", "admin-customer-care"]) {
    await page.goto(`${origin}${base}?workspace=${workspace}`);
    await page.getByText("Synthetic shared customer", { exact: true }).waitFor();
    await page.getByText("Synthetic shared customer", { exact: true }).click();
    await page.getByRole("tab", { name: /Activity|Actividad/ }).click();
    await page.getByText("Shared historical timeline", { exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, `${base}/shared-service`);
    assert.equal(new URL(page.url()).searchParams.get("workspace"), workspace);
    const label = workspace === "admin-operations" ? /^(Operations|Operaciones)$/ : /^(Customer Care|Atención al cliente)$/;
    assert.equal(await page.locator("aside").getByRole("button", { name: label }).count(), 2, "selector and workspace heading retain origin");
    assert.equal(await page.getByRole("button", { name: /Confirm assigned team|Confirmar equipo asignado/ }).count(), 0, "server-blocked legacy progression is not offered");
    await page.reload();
    await page.getByText("Shared historical timeline", { exact: true }).waitFor();
    await page.getByRole("button", { name: /Back to services|Volver a servicios/ }).click();
    await page.getByText("Synthetic shared customer", { exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("workspace"), workspace);
  }
  await page.goto(origin + `${base}/shared-service?space=activity`);
  await page.getByText("Shared historical timeline", { exact: true }).waitFor();
  await page.locator("aside").getByRole("button", { name: /^(Operations|Operaciones)$/ }).first().waitFor();
  await page.locator("aside").getByRole("button", { name: /^(Operations|Operaciones)$/ }).first().click();
  await page.getByRole("menuitem", { name: /Customer Care|Atención al cliente/ }).click();
  await page.locator("aside").getByRole("link", { name: /^(Services|Servicios)$/ }).click();
  await page.getByText("Synthetic shared customer", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("workspace"), "admin-customer-care", "switching workspaces uses the same route with explicit origin");

  for (const [permissions, expectedDisabled] of [
    [["module:quotes"], true], [[C.SERVICE_OPERATIONS_EXECUTE], false],
    [[C.SERVICE_CX_PREPARE, C.SERVICE_CX_CLOSE], true],
  ] as const) {
    setContext([...permissions], layout);
    await page.goto(`${origin}${base}/shared-service?workspace=admin-customer-care`);
    await page.getByRole("tab", { name: /Stage workspace|Espacio de etapa/ }).waitFor();
    await page.getByTestId("later-readiness-area").locator("summary").click();
    assert.equal(await page.getByRole("button", { name: /Put on hold|Poner en pausa/ }).isDisabled(), true, "reason is mandatory");
    await page.getByLabel(/Reason \(required|Razón \(obligatoria/).fill("Synthetic hold reason");
    assert.equal(await page.getByRole("button", { name: /Put on hold|Poner en pausa/ }).isDisabled(), expectedDisabled);
  }
  setContext(["*"], DEFAULT_ADMIN_WORKSPACE_LAYOUT);
  await page.goto(origin + base);
  await page.evaluate(() => localStorage.setItem("admin-service-stage-presentation", JSON.stringify([
    { key: "confirmed", isFinal: true, isActive: false }, { key: "closed", isFinal: false }, { key: "invented_stage" },
  ])));
  await page.reload();
  await page.locator("aside").getByRole("link", { name: /Service stages|Etapas del servicio/ }).click();
  for (const key of ["confirmed", "preparing", "ready_for_service", "en_route", "in_progress", "service_performed", "closed"])
    await page.getByTestId(`service-stage-row-${key}`).waitFor();
  assert.equal(await page.getByTestId("service-stage-row-invented_stage").count(), 0);
  assert.equal(await page.getByTestId("service-stage-row-confirmed").getByText("Final", { exact: true }).count(), 0);
  assert.equal(await page.getByTestId("service-stage-row-closed").getByText("Final", { exact: true }).count(), 1);
}
