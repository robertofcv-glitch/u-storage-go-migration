import test from "node:test";
import { navigateSalesSection } from "./testSupport/salesNavigation";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT } from "@shared/adminWorkspaces";

const alice = { id: "client-alice", fullName: "Alice fixture", phone: "5512345678", email: "alice@example.test" };
const bob = { id: "client-bob", fullName: "Bob fixture", phone: null, email: "bob@example.test" };

test("assisted customer selection, direct leads and safe retry in English and Spanish", { timeout: 240_000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "assisted-start-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.use(async (req, res, next) => {
    if (!req.path.startsWith("/admin/dashboard")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/assistedAccessBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"],
  });
  const errors: string[] = [];
  const open = async (es = false) => {
    const context = await browser.newContext();
    const state = {
      mode: "success", searchMode: "normal", recoveryMode: "normal", delay: 0, customers: [alice, bob],
      searches: [] as string[], starts: [] as any[], requests: [] as string[], saved: new Map<string, any>(),
      releaseSearch: () => {},
    };
    const delayedSearch = new Promise<void>(resolve => { state.releaseSearch = resolve; });
    await context.route("**/*", async route => {
      const url = new URL(route.request().url()), p = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic-sales" } });
      if (!p.startsWith("/api/")) return route.continue();
      state.requests.push(`${route.request().method()} ${p}`);
      let data: unknown = {};
      if (p === "/api/impersonate/current") data = {
        user: { id: "synthetic-sales", fullName: "Synthetic sales", email: "sales@example.test",
          roles: [{ role: "admin" }], platformRoles: ["commercial"], activePlatformRole: "commercial",
          effectivePermissions: ["module:quotes", "capability:quotes:assisted"] }, isImpersonated: false,
      };
      else if (p === "/api/admin/workspace-layout") data = { layout: DEFAULT_ADMIN_WORKSPACE_LAYOUT };
      else if (p === "/api/partner/companies" || p === "/api/client/companies") data = { companies: [], activeCompanyId: null };
      else if (p === "/api/features") data = { outboundPaused: true, features: {} };
      else if (p === "/api/admin/quotes") data = { quotes: [] };
      else if (p === "/api/admin/quotes/my-sales-results") return route.fulfill({ status: 503, json: { message: "Synthetic results unavailable" } });
      else if (p === "/api/admin/quotes/eligible-owners") data = { teamMembers: [] };
      else if (p.startsWith("/api/admin/assisted-quotes/starts/")) {
        if (state.recoveryMode === "error") return route.fulfill({ status: 503, json: { message: "Failed query SELECT private@example.test" } });
        const saved = state.recoveryMode === "not_found" ? undefined : state.saved.get(decodeURIComponent(p.split("/").at(-1)!));
        data = saved ? { state: "saved", saved: { quoteId: saved.quote.id, quoteNumber: saved.quote.quoteNumber,
          contactName: saved.quote.contactName, canResume: true } } : { state: "not_found" };
      } else if (p === "/api/admin/assisted-quotes/customers") {
        state.searches.push(url.searchParams.get("q") || "");
        if (state.searchMode === "error") return route.fulfill({ status: 503, json: { message: "Failed query SELECT private@example.test" } });
        if (state.searchMode === "stale") {
          if (url.searchParams.get("q") === "Alice") { await delayedSearch; data = { customers: [alice] }; }
          else data = { customers: [bob] };
        } else data = { customers: state.customers };
      } else if (p === "/api/admin/assisted-quotes/drafts" && route.request().method() === "POST") {
        const body = route.request().postDataJSON(); state.starts.push(body);
        if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay));
        if (state.mode === "duplicate") return route.fulfill({
          status: 409, json: { code: "ASSISTED_CUSTOMER_MATCH", outcome: "not_saved", customers: [alice] },
        });
        if (state.mode === "knownFailure") return route.fulfill({
          status: 503, json: { code: "ASSISTED_SAVING_UNAVAILABLE", outcome: "not_saved",
            message: "Failed query SELECT private@example.test params secret",
            supportReference: "11111111-2222-4333-8444-555555555555" },
        });
        let saved = state.saved.get(body.startKey);
        if (saved && JSON.stringify(saved.input) !== JSON.stringify(body)) return route.fulfill({
          status: 409, json: { code: "ASSISTED_START_ALREADY_SAVED", outcome: "not_saved", quoteId: saved.quote.id },
        });
        if (!saved) {
          saved = { input: body, quote: { id: state.saved.size ? `saved-start-${state.saved.size}` : "saved-start",
            quoteNumber: `RK-${String(123 + state.saved.size).padStart(6, "0")}`, isPartial: true,
            contactName: body.customerName, contactEmail: body.customerEmail, contactPhone: body.customerPhone,
            userId: body.customerId || null } };
          state.saved.set(body.startKey, saved);
        }
        if (state.mode === "lost") { state.mode = "success"; return route.abort("failed"); }
        return route.fulfill({ status: 201, json: { quote: saved.quote } });
      } else if (/\/drafts\/[^/]+\/resume$/.test(p)) {
        const id = decodeURIComponent(p.split("/").at(-2)!);
        data = { quote: [...state.saved.values()].find(saved => saved.quote.id === id)?.quote };
      } else if (p === "/api/admin/assisted-quotes/drafts") data = { drafts: [] };
      return route.fulfill({ json: data });
    });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${origin}/admin/dashboard/quotes/assisted${es ? "?lang=es" : ""}`);
    await page.getByRole("heading", { name: es ? "Crear cotización asistida" : "Create assisted quote" }).waitFor();
    const fields = {
      name: page.getByPlaceholder(es ? "Nombre y apellido" : "Name and surname"),
      phone: page.getByPlaceholder("+52 55..."), email: page.getByPlaceholder("cliente@correo.com"),
      search: page.getByRole("textbox", { name: es ? "Buscar cliente existente" : "Search existing customer", exact: true }),
      start: page.getByRole("button", { name: es ? "Empezar cotización" : "Start quote", exact: true }),
    };
    return { context, page, state, fields };
  };
  try {
    for (const es of [false, true]) await t.test(`public Iniciada restores the same customer and saved route (${es ? "es" : "en"})`, async () => {
      const { context, page, state } = await open(es);
      try {
        state.saved.set("synthetic-public-start", { quote: {
          id: "saved-public", quoteNumber: "RK-SYNTHETIC", quoteOrigin: "public", isPartial: true,
          userId: alice.id, createdByAdminId: null, actingEmployeeId: null,
          contactName: alice.fullName, contactEmail: alice.email, contactPhone: alice.phone,
          fromAddress: "Saved synthetic public origin", toAddress: "Saved synthetic public destination",
          homeSize: "medium", inventoryItems: [{ name: "Retained synthetic chair", quantity: 2, room: "living" }],
          moveAvailabilityStart: "2035-01-01", moveAvailabilityEnd: "2035-01-03",
          preferredMoveDates: ["2035-01-02"],
        } });
        await page.goto(`${origin}/admin/dashboard/quotes/assisted/saved-public?lang=${es ? "es" : "en"}`);
        await page.getByRole("heading", { name: alice.fullName, exact: true }).waitFor();
        await page.getByText(es ? "Iniciada" : "Started", { exact: true }).first().waitFor();
        const body = await page.locator("body").innerText();
        assert.match(body, es ? /solicitud pública/i : /public request/i);
        assert.match(body, /RK-SYNTHETIC/);
        await page.waitForFunction(() => [...document.querySelectorAll("input")].some(input => input.value === "Saved synthetic public origin"));
        assert.equal(state.starts.length, 0, "continuing never creates a replacement or customer account");
        assert.ok(state.requests.includes("POST /api/admin/assisted-quotes/drafts/saved-public/resume"));
        assert.equal(state.requests.some(request => /finalize|register|sign-up/.test(request)), false);
      } finally { await context.close(); }
    });
    await t.test("new creation keeps its canonical identity, origin URL and Back destination after refresh", async () => {
      const { context, page, state, fields: f } = await open();
      try {
        const originUrl = "/admin/dashboard/assisted-sales?lang=en&source=synthetic";
        await page.goto(origin + originUrl);
        await page.getByRole("button", { name: "New assisted sale", exact: true }).click();
        await f.name.fill("Canonical synthetic lead"); await f.email.fill("canonical@example.test");
        await f.start.click();
        await page.getByRole("heading", { name: "Canonical synthetic lead", exact: true }).waitFor();
        assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes/assisted/saved-start");
        await page.reload();
        await page.getByRole("heading", { name: "Canonical synthetic lead", exact: true }).waitFor();
        assert.equal(state.starts.length, 1, "refresh resumes, never starts a replacement");
        assert.equal(state.saved.size, 1);
        await page.getByRole("button", { name: "Back", exact: true }).click();
        assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, originUrl);
      } finally { await context.close(); }
    });
    await t.test("selection fills all fields; clearing and switching remove the old identity and contact", async () => {
      const { context, page, state, fields: f } = await open();
      try {
        await f.name.fill("Old unsaved contact"); await f.phone.fill("5599999999"); await f.email.fill("old@example.test");
        await f.search.fill("Alice"); await page.getByRole("button", { name: "Search", exact: true }).click();
        await page.getByRole("button", { name: /Alice fixture/ }).click();
        assert.equal(await f.name.inputValue(), alice.fullName); assert.equal(await f.phone.inputValue(), alice.phone);
        assert.equal(await f.email.inputValue(), alice.email);
        await page.getByRole("status").filter({ hasText: "Selected client: Alice fixture" }).waitFor();
        await page.getByRole("button", { name: "Change client / new lead" }).click();
        for (const field of [f.name, f.phone, f.email]) assert.equal(await field.inputValue(), "");
        await f.search.fill("Bob"); await page.getByRole("button", { name: "Search", exact: true }).click();
        await page.getByRole("button", { name: /Bob fixture/ }).click();
        assert.equal(await f.name.inputValue(), bob.fullName); assert.equal(await f.phone.inputValue(), "");
        assert.equal(await f.email.inputValue(), bob.email);
        await f.start.click(); await page.getByRole("heading", { name: bob.fullName }).waitFor();
        assert.equal(state.starts[0].customerId, bob.id); assert.equal(state.starts[0].customerPhone, undefined);
        assert.equal(state.searches.length, 2, "Only the two explicit searches");
        await page.goto(`${origin}/admin/dashboard/quotes/assisted/saved-start`);
        await page.getByRole("heading", { name: bob.fullName }).waitFor();
      } finally { await context.close(); }
    });
    await t.test("a new lead needs only valid contact data; rapid clicks send one request and no mandatory search", async () => {
      const { context, page, state, fields: f } = await open();
      try {
        assert.equal(await f.start.isDisabled(), true);
        await f.name.fill("Manual synthetic lead"); await f.phone.fill("abc");
        assert.equal(await f.start.isDisabled(), true);
        await f.phone.fill(""); await f.email.fill("new@example.test");
        assert.equal(await f.start.isEnabled(), true);
        state.delay = 150;
        await f.start.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
        await page.getByRole("heading", { name: "Manual synthetic lead" }).waitFor();
        assert.equal(state.starts.length, 1); assert.equal(state.searches.length, 0);
        assert.equal(state.starts[0].customerId, undefined);
        assert.match(state.starts[0].startKey, /^[a-f0-9-]{36}$/);
        assert.equal(state.requests.some(request => /register|sign-up|users/.test(request)), false);
      } finally { await context.close(); }
    });
    for (const separate of [false, true]) await t.test(`an exact match can be ${separate ? "kept as a separate lead" : "associated explicitly"}`, async () => {
      const { context, page, state, fields: f } = await open();
      try {
        state.mode = "duplicate"; await f.name.fill("Typed lead"); await f.email.fill(alice.email); await f.start.click();
        await page.getByRole("alert").filter({ hasText: "We found an exact match" }).waitFor();
        assert.equal(state.saved.size, 0); assert.equal(await f.name.inputValue(), "Typed lead");
        state.mode = "success";
        if (separate) await page.getByRole("button", { name: "Create separate lead" }).click();
        else await page.getByRole("button", { name: /Alice fixture/ }).click();
        await f.start.click(); await page.getByRole("heading", { name: separate ? "Typed lead" : alice.fullName }).waitFor();
        assert.equal(state.starts[1].confirmNewLead, separate);
        assert.equal(state.starts[1].customerId, separate ? undefined : alice.id);
        assert.equal(state.searches.length, 0);
      } finally { await context.close(); }
    });
    await t.test("search failure is not reported as no results and does not block manual capture", async () => {
      const { context, page, state, fields: f } = await open();
      try {
        state.searchMode = "error"; await f.search.fill("Alice"); await page.getByRole("button", { name: "Search", exact: true }).click();
        await page.getByRole("alert").filter({ hasText: "Client search is unavailable" }).waitFor();
        assert.doesNotMatch(await page.locator("body").innerText(), /SELECT|private@example|No clients found/);
        await f.name.fill("Search-independent lead"); await f.phone.fill("5599999999"); await f.start.click();
        await page.getByRole("heading", { name: "Search-independent lead" }).waitFor();
        assert.equal(state.searches.length, 1);
      } finally { await context.close(); }
    });
    await t.test("late search responses cannot replace newer results", async () => {
      const { context, page, state, fields: f } = await open();
      try {
        state.searchMode = "stale"; await f.search.fill("Alice");
        const firstRequest = page.waitForRequest(request => request.url().includes("/customers?q=Alice"));
        await page.getByRole("button", { name: "Search", exact: true }).click(); await firstRequest;
        await f.search.fill("Bob"); await page.getByRole("button", { name: "Search", exact: true }).click();
        await page.getByRole("button", { name: /Bob fixture/ }).waitFor();
        const finished = page.waitForResponse(response => response.url().includes("/customers?q=Alice"));
        state.releaseSearch(); await finished;
        assert.equal(await page.getByRole("button", { name: /Alice fixture/ }).count(), 0);
        assert.equal(await page.getByRole("button", { name: /Bob fixture/ }).count(), 1);
        state.searchMode = "normal"; state.customers = [];
        await f.search.fill("Nobody"); await page.getByRole("button", { name: "Search", exact: true }).click();
        await page.getByRole("status").filter({ hasText: "No clients found" }).waitFor();
      } finally { state.releaseSearch(); await context.close(); }
    });
    for (const es of [false, true]) await t.test(`known saving failure preserves inputs and shows safe ${es ? "Spanish" : "English"} guidance`, async () => {
      const { context, page, state, fields: f } = await open(es);
      try {
        state.mode = "knownFailure"; await f.name.fill("Retained synthetic contact"); await f.phone.fill("5599999999");
        await f.start.click();
        await page.getByRole("alert").filter({ hasText: es ? "No se puede guardar" : "Saving is temporarily unavailable" }).waitFor();
        assert.equal(await f.name.inputValue(), "Retained synthetic contact"); assert.equal(await f.phone.inputValue(), "5599999999");
        assert.doesNotMatch(await page.locator("body").innerText(), /SELECT|params|private@example|secret/);
        assert.match(await page.getByRole("alert").innerText(), /11111111-2222-4333-8444-555555555555/);
        state.mode = "success"; await f.start.click();
        await page.getByRole("heading", { name: "Retained synthetic contact" }).waitFor();
        assert.equal(state.starts[0].startKey, state.starts[1].startKey);
      } finally { await context.close(); }
    });
    for (const reload of [false, true]) await t.test(`a lost successful response recovers the same draft${reload ? " after reload" : ""}`, async () => {
      const { context, page, state, fields: f } = await open();
      try {
        state.mode = "lost"; await f.name.fill("Unconfirmed synthetic contact"); await f.phone.fill("5599999999"); await f.start.click();
        await page.getByRole("alert").filter({ hasText: "We couldn't confirm the save" }).waitFor();
        assert.equal(state.saved.size, 1);
        if (reload) {
          await page.reload();
        } else {
          assert.equal(await f.name.isDisabled(), true);
          await page.getByRole("button", { name: "Recover quote", exact: true }).click();
        }
        await page.getByRole("button", { name: "Open Started quote", exact: true }).waitFor();
        if (reload) assert.equal(await f.name.inputValue(), "", "Recovery needs no reconstructed customer data");
        await page.getByRole("button", { name: "Open Started quote", exact: true }).click();
        await page.getByRole("heading", { name: "Unconfirmed synthetic contact" }).waitFor();
        assert.equal(state.saved.size, 1); assert.equal(state.starts.length, 1, "Key-only lookup does not issue another start");
        assert.equal(await page.evaluate(() => sessionStorage.getItem("ruku_assisted_start_key")), null);
      } finally { await context.close(); }
    });
    await t.test("after a lost response, checking Quotes and acknowledging the saved start permits different input in the same tab", async () => {
      const { context, page, state, fields: f } = await open();
      try {
        state.mode = "lost"; await f.name.fill("Original lost response"); await f.phone.fill("5599999999"); await f.start.click();
        await page.getByRole("alert").filter({ hasText: "We couldn't confirm the save" }).waitFor();
        await page.goto(`${origin}/admin/dashboard/quotes`);
        await navigateSalesSection(page, "assisted-sales");
        await page.getByRole("button", { name: "New assisted sale" }).click();
        await page.getByRole("button", { name: "Acknowledge saved quote and start another" }).click();
        assert.equal(await f.name.inputValue(), "");
        assert.equal(await page.evaluate(() => sessionStorage.getItem("ruku_assisted_start_key")), null);
        await f.name.fill("Different newly acknowledged lead"); await f.phone.fill("5588888888"); await f.start.click();
        await page.getByRole("heading", { name: "Different newly acknowledged lead" }).waitFor();
        assert.equal(state.saved.size, 2); assert.equal(state.starts.length, 2);
        assert.notEqual(state.starts[0].startKey, state.starts[1].startKey);
        assert.equal([...state.saved.values()][0].quote.contactName, "Original lost response");
      } finally { await context.close(); }
    });
    await t.test("a not-yet-visible prior start keeps its key; changed input resolves the saved draft rather than trapping or duplicating", async () => {
      const { context, page, state, fields: f } = await open();
      try {
        state.mode = "lost"; await f.name.fill("Original delayed start"); await f.phone.fill("5599999999"); await f.start.click();
        await page.getByRole("alert").filter({ hasText: "We couldn't confirm the save" }).waitFor();
        state.recoveryMode = "not_found"; await page.reload();
        await page.getByRole("status").filter({ hasText: "No saved start was found" }).waitFor();
        assert.equal(await page.evaluate(() => sessionStorage.getItem("ruku_assisted_start_key")), state.starts[0].startKey);
        await f.name.fill("Different input after reload"); await f.phone.fill("5588888888");
        state.recoveryMode = "normal"; await f.start.click();
        await page.getByRole("status").filter({ hasText: "A previous start is already saved" }).waitFor();
        assert.equal(state.saved.size, 1); assert.equal(state.starts[1].startKey, state.starts[0].startKey);
        await page.getByRole("button", { name: "Acknowledge saved quote and start another" }).click();
        await f.name.fill("Different input after reload"); await f.phone.fill("5588888888"); await f.start.click();
        await page.getByRole("heading", { name: "Different input after reload" }).waitFor();
        assert.equal(state.saved.size, 2); assert.notEqual(state.starts[2].startKey, state.starts[0].startKey);
      } finally { await context.close(); }
    });
    await t.test("failed key-only recovery remains actionable and never exposes database errors", async () => {
      const { context, page, state, fields: f } = await open();
      try {
        state.mode = "lost"; await f.name.fill("Recoverable contact"); await f.phone.fill("5599999999"); await f.start.click();
        await page.getByRole("alert").filter({ hasText: "We couldn't confirm the save" }).waitFor();
        state.recoveryMode = "error"; await page.reload();
        await page.getByRole("alert").filter({ hasText: "We couldn't check the previous start" }).waitFor();
        assert.doesNotMatch(await page.locator("body").innerText(), /SELECT|private@example/);
        assert.equal(await f.name.isDisabled(), true);
        state.recoveryMode = "normal"; await page.getByRole("button", { name: "Recover quote", exact: true }).click();
        await page.getByRole("button", { name: "Open Started quote", exact: true }).click();
        await page.getByRole("heading", { name: "Recoverable contact" }).waitFor();
        assert.equal(state.saved.size, 1); assert.equal(state.starts.length, 1);
      } finally { await context.close(); }
    });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
