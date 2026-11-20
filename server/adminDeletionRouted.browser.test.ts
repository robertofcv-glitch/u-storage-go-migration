import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { AdminDeletionService } from "./adminDeletion/service";
import { initializeAdminDeletion } from "./adminDeletion/schema";
import { registerAdminDeletionRouter } from "./adminDeletion/router";

test("canonical cleanup routes: explicit dependency deletion, fresh counts, recovery, denied sessions, and back navigation", { timeout: 240_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "deletion-routed-"));
  const app = express(), server = createServer(app);
  process.env.SESSION_SECRET = "synthetic_routed_prospect_cleanup_secret";
  await db.execute(sql`INSERT INTO users(id,email) VALUES('sa','synthetic-operator@example.test')`);
  await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES('sa','admin'),('sa','super_admin')`);
  await db.execute(sql`INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('sa',true)`);
  await initializeAdminDeletion();
  const deletionService = new AdminDeletionService(async () => { throw new Error("No real provider calls in routed fixture"); });
  // Test-only authenticated server: this middleware is never part of the app.
  app.use(express.json());
  app.use("/api", (req, _res, next) => {
    (req as any).clerkLocalUserId = "sa";
    (req as any).session = { activePlatformRole: "super_admin" };
    next();
  }, registerAdminDeletionRouter(deletionService));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(dir, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get(/^\/admin\/dashboard\/.*/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/adminDeletionBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  let removed = new Set<string>(), denied = false, impersonated = false, previewFailure = false;
  let conflict = false, unavailable = false, recovery = false, ambiguous = false, slowPreview = false;
  let quoteFailureCode = "";
  let ownership = false, transferred = false, expandedEvidence = false;
  let prospectMode = false, prospectId = "";
  let historyMode = false;
  const writes: string[] = [], reads: string[] = [], errors: string[] = [];
  const user = { id: "u", fullName: "Synthetic User", email: "user@example.test", userType: "client", isActive: true, roles: [], memberships: [], createdAt: "2026-01-01" };
  const company = { id: "c", name: "Synthetic Company", classification: "client", isActive: true, memberships: [], createdAt: "2026-01-01" };
  const quote = { id: "q", quoteNumber: "CLEAN-001", userId: "u", user, commercialStage: "submitted_new",
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", createdAt: "2026-01-01",
    inventoryItems: [], invitations: [], bids: [], quoteServices: [], quoteAddOns: [] };
  const memberships = () => [
    { membership: { id: "owner", companyId: "c", userId: "u", role: transferred ? "admin" : "owner", status: "active" }, user, company },
    { membership: { id: "new-owner", companyId: "c", userId: "new", role: transferred ? "owner" : "admin", status: "active" },
      user: { id: "new", fullName: "Replacement Owner" }, company },
  ];
  await context.route("**/*", async route => {
    const p = new URL(route.request().url()).pathname, method = route.request().method();
    const send = (json: unknown, status = 200) => route.fulfill({ status, json });
    if (p === "/__fixture/provider-session") return send({ isLoaded: true, isSignedIn: true, sessionId: "cleanup-session" });
    if (!p.startsWith("/api/")) return route.continue();
    reads.push(p);
    if (historyMode && (p === "/api/admin/deletion-capabilities" || p.startsWith("/api/admin/deletions/"))) {
      if (method === "DELETE") {
        writes.push(p);
        // Hold the real request briefly so the pending state is observable.
        await new Promise(resolve => setTimeout(resolve, 400));
      }
      const response = await route.fetch();
      if (method === "DELETE" && response.ok()) removed.add("q");
      return route.fulfill({ response });
    }
    // Use the real router/service/database for this journey, not a canned preview.
    if (prospectMode && (p === "/api/admin/deletion-capabilities" || p.startsWith("/api/admin/deletions/")))
      return route.continue();
    if (prospectMode && p === `/api/admin/users/${prospectId}`)
      return send({ user: { ...user, id: prospectId, email: `${prospectId}@example.test` } });
    if (prospectMode && ["/api/admin/organization/users", "/api/admin/users"].includes(p)) {
      const exists = (await db.execute(sql`SELECT id FROM users WHERE id=${prospectId}`)).rows.length > 0;
      return send({ users: exists ? [{ ...user, id: prospectId, email: `${prospectId}@example.test` }] : [] });
    }
    if (p === "/api/impersonate/current") return send({ user: { id: "sa", fullName: "Synthetic Operator", roles: [],
      platformRoles: [denied ? "operations" : "super_admin"], activePlatformRole: denied ? "operations" : "super_admin", effectivePermissions: ["*"] },
      isImpersonated: impersonated,
      ...(impersonated ? { operatorAccess: { id: "sa", activePlatformRole: "super_admin", effectivePermissions: ["*"] } } : {}) });
    if (p === "/api/admin/deletion-capabilities") return send({ canDelete: !denied && !unavailable, reason: unavailable ? "deletion_schema_not_ready" : denied ? "superadmin_required" : "ready" });
    if (p === "/api/admin/quotes/viewing-access") return send({ canManage: !denied });
    if (p.startsWith("/api/admin/deletions/")) {
      const [, , , , kind, id] = p.split("/");
      if (method === "DELETE") {
        writes.push(`${kind}/${id}`);
        await new Promise(resolve => setTimeout(resolve, 150));
        if (quoteFailureCode) return send({ code: quoteFailureCode },
          quoteFailureCode === "DELETION_UNAVAILABLE" ? 503 : 409);
        if (conflict) return send({ code: "REFRESH_PREVIEW" }, 409);
        if (ambiguous) return send({ code: "PROVIDER_DELETE_REQUIRES_REVIEW" }, 503);
        removed.add(id);
        return send({ deleted: true, kind, id });
      }
      if (slowPreview) await new Promise(resolve => setTimeout(resolve, 500));
      if (previewFailure) return send({ code: "DELETION_UNAVAILABLE" }, 503);
      if (removed.has(id)) return send({ code: "NOT_FOUND" }, 404);
      const quoteBlocked = kind !== "quotes" && !removed.has("q");
      const ownedBlocked = ownership && kind === "users" && !transferred && !removed.has("c");
      const blocked = quoteBlocked || ownedBlocked || (expandedEvidence && kind === "companies");
      return send({ kind, id, label: kind === "quotes" ? "CLEAN-001" : kind === "users" ? user.fullName : company.name,
        canDelete: !blocked, blockers: [...(quoteBlocked ? [{ code: "LINKED_QUOTES", count: 1 }] : []),
          ...(ownedBlocked ? [{ code: "OWNED_COMPANIES", count: 1 }] : [])],
        linkedQuotes: quoteBlocked ? [{ id: "q", reference: "CLEAN-001", href: "/admin/dashboard/quotes/q" }] : [],
        linkedCompanies: ownedBlocked ? [{ id: "c", name: company.name, href: "/admin/dashboard/companies/c" }] : [],
        dependencies: [
          ...(quoteBlocked ? [{ key: "quote:q", disposition: "block", count: 1,
            label: { es: "Cotización vinculada", en: "Linked quote" },
            reason: { es: "Autor de invitación. Revisa la cotización por separado.", en: "Invitation author. Review the quote separately." },
            records: [{ id: "q", label: "CLEAN-001", href: "/admin/dashboard/quotes/q" }] }] : []),
          ...(ownedBlocked ? [{ key: "ownership", disposition: "block", count: 1,
            label: { es: "Empresas propias", en: "Owned businesses" },
            reason: { es: "Transfiere la propiedad o elimina una empresa elegible.", en: "Transfer ownership or delete an eligible business." },
            records: [{ id: "c", label: company.name, href: "/admin/dashboard/companies/c" }] }] : []),
          { key: "root", disposition: "delete", count: 1, label: { es: "Registro seleccionado", en: "Selected record" },
            reason: { es: "Solo este registro.", en: "Only this record." }, records: [] },
          { key: "accounts", disposition: "retain", label: { es: "Cuentas y acceso de miembros", en: "Member accounts and sign-in" },
            reason: { es: "Las cuentas se conservan.", en: "Member accounts survive." }, records: [] },
          ...(expandedEvidence ? [
            { key: "members", disposition: "delete", count: 12, label: { es: "Membresías", en: "Memberships" },
              reason: { es: "Se quitan las asociaciones, no las cuentas.", en: "Associations removed, not accounts." },
              records: Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, label: `Named Member ${i + 1}`, href: "/admin/dashboard/users/u" })) },
            { key: "unknown", disposition: "block", count: 1, label: { es: "Relación no reconocida", en: "Unrecognized relationship" },
              reason: { es: "Requiere revisión. Sin destino conocido.", en: "Requires review. No known destination." }, records: [] },
            { key: "protected", disposition: "block", count: 1, label: { es: "Historial protegido", en: "Protected history" },
              reason: { es: "No borres el historial protegido.", en: "Do not erase protected history." },
              records: [{ id: "q", label: "CLEAN-001", href: "/admin/dashboard/quotes/q" }] },
          ] : []),
        ],
        businessClassification: expandedEvidence ? "both" : "client",
        affected: [{ table: kind, count: 1, action: "delete" }], retainedAudit: true,
        removesSignInAccount: kind === "users", recovery, confirmationText: `DELETE ${id}`, previewToken: "synthetic-only" });
    }
    if (p === "/api/admin/quotes") return send({ quotes: removed.has("q") ? [] : [quote] });
    if (p === "/api/admin/quotes/q") return removed.has("q") ? send({}, 404) : send({ quote });
    if (p === "/api/admin/organization/users" || p === "/api/admin/users") return send({ users: removed.has("u") ? [] : [user] });
    if (p === "/api/admin/organization/mover-owners") return send({ users: removed.has("u") ? [] : [user, { id: "new", fullName: "Replacement Owner", email: "replacement@example.test" }] });
    if (p === "/api/admin/organization/companies" || p === "/api/admin/companies") return send({ companies: removed.has("c") ? [] : [company] });
    if (p === "/api/admin/users/u") return removed.has("u") ? send({}, 404) : send({ user });
    if (p === "/api/admin/companies/c") return removed.has("c") ? send({}, 404) : send({
      company: { ...company, ownerUserId: ownership ? (transferred ? "new" : "u") : null },
      memberships: ownership ? memberships() : [],
    });
    if (p === "/api/admin/organization/relationships/preview") {
      const { change } = route.request().postDataJSON();
      return send({ fingerprint: "synthetic-transfer", operation: change.operation, readOnly: true,
        source: { id: "c", name: company.name }, destination: { id: "c", name: company.name },
        user: { id: "new", name: "Replacement Owner" }, membershipId: "owner", warnings: ["Former owner remains a member."] });
    }
    if (p === "/api/admin/organization/relationships/apply") {
      assert.equal(route.request().postDataJSON().change.operation, "transfer");
      transferred = true;
      return send({ success: true });
    }
    if (p.endsWith("/commercial")) return send({ stage: "submitted_new", transitions: [], audit: [], safeguards: {} });
    if (p.endsWith("/roles")) return send({ roles: [], platformRoles: [], effectivePermissions: [] });
    if (p.endsWith("/ratings")) return send(p.includes("/users/") ? { givenRatings: [], receivedRatings: [] } : []);
    if (["/api/inventory-categories", "/api/truck-types", "/api/quote-workflow-statuses", "/api/partner-statuses", "/api/services", "/api/addons"].includes(p)) return send([]);
    return send({ teamMembers: [], drafts: [], quotes: [], history: [], activityLog: [], entries: [], documents: [],
      memberships: [], addresses: [], logs: [], roles: [], layout: [], statuses: [], requests: [], notifications: [] });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  // Cold compilation of the complete routed app is slower than a UI action,
  // especially alongside other isolated suites. Keep interaction checks bounded.
  page.setDefaultNavigationTimeout(60_000);
  page.on("pageerror", e => errors.push(e.message));
  const base = `http://127.0.0.1:${address.port}`;
  const go = (p: string, lang = "en") => page.goto(`${base}${p}${p.includes("?") ? "&" : "?"}lang=${lang}`);
  const action = () => page.getByRole("button", { name: /^(Permanently delete (quote|user|company)|Eliminar (cotización|usuario|empresa) permanentemente)$/ });
  const dialog = () => page.getByRole("dialog");
  const confirm = () => dialog().getByRole("button", { name: /^(Delete permanently|Eliminar definitivamente)$/ });
  async function fill(id: string) {
    await dialog().locator("input[id^='delete-confirm-']").fill(`DELETE ${id}`);
    await dialog().locator("textarea").fill("Synthetic authorized cleanup");
  }
  try {
    for (const lang of ["en", "es"]) {
      prospectMode = true;
      prospectId = `prospect-${lang}`;
      await db.execute(sql`INSERT INTO users(id,email,full_name) VALUES(${prospectId},${`${prospectId}@example.test`},'Synthetic User')`);
      await db.execute(sql`INSERT INTO client_prospects(user_id,state,source,email)
        VALUES(${prospectId},'unclaimed','quote_intake_v1',${`${prospectId}@example.test`})`);
      await page.setViewportSize({ width: lang === "en" ? 1280 : 390, height: 844 });
      await go(`/admin/dashboard/users/${prospectId}`, lang);
      await action().click();
      await dialog().getByRole("heading", { name: lang === "en" ? "Will be deleted or unlinked" : "Se eliminará o desvinculará" }).waitFor();
      await dialog().getByText(lang === "en" ? "Client prospect profile · 1" : "Perfil de prospecto del cliente · 1", { exact: true }).waitFor();
      await dialog().getByText(lang === "en" ? /Future claiming of this profile will no longer be possible/ : /Ya no será posible vincular este perfil/).waitFor();
      assert.equal(await dialog().getByText(/Unrecognized relationship|Relación no reconocida/).count(), 0);
      await dialog().getByRole("link", { name: new RegExp(`${prospectId}@example.test`) }).waitFor();
      assert.equal(await confirm().isDisabled(), true);
      await dialog().locator("input[id^='delete-confirm-']").fill(`DELETE ${prospectId}@example.test`);
      await dialog().locator("textarea").fill("Synthetic prospect-only account cleanup");
      if (lang === "es") {
        await mkdir("generated-artifacts", { recursive: true });
        await page.screenshot({ path: "generated-artifacts/prospect-deletion-routed-es.jpg" });
      }
      const response = page.waitForResponse(r => r.url().includes(`/api/admin/deletions/users/${prospectId}`) && r.request().method() === "DELETE");
      await confirm().click();
      assert.equal((await response).status(), 200);
      await page.waitForURL(url => url.pathname === "/admin/dashboard/usuarios");
      await page.getByText(lang === "en" ? "No results for these filters" : "No hay resultados para estos filtros", { exact: true }).waitFor();
      assert.equal((await db.execute(sql`SELECT id FROM users WHERE id=${prospectId}`)).rows.length, 0);
      assert.equal((await db.execute(sql`SELECT user_id FROM client_prospects WHERE user_id=${prospectId}`)).rows.length, 0);
      assert.equal((await db.execute(sql`SELECT state FROM admin_deletion_operations WHERE target_id=${prospectId}`)).rows[0].state, "completed");
    }
    prospectMode = false;
    // Actual quote page + dialog + router/service + real installed guards.
    // Auth/provider state is synthetic; the history preview/delete is not.
    for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql",
      "0020_quote_finance.sql", "0022_assisted_draft_closure.sql", "0063_commercial_outcomes.sql",
      "0064_direct_sourcing.sql", "0065_sourcing_bidding.sql"]) {
      await db.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
    }
    await db.execute(sql`INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode)
      VALUES('q','CLEAN-001','Synthetic origin','Synthetic destination','studio','general_move')`);
    await db.execute(sql`INSERT INTO quote_activity_log(id,quote_id,action_type,description,actor_id,created_at)
      VALUES('browser-retained-activity','q','quote_submitted','Synthetic submission','sa','2026-11-01 12:34:56.123456')`);
    await db.execute(sql`INSERT INTO quote_status_history(id,quote_id,to_status,actor_id,created_at)
      VALUES('browser-retained-status','q','pending','sa','2026-11-01 12:34:56.654321')`);
    const historyRows = async () => (await db.execute(sql`SELECT to_jsonb(h)::text evidence FROM quote_activity_log h WHERE quote_id='q'
      UNION ALL SELECT to_jsonb(h)::text FROM quote_status_history h WHERE quote_id='q' ORDER BY evidence`)).rows;
    const originalHistory = await historyRows();
    historyMode = true;
    removed = new Set();
    await go("/admin/dashboard/quotes/q", "es");
    await action().click();
    await dialog().getByText(/todavía no está instalada en la base de datos/).waitFor();
    assert.equal(await confirm().isDisabled(), true);
    // Reported journey: the real blocked preview (uninstalled history-retention
    // prerequisite) must still accept actual mouse/keyboard/clipboard entry.
    const blockedNotice = dialog().getByTestId("deletion-blocked-reason");
    await blockedNotice.locator('[data-blocker-kind="schema-prerequisite"]').getByText(/Requisito de base de datos/).waitFor();
    assert.match(await blockedNotice.innerText(), /actualizar la vista previa no lo resuelve/);
    assert.equal(await blockedNotice.locator('[data-blocker-kind="record-restrictions"]').count(), 0,
      "schema prerequisite is not presented as a related-record review");
    const confirmField = dialog().locator("input[id^='delete-confirm-']"), reasonField = dialog().locator("textarea");
    for (const control of [confirmField, reasonField]) {
      assert.equal(await control.isEnabled(), true);
      assert.notEqual(await control.evaluate(el => getComputedStyle(el).cursor), "not-allowed");
    }
    await confirmField.click();
    assert.equal(await confirmField.evaluate(el => el === document.activeElement), true);
    await page.keyboard.type("DELETE CLEAN-00");
    await page.keyboard.type("X");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("1");
    assert.equal(await confirmField.inputValue(), "DELETE CLEAN-001");
    await page.keyboard.press("Tab");
    assert.equal(await reasonField.evaluate(el => el === document.activeElement), true, "keyboard focus reaches the reason");
    await page.keyboard.type("Synthetic ");
    await reasonField.click();
    await page.keyboard.press("End");
    // Paste: copy from the confirmation field through the real clipboard shortcut.
    await confirmField.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("ControlOrMeta+C");
    await reasonField.click();
    await page.keyboard.press("End");
    await page.keyboard.press("ControlOrMeta+V");
    assert.equal(await reasonField.inputValue(), "Synthetic DELETE CLEAN-001");
    assert.equal(await confirmField.inputValue(), "DELETE CLEAN-001");
    await mkdir("generated-artifacts", { recursive: true });
    await blockedNotice.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "generated-artifacts/blocked-deletion-field-entry-es.jpg" });
    const writesWhileBlocked = writes.length;
    assert.equal(await confirm().isDisabled(), true, "valid text cannot enable a blocked preview");
    await confirm().evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await page.waitForTimeout(600);
    assert.equal(writes.length, writesWhileBlocked, "a blocked preview never sends DELETE");
    assert.equal((await db.execute(sql`SELECT id FROM quotes WHERE id='q'`)).rows.length, 1);
    await db.execute(sql.raw(await readFile("migrations/0076_retained_quote_references.sql", "utf8")));
    const refreshedResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === "/api/admin/deletions/quotes/q" && response.request().method() === "GET");
    await dialog().getByRole("button", { name: "Actualizar vista previa" }).click();
    assert.equal((await (await refreshedResponse).json()).canDelete, true);
    await blockedNotice.waitFor({ state: "hidden" });
    // Eligibility arrives as a new snapshot: earlier drafts require reconfirmation.
    assert.equal(await confirmField.inputValue(), "");
    assert.equal(await reasonField.inputValue(), "");
    assert.equal(await confirm().isDisabled(), true);
    // A real stale snapshot (record changed after preview) is rejected by the
    // service; the dialog requires a refresh and a new confirmation.
    await confirmField.click();
    await page.keyboard.type("DELETE CLEAN-001");
    await reasonField.click();
    await page.keyboard.type("Synthetic authorized cleanup");
    await db.execute(sql`UPDATE quotes SET to_address='Synthetic changed destination' WHERE id='q'`);
    const staleWrites = writes.length;
    await confirm().click();
    await dialog().getByRole("alert").getByText(/vista previa venció|cambiaron/).waitFor();
    assert.equal(writes.length, staleWrites + 1);
    assert.equal(await confirm().isDisabled(), true, "stale preview cannot be resubmitted");
    assert.equal((await db.execute(sql`SELECT id FROM quotes WHERE id='q'`)).rows.length, 1);
    await dialog().getByRole("button", { name: "Actualizar vista previa" }).click();
    await dialog().getByRole("alert").waitFor({ state: "hidden" });
    assert.equal(await confirmField.inputValue(), "");
    assert.equal(await reasonField.inputValue(), "");
    const retainedSection = dialog().getByRole("heading", { name: "Se conservará", exact: true }).locator("..");
    await retainedSection.getByText("Actividad de cotización · 1", { exact: true }).waitFor();
    await retainedSection.getByText("Estados de cotización · 1", { exact: true }).waitFor();
    await retainedSection.scrollIntoViewIfNeeded();
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/retained-quote-history-es.jpg" });
    await confirmField.click();
    await page.keyboard.type("DELETE CLEAN-001");
    await reasonField.click();
    await page.keyboard.type("Synthetic authorized cleanup");
    const eligibleWrites = writes.length;
    await confirm().evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    // Pending: the submitted payload cannot be edited mid-request.
    await dialog().getByRole("button", { name: "Eliminando…" }).waitFor();
    assert.equal(await confirmField.isDisabled(), true);
    assert.equal(await reasonField.isDisabled(), true);
    await page.waitForURL(url => url.pathname === "/admin/dashboard/quotes");
    assert.equal(writes.length, eligibleWrites + 1, "exactly one confirmed deletion");
    assert.equal((await db.execute(sql`SELECT id FROM quotes WHERE id='q'`)).rows.length, 0);
    assert.deepEqual(await historyRows(), originalHistory);
    assert.equal((await db.execute(sql`SELECT state FROM admin_deletion_operations WHERE kind='quotes' AND target_id='q'`)).rows[0].state, "completed");
    historyMode = false;
    removed = new Set();
    // Both actual quote entry points, both languages, desktop and phone.
    for (const lang of ["en", "es"]) {
      await page.setViewportSize({ width: lang === "en" ? 1280 : 390, height: 844 });
      for (const entry of ["/admin/dashboard/quotes", "/admin/dashboard/quotes/q"]) {
        removed = new Set();
        await go(entry, lang);
        await action().click();
        await fill("q");
        if (lang === "es" && entry.endsWith("/q")) {
          await page.waitForFunction(() => {
            const el = document.querySelector('[role="dialog"]');
            if (!el) return false;
            const rect = el.getBoundingClientRect();
            return rect.x >= 0 && rect.right <= innerWidth;
          });
          const box = await dialog().boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= 391, "Spanish dialog fits mobile width");
          await mkdir("generated-artifacts", { recursive: true });
          await page.screenshot({ path: "generated-artifacts/admin-deletion-mobile.jpg" });
        }
        const before = writes.length;
        await confirm().evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
        await page.waitForURL(url => url.pathname === "/admin/dashboard/quotes");
        await page.getByText(lang === "en" ? "No requests yet" : "Aún no hay solicitudes", { exact: true }).waitFor();
        assert.equal(writes.length, before + 1, "double clicks send exactly one request");
        assert.equal(await page.getByTestId("quote-row-q").count(), 0);
      }
    }
    // Starting on each canonical organization list, follow the blocked preview,
    // delete just its quote, return and obtain a NEW preview, then delete parent.
    for (const kind of ["users", "companies"]) {
      removed = new Set();
      const id = kind === "users" ? "u" : "c";
      await go(`/admin/dashboard/usuarios${kind === "users" ? "?tab=users" : ""}`);
      await action().click();
      assert.equal(await confirm().isDisabled(), true);
      await dialog().getByRole("link", { name: "CLEAN-001" }).click();
      await action().click();
      await fill("q");
      await confirm().click();
      await page.waitForURL(url => url.pathname === `/admin/dashboard/${kind}/${id}`);
      await dialog().locator("input[id^='delete-confirm-']").waitFor();
      await dialog().getByTestId("deletion-blocked-reason").waitFor({ state: "hidden" });
      assert.equal(removed.has(id), false, "quote deletion never cascades");
      await fill(id);
      await confirm().click();
      await page.waitForURL(url => url.pathname === "/admin/dashboard/usuarios");
      assert.equal(removed.has(id), true);
      assert.equal(removed.has(kind === "companies" ? "u" : "c"), false, "other account is retained");
      await page.getByText("No results for these filters", { exact: true }).waitFor();
      assert.ok(reads.includes(`/api/admin/organization/${kind}`));
    }
    // Ownership is a separate prerequisite: follow the company and use the
    // existing reviewed transfer UI, then return to a fresh user preview.
    removed = new Set(["q"]); ownership = true; transferred = false;
    await go("/admin/dashboard/users/u");
    await action().click();
    await dialog().getByRole("link", { name: company.name }).click();
    // Current membership management protects ownership; do not restore its
    // retired transfer option just to satisfy an older deletion journey.
    await page.getByText("Ownership cannot be suspended or transferred from membership management.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("option", { name: /Transfer ownership/i }).count(), 0);
    const readsBeforeReturn = reads.filter(p => p === "/api/admin/deletions/users/u").length;
    await page.getByRole("button", { name: "Return to record and refresh preview" }).click();
    await dialog().getByTestId("deletion-blocked-reason").locator('[data-blocker-kind="record-restrictions"]').waitFor();
    assert.equal(await dialog().locator("input[id^='delete-confirm-']").isEnabled(), true, "blocked previews still accept drafting");
    assert.equal(await dialog().locator("input[id^='delete-confirm-']").inputValue(), "");
    assert.equal(await dialog().locator("textarea").inputValue(), "");
    assert.ok(reads.filter(p => p === "/api/admin/deletions/users/u").length > readsBeforeReturn);
    assert.equal(removed.has("c"), false, "reviewing ownership never deletes the business");
    assert.equal(removed.has("u"), false, "dependency resolution never deletes its original target");
    // Alternatively delete an eligible owned company, not its member accounts.
    transferred = false;
    await go("/admin/dashboard/users/u");
    await action().click();
    await dialog().getByRole("link", { name: company.name }).click();
    await action().click();
    await fill("c");
    await confirm().click();
    await page.waitForURL(url => url.pathname === "/admin/dashboard/users/u");
    await dialog().locator("input[id^='delete-confirm-']").waitFor();
    await dialog().getByTestId("deletion-blocked-reason").waitFor({ state: "hidden" });
    assert.equal(removed.has("u"), false);
    assert.equal(removed.has("c"), true);
    ownership = false;
    // Bounded named lists expose the remainder in both languages; unknown
    // references have no fabricated link and protected history is not cleanup.
    expandedEvidence = true; removed = new Set(["q"]);
    for (const lang of ["en", "es"]) {
      await go("/admin/dashboard/companies/c", lang);
      await action().click();
      await dialog().getByRole("heading", { name: lang === "en" ? "Must resolve first" : "Debe resolverse primero" }).waitFor();
      await dialog().getByRole("heading", { name: lang === "en" ? "Will be deleted or unlinked" : "Se eliminará o desvinculará" }).waitFor();
      await dialog().getByRole("heading", { name: lang === "en" ? "Will remain" : "Se conservará" }).waitFor();
      assert.equal(await dialog().getByText("Named Member 12", { exact: true }).count(), 0);
      await dialog().getByRole("button", { name: lang === "en" ? "Show more records" : "Ver más registros" }).click();
      await dialog().getByRole("link", { name: "Named Member 12", exact: true }).waitFor();
      await dialog().getByText(lang === "en" ? "Requires review. No known destination." : "Requiere revisión. Sin destino conocido.", { exact: true }).waitFor();
      await dialog().getByText(lang === "en" ? /Deletion affects both capabilities/ : /eliminación afecta ambas capacidades/).waitFor();
      assert.equal(await confirm().isDisabled(), true);
      if (lang === "es") {
        await mkdir("generated-artifacts", { recursive: true });
        await page.screenshot({ path: "generated-artifacts/deletion-dependencies-es.jpg" });
      }
    }
    expandedEvidence = false;
    // Database safeguards are not identity-provider uncertainty. Neither known
    // nor unknown quote failures may imply deleting the customer's sign-in.
    for (const lang of ["en", "es"]) {
      await page.setViewportSize({ width: lang === "es" ? 390 : 1280, height: 844 });
      for (const code of ["DELETION_DATABASE_GUARD", "DELETION_PROTECTED_HISTORY", "DELETION_UNAVAILABLE"]) {
        removed = new Set();
        quoteFailureCode = code;
        await go("/admin/dashboard/quotes/q", lang);
        await action().click();
        await fill("q");
        const before = writes.length;
        await confirm().click();
        const alert = dialog().getByRole("alert");
        await alert.waitFor();
        const message = await alert.innerText();
        assert.doesNotMatch(message, /sign-in account|cuenta de acceso/i);
        if (code === "DELETION_DATABASE_GUARD")
          assert.match(message, lang === "es" ? /protección de la base de datos/ : /database safeguard/);
        if (code === "DELETION_PROTECTED_HISTORY")
          assert.match(message, lang === "es" ? /protege el historial/ : /protects this quote's history/);
        assert.equal(await confirm().isDisabled(), true);
        assert.equal(removed.has("q"), false);
        assert.equal(writes.length, before + 1, "failed deletion is never automatically retried");
        if (lang === "es" && code === "DELETION_DATABASE_GUARD") {
          await page.screenshot({ path: "generated-artifacts/quote-deletion-guard-es.jpg" });
        }
      }
    }
    quoteFailureCode = "";
    removed = new Set();
    await go("/admin/dashboard/quotes");
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await action().click();
    conflict = true;
    await fill("q");
    await confirm().click();
    await dialog().getByRole("alert").waitFor();
    assert.equal(await confirm().isDisabled(), true);
    assert.equal(removed.has("q"), false);
    conflict = false;
    previewFailure = true;
    await dialog().getByRole("button", { name: "Refresh preview" }).click();
    await dialog().getByText("Could not load the deletion preview.", { exact: true }).waitFor();
    assert.equal(await confirm().isDisabled(), true, "failed refresh cannot reuse cached preview");
    previewFailure = false;
    await dialog().getByRole("button", { name: "Refresh preview" }).first().click();
    await fill("q");
    await confirm().click();
    await page.waitForURL(url => url.pathname === "/admin/dashboard/quotes");
    await page.goBack();
    assert.equal(await page.getByRole("heading", { name: "CLEAN-001", exact: true }).count(), 0, "back cannot show deleted cached details");
    removed = new Set();
    await go("/admin/dashboard/quotes");
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await action().click();
    await fill("q");
    const pendingDelete = page.waitForRequest(req => req.method() === "DELETE");
    await confirm().click();
    await pendingDelete;
    await page.goBack();
    await page.getByText("No requests yet", { exact: true }).waitFor();
    assert.ok(new URL(page.url()).pathname === "/admin/dashboard/quotes", "late success must refresh without redirecting an unmounted detail");
    // An interrupted identity operation stays visible and never looks successful.
    removed = new Set(["q"]);
    recovery = true; ambiguous = true;
    await go("/admin/dashboard/users/u");
    await action().click();
    await dialog().getByText(/Recovery warning/).waitFor();
    await fill("u");
    await confirm().click();
    await dialog().getByRole("alert").waitFor();
    await dialog().getByText(/including the sign-in account/).waitFor();
    assert.equal(removed.has("u"), false);
    assert.equal(await dialog().isVisible(), true);
    recovery = false; ambiguous = false; removed = new Set();
    // Same-session role/impersonation changes must close old confirmations and
    // ignore an in-flight preview, even when identity itself stays signed in.
    await go("/admin/dashboard/quotes/q");
    slowPreview = true;
    await action().click();
    const beforeIdentityChange = writes.length;
    impersonated = true;
    await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh-identity")));
    await dialog().waitFor({ state: "hidden" });
    await page.waitForTimeout(650);
    assert.equal(await action().count(), 0);
    assert.equal(writes.length, beforeIdentityChange);
    impersonated = false; slowPreview = false;
    await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh-identity")));
    await action().click();
    await dialog().locator("input[id^='delete-confirm-']").waitFor();
    assert.equal(await dialog().locator("input[id^='delete-confirm-']").inputValue(), "");
    assert.equal(await dialog().locator("textarea").inputValue(), "");
    await page.keyboard.press("Escape");
    for (const mode of ["ordinary", "impersonated", "schema"]) {
      denied = mode === "ordinary"; impersonated = mode === "impersonated"; unavailable = mode === "schema";
      await go("/admin/dashboard/quotes/q");
      await page.getByRole("heading", { name: "CLEAN-001", exact: true }).waitFor();
      if (mode === "schema") await page.getByText("Deletion is not available yet.", { exact: true }).waitFor();
      assert.equal(await action().count(), 0);
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Fixture errors:", errors, "Page:", await page.locator("body").innerText());
    throw error;
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await deletionService.close();
    await pool.end();
    await rm(dir, { recursive: true, force: true });
  }
});
