import assert from "node:assert/strict";
import type { Page } from "playwright";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT, type AdminWorkspaceLayoutItem } from "../../shared/adminWorkspaces";
import type { AncillaryService } from "../../shared/ancillaryServices";

// Run against the production-compiled App, real admin guards, shell and editor.
export async function checkAncillaryFinancePage(
  page: Page, origin: string, items: AncillaryService[], writes: any[], counts: Record<string, number>,
  configure: (permissions: string[], layout: AdminWorkspaceLayoutItem[]) => void,
) {
  const base = "/admin/dashboard";
  const catalogPath = base + "/ancillary-services";
  const oldLayout = DEFAULT_ADMIN_WORKSPACE_LAYOUT.filter(item => item.href !== catalogPath)
    .map(item => item.workspaceKey === "admin-system" ? { ...item, position: 1 - item.position } : item);
  for (const permissions of [["*"], ["module:settings"], ["module:payments"]]) {
    configure(permissions, oldLayout);
    const previousReads = counts["/api/admin/addons"] || 0;
    await page.goto(origin + catalogPath);
    if (permissions.includes("module:payments")) {
      await page.getByRole("alert").filter({ hasText: /Access denied/ }).waitFor();
      assert.equal(counts["/api/admin/addons"] || 0, previousReads, "payment-only direct access never mounts the catalog");
      await page.reload();
      await page.getByRole("alert").filter({ hasText: /Access denied/ }).waitFor();
      await page.goto(origin + base + "/payments");
      await page.locator("aside nav").waitFor();
      assert.equal(await page.locator(`aside a[href="${catalogPath}"]`).count(), 0);
      continue;
    }
    await page.getByRole("heading", { level: 1, name: /Servicios adicionales|Add-on services/ }).waitFor();
    assert.equal(await page.locator(`aside a[href="${catalogPath}"]`).getAttribute("aria-current"), "page");
    assert.match(await page.locator("aside").innerText(), /Finance|Finanzas/);
    await page.reload();
    await page.locator("#addon-identity").waitFor();
    assert.equal(await page.locator(`aside a[href="${catalogPath}"]`).getAttribute("aria-current"), "page");
    const item = items[1];
    await page.getByRole("button").filter({ hasText: item.identity }).click();
    await page.locator("#addon-name-en").fill("Finance boxes");
    await page.locator("#addon-name-es").fill("Cajas de finanzas");
    await page.locator("#addon-description-en").fill("Reviewed bilingual description");
    await page.locator("#addon-description-es").fill("Descripción bilingüe revisada");
    await page.locator("#addon-sort-order").fill("8");
    await page.locator("#addon-pricing-mode").click();
    await page.getByRole("option", { name: /Proposed fixed charge|Cargo fijo propuesto/ }).click();
    await page.locator("#addon-fixed-amount").fill("123.45");
    await page.getByRole("checkbox", { name: /^(Customer visible|Visible al cliente)$/ }).uncheck();
    await page.getByRole("checkbox", { name: /^(Active|Activo)$/ }).uncheck();
    await page.getByRole("button", { name: /Save full configuration|Guardar configuración completa/ }).click();
    await page.getByRole("status").filter({ hasText: /Configuration saved|Configuración guardada/ }).waitFor();
    assert.equal(writes.at(-1).customerVisible, false);
    assert.equal(writes.at(-1).active, false);
    assert.equal(writes.at(-1).pricingMode, "fixed");
    assert.equal(writes.at(-1).fixedAmount, "123.45");
    await page.reload();
    await page.getByRole("button").filter({ hasText: item.identity }).click();
    assert.equal(await page.locator("#addon-name-en").inputValue(), "Finance boxes");
    assert.equal(await page.locator("#addon-name-es").inputValue(), "Cajas de finanzas");
    assert.equal(await page.locator("#addon-sort-order").inputValue(), "8");
    assert.equal(await page.locator("#addon-fixed-amount").inputValue(), "123.45");
    await page.goto(origin + base + "/settings");
    await page.getByTestId("tab-general").waitFor();
    assert.equal(await page.getByTestId("tab-addons").count(), 0);
    assert.equal(await page.locator("#addon-identity").count(), 0);
  }
}
