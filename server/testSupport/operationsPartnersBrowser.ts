import assert from "node:assert/strict";
import type { Page } from "playwright";

export function operationsPartnerFixture() {
  const partners = [
    { id: "operations-a", companyName: "Synthetic Operations Fleet", isInternal: true, partnerStatus: "active", lifecycle: "active", serviceAreas: ["CDMX"], companyId: "company-a", companyActive: true, eligibleDirectAllocation: false, eligibleBidding: false,
      participation: { reviewed: false, enabled: false, directAllocation: false, bidding: false, version: 0 } },
    { id: "operations-b", companyName: "Synthetic External Partner", isInternal: false, partnerStatus: "pending", lifecycle: "applied", serviceAreas: [], companyId: "company-b", companyActive: true, eligibleDirectAllocation: false, eligibleBidding: false,
      participation: { reviewed: false, enabled: false, directAllocation: false, bidding: false, version: 0 } },
  ];
  const writes: any[] = [];
  return {
    partners, writes, legacyProfileAccess: true,
    handle(path: string, method: string, body: any) {
      const base = "/api/admin/operations/partners";
      if (path === base) return { partners };
      if (!path.startsWith(base + "/")) return undefined;
      const [, id, suffix] = path.slice(base.length).split("/");
      const partner = partners.find(p => p.id === id);
      if (!partner) return {};
      if (suffix === "resources") {
        if (path.endsWith("/capabilities")) return { canManage: false };
        return path.endsWith("calendar") ? { vehicles: [], crews: [], schedules: [], exceptions: [], assignments: [] } : [];
      }
      if (suffix === "readiness") return { dimensions: {}, dispatchable: false, resources: { available: false, activeVehicles: null, activeStaff: null } };
      if (suffix === "commitments") return { bids: [{ id: "historical-bid", quoteId: "historical-quote", status: "submitted" }], assignments: [{ id: "accepted", quoteId: "historical-quote", status: "accepted" }], services: [] };
      if (method === "PUT") {
        writes.push(body);
        partner.isInternal = body.isInternal;
        partner.participation = { reviewed: true, enabled: body.enabled, directAllocation: body.directAllocation, bidding: body.bidding, version: body.version + 1 };
        partner.eligibleDirectAllocation = body.enabled && body.directAllocation;
        partner.eligibleBidding = body.enabled && body.bidding;
        return partner;
      }
      return { partner, legacyProfileAccess: this.legacyProfileAccess, commitments: { bids: [{ id: "historical-bid", quoteId: "historical-quote", status: "submitted" }], assignments: [{ id: "accepted", quoteId: "historical-quote", status: "accepted" }], services: [] } };
    },
  };
}

export async function checkOperationsPartners(page: Page, origin: string, fixture: ReturnType<typeof operationsPartnerFixture>) {
  const base = "/admin/dashboard/partners";
  await page.goto(origin + base);
  await page.getByRole("heading", { name: /Directorio de Movers|Mover directory/ }).waitFor();
  const header = await page.locator("header").first().elementHandle();
  const search = page.getByRole("textbox", { name: /Buscar empresa|Search company/ });
  await search.fill("not-an-existing-company");
  await page.getByText(/No hay empresas para estos filtros|No companies match/).waitFor();
  await search.fill("CDMX");
  assert.equal(await page.getByText("Synthetic External Partner", { exact: true }).count(), 0);
  await search.fill("");
  await page.getByRole("combobox", { name: /Filtrar por etapa|Filter by lifecycle/ }).click();
  await page.getByRole("option", { name: /Activo|Active/, exact: true }).click();
  assert.equal(await page.getByText("Synthetic External Partner", { exact: true }).count(), 0);
  await page.getByRole("combobox", { name: /Filtrar por etapa|Filter by lifecycle/ }).click();
  await page.getByRole("option", { name: /Todas las etapas|All lifecycle stages/ }).click();
  await page.locator(`main a[href^="${base}/operations-a?"]`).first().click();
  await page.getByRole("heading", { name: "Synthetic Operations Fleet", exact: true }).waitFor();
  assert.equal(await header!.evaluate(el => el.isConnected), true, "directory/detail preserve shell");
  const enabled = page.getByRole("switch", { name: /Elegible para nuevas|Eligible for new/ });
  const direct = page.getByRole("switch", { name: /Asignación directa|Direct allocation/ });
  const bidding = page.getByRole("switch", { name: /Ofertas competitivas|Competitive bidding/ });
  assert.equal(await enabled.isEnabled(), true, "setup-needed can receive first review");
  await enabled.check();
  await direct.check();
  await page.getByRole("button", { name: /Guardar configuración|Save configuration/ }).click();
  await page.getByRole("status").filter({ hasText: /Configuración guardada|Configuration saved/ }).waitFor();
  assert.equal(fixture.writes.length, 1);
  assert.equal(fixture.writes[0].bidding, false);
  await page.reload();
  await direct.waitFor();
  assert.equal(await direct.isChecked(), true, "saved settings survive reload");
  assert.equal(await bidding.isChecked(), false, "independent bidding flag survives reload");
  await page.getByRole("link", { name: /Vehículos|Vehicles/, exact: true }).click();
   await page.getByRole("heading", { name: /Vehículos|Vehicles/, exact: true }).waitFor();
   assert.equal(await page.getByRole("button", { name: /Añadir vehículo|Add vehicle/, exact: true }).isDisabled(), true, "company-module access alone does not grant resource commands");
  await page.getByRole("link", { name: /Conductores y personal|Drivers & staff/, exact: true }).click();
   await page.getByRole("heading", { name: /Personal y conductores|People & crew/, exact: true }).waitFor();
  await page.getByRole("link", { name: /Disponibilidad|Availability/, exact: true }).click();
  await page.getByRole("heading", { name: /Calendario operativo|Operations calendar/ }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  // The persistent dashboard animates its desktop sidebar margin. Measure the
  // settled mobile layout, not the intermediate desktop-to-phone transition.
  await page.waitForFunction(() => {
    const main = document.querySelector("main.dashboard-content");
    return !!main && main.getBoundingClientRect().left < 1;
  });
  const overflow = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth, viewport: innerWidth,
    elements: Array.from(document.querySelectorAll("main *")).filter(element => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.right > innerWidth + 1;
    }).slice(0, 12).map(element => ({ tag: element.tagName, className: element.className, width: element.getBoundingClientRect().width, right: element.getBoundingClientRect().right })),
  }));
  assert.ok(overflow.width <= overflow.viewport + 1, `partner detail fits mobile: ${JSON.stringify(overflow)}`);
  await page.setViewportSize({ width: 1365, height: 768 });
  await page.getByRole("link", { name: /Directorio de Movers|Mover directory/, exact: true }).click();
  await page.locator(`main a[href^="${base}/operations-b?"]`).first().click();
  await page.getByRole("heading", { name: "Synthetic External Partner", exact: true }).waitFor();
  assert.equal(await enabled.isChecked(), false, "company change discards old draft");
  assert.equal(await direct.isChecked(), false);
  let releaseOldRead!: () => void;
  let readStarted!: () => void;
  const started = new Promise<void>(resolve => { readStarted = resolve; });
  const held = new Promise<void>(resolve => { releaseOldRead = resolve; });
  const oldPath = "**/api/admin/operations/partners/operations-a";
  await page.route(oldPath, async route => {
    readStarted();
    await held;
    await route.fulfill({ json: { partner: fixture.partners[0], commitments: { bids: [], assignments: [], services: [] } } }).catch(() => {});
  });
  await page.goto(origin + base + "/operations-a");
  await started;
  await page.locator(`aside a[href="${base}"]`).click();
  await page.locator(`main a[href^="${base}/operations-b?"]`).first().click();
  await page.getByRole("heading", { name: "Synthetic External Partner", exact: true }).waitFor();
  releaseOldRead();
  await page.unroute(oldPath);
  assert.equal(await page.getByRole("heading", { name: "Synthetic Operations Fleet", exact: true }).count(), 0, "late private reads cannot replace next partner");
  assert.equal(await enabled.isChecked(), false);
  await page.goto(origin + "/admin/dashboard/movers");
  await page.waitForURL(url => url.pathname === base);
  await page.getByRole("heading", { name: /Directorio de Movers|Mover directory/ }).waitFor();
  const pattern = "**/api/admin/operations/partners";
  await page.route(pattern, route => route.fulfill({ status: 503, json: { message: "Synthetic failure" } }));
  await page.reload();
  await page.getByRole("alert").filter({ hasText: /No se pudo cargar el directorio|directory could not/ }).waitFor();
  await page.unroute(pattern);
  await page.getByRole("button", { name: /Reintentar|Retry/ }).click();
  await page.getByText("Synthetic Operations Fleet", { exact: true }).waitFor();
  await page.getByRole("button", { name: /Toggle Language/ }).click();
  await page.getByRole("heading", { name: "Mover directory", exact: true }).waitFor();
  await page.getByPlaceholder("Company, service area or reviewer").waitFor();
  await page.getByRole("button", { name: /Toggle Language/ }).click();
  await page.getByRole("heading", { name: "Directorio de Movers", exact: true }).waitFor();
  fixture.legacyProfileAccess = false;
  await page.goto(origin + base + "/operations-b");
  await page.getByRole("heading", { name: "Synthetic External Partner", exact: true }).waitFor();
  assert.equal(await page.locator('main a[href^="/admin/dashboard/movers/"]').count(), 0, "no dead legacy profile/history links without their separate grant");
  assert.equal(await page.locator('main a[href^="/admin/dashboard/partner-documents"]').count(), 1, "authorized document navigation remains available");
  fixture.legacyProfileAccess = true;
}
