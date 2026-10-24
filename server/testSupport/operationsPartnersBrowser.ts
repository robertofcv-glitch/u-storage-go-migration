import assert from "node:assert/strict";
import type { Page } from "playwright";

export function operationsPartnerFixture() {
  const partners = [
    { id: "operations-a", companyName: "Synthetic Operations Fleet", isInternal: true, partnerStatus: "active", serviceAreas: ["CDMX"], companyId: "company-a", companyActive: true, eligibleDirectAllocation: false, eligibleBidding: false,
      participation: { reviewed: false, enabled: false, directAllocation: false, bidding: false, version: 0 } },
    { id: "operations-b", companyName: "Synthetic External Partner", isInternal: false, partnerStatus: "active", serviceAreas: [], companyId: "company-b", companyActive: true, eligibleDirectAllocation: false, eligibleBidding: false,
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
      if (suffix === "resources") return path.endsWith("calendar") ? { vehicles: [], crews: [], schedules: [], exceptions: [], assignments: [] } : [];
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
  await page.getByRole("heading", { name: /Socios de operaciones|Operations partners/ }).waitFor();
  const header = await page.locator("header").first().elementHandle();
  const search = page.getByPlaceholder(/Buscar empresa|Search company/);
  await search.fill("not-an-existing-company");
  await page.getByText(/Ninguna empresa coincide|No companies match/).waitFor();
  await search.fill("CDMX");
  assert.equal(await page.getByText("Synthetic External Partner", { exact: true }).count(), 0);
  await search.fill("");
  await page.getByRole("combobox", { name: /Filtrar por participación|Filter by participation/ }).selectOption("internal");
  assert.equal(await page.getByText("Synthetic External Partner", { exact: true }).count(), 0);
  await page.getByRole("combobox", { name: /Filtrar por participación|Filter by participation/ }).selectOption("all");
  await page.locator(`main a[href="${base}/operations-a"]`).click();
  await page.getByRole("heading", { name: "Synthetic Operations Fleet", exact: true }).waitFor();
  assert.equal(await header!.evaluate(el => el.isConnected), true, "directory/detail preserve shell");
  const enabled = page.getByRole("switch", { name: /Elegible para nuevas|Eligible for new/ });
  const direct = page.getByRole("switch", { name: /Asignación directa|Direct allocation/ });
  const bidding = page.getByRole("switch", { name: /Cotización competitiva|Bidding/ });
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
  await page.locator(`nav a[href="${base}/operations-a?resource=fleet"]`).click();
  await page.getByText(/Flota operativa|Operating fleet/, { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: /Agregar vehículo|Add vehicle/ }).count(), 0, "Operations reused resource views are read-only");
  await page.locator(`nav a[href="${base}/operations-a?resource=personnel"]`).click();
  await page.getByText(/Personal operativo|Operational crew/, { exact: true }).waitFor();
  await page.locator(`nav a[href="${base}/operations-a?resource=calendar"]`).click();
  await page.getByRole("heading", { name: /Calendario operativo|Operations calendar/ }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "partner detail fits mobile");
  await page.setViewportSize({ width: 1365, height: 768 });
  await page.getByRole("button", { name: /Todos los socios|All partners/, exact: true }).click();
  await page.locator(`main a[href="${base}/operations-b"]`).click();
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
  await page.locator(`main a[href="${base}/operations-b"]`).click();
  await page.getByRole("heading", { name: "Synthetic External Partner", exact: true }).waitFor();
  releaseOldRead();
  await page.unroute(oldPath);
  assert.equal(await page.getByRole("heading", { name: "Synthetic Operations Fleet", exact: true }).count(), 0, "late private reads cannot replace next partner");
  assert.equal(await enabled.isChecked(), false);
  await page.goto(origin + "/admin/dashboard/movers");
  await page.waitForURL(url => url.pathname === base);
  await page.getByRole("heading", { name: /Socios de operaciones|Operations partners/ }).waitFor();
  const pattern = "**/api/admin/operations/partners";
  await page.route(pattern, route => route.fulfill({ status: 503, json: { message: "Synthetic failure" } }));
  await page.reload();
  await page.getByRole("alert").filter({ hasText: /No se pudo cargar el directorio|Partner directory could not/ }).waitFor();
  await page.unroute(pattern);
  await page.getByRole("button", { name: /Intentar de nuevo|Try again/ }).click();
  await page.getByText("Synthetic Operations Fleet", { exact: true }).waitFor();
  await page.getByRole("button", { name: /Toggle Language/ }).click();
  await page.getByRole("heading", { name: "Operations partners", exact: true }).waitFor();
  await page.getByPlaceholder("Search company or service area").waitFor();
  await page.getByRole("button", { name: /Toggle Language/ }).click();
  await page.getByRole("heading", { name: "Socios de operaciones", exact: true }).waitFor();
  fixture.legacyProfileAccess = false;
  await page.goto(origin + base + "/operations-b");
  await page.getByRole("heading", { name: "Synthetic External Partner", exact: true }).waitFor();
  assert.equal(await page.locator('main a[href^="/admin/dashboard/movers/"]').count(), 0, "no dead legacy profile/history links without their separate grant");
  assert.equal(await page.locator('main a[href^="/admin/dashboard/partner-documents"]').count(), 1, "authorized document navigation remains available");
  fixture.legacyProfileAccess = true;
}
