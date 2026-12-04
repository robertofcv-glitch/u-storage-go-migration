import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

test("Services Kanban bounds the persistent shell and scrolls stages independently", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-board-scroll-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "vite"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get(["/admin/dashboard/services", "/admin/dashboard/service-overview", "/admin/dashboard/service-stages"], async (req, res) =>
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root" data-persistent-dashboard></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  let mode: "rows" | "empty" | "error" | "loading" = "rows", writes = 0;
  let releaseLoading: (() => void) | undefined;
  const rows = [...Array.from({ length: 60 }, (_, i) => ({
    id: `service-${i}`, serviceNumber: `USG-${String(i).padStart(6, "0")}`, customerName: `Cliente ${i}`,
    stage: i < 30 ? "preparing" : "confirmed", serviceDate: "2026-12-01",
    snapshot: { moveDate: "2026-12-01" }, alerts: ["existing_alert"],
  })), { id: "historical", serviceNumber: "USG-999999", customerName: "Historical customer", stage: "retained_custom_stage", snapshot: {}, alerts: [] }];
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return url.origin === origin ? route.continue() : route.abort();
    if (route.request().method() !== "GET") { writes++; return route.fulfill({ json: {} }); }
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: {
      id: "staff-fixture", fullName: "Staff fixture", email: "staff@example.test",
      roles: [{ role: "admin" }], activePlatformRole: "custom", effectivePermissions: ["*"],
    } } });
    if (p === "/api/admin/services") {
      if (mode === "loading") await new Promise<void>(resolve => { releaseLoading = resolve; });
      return mode === "error" ? route.fulfill({ status: 500, json: {} })
        : route.fulfill({ json: { services: mode === "empty" ? [] : rows } });
    }
    if (p.endsWith("/numbering-compatibility")) return route.fulfill({ json: { historical_unnumbered: 1, installed: false, sequence_installed: false } });
    return route.fulfill({ json: [] });
  });
  const boardUrl = `${origin}/admin/dashboard/services?lang=es&workspace=admin-operations&view=board`;
  const checkDocument = async () => {
    const geometry = await page.evaluate(() => {
      window.scrollTo(10000, 10000);
      return { x: scrollX, y: scrollY, height: document.scrollingElement!.scrollHeight, width: document.scrollingElement!.scrollWidth, viewport: innerHeight, viewportWidth: innerWidth };
    });
    assert.ok(geometry.x === 0 && geometry.y === 0 && geometry.height <= geometry.viewport + 1 && geometry.width <= geometry.viewportWidth + 1, JSON.stringify(geometry));
  };
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(boardUrl);
    await page.getByRole("button", { name: /USG-000000/ }).waitFor();
    assert.equal(await page.evaluate(() => document.compatMode), "CSS1Compat");
    const shell = await page.locator("main").elementHandle();
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 1024, height: 600 }]) {
      await page.setViewportSize(viewport);
      await checkDocument();
      const first = page.locator('[aria-labelledby="service-column-confirmed"].sales-kanban-cards');
      const second = page.locator('[aria-labelledby="service-column-preparing"].sales-kanban-cards');
      await first.evaluate(el => { el.scrollTop = 0; });
      await second.evaluate(el => { el.scrollTop = 0; });
      const headerTop = await page.locator("#service-column-preparing").evaluate(el => el.getBoundingClientRect().top);
      const searchTop = await page.getByRole("textbox", { name: "Buscar servicios" }).evaluate(el => el.getBoundingClientRect().top);
      await second.hover();
      await page.mouse.wheel(0, 400);
      await page.waitForFunction(() => document.querySelector("#service-column-preparing")!.parentElement!.nextElementSibling!.scrollTop > 0);
      assert.equal(await first.evaluate(el => el.scrollTop), 0);
      assert.equal(await page.locator("#service-column-preparing").evaluate(el => el.getBoundingClientRect().top), headerTop);
      assert.equal(await page.getByRole("textbox", { name: "Buscar servicios" }).evaluate(el => el.getBoundingClientRect().top), searchTop);
      await second.getByRole("button").nth(28).focus();
      await page.keyboard.press("Tab");
      const focused = await second.getByRole("button").last().evaluate(el => {
        const r = el.getBoundingClientRect(), bounds = el.parentElement!.getBoundingClientRect();
        return { active: el === document.activeElement, top: r.top, bottom: r.bottom, boundsTop: bounds.top, boundsBottom: bounds.bottom,
          shadow: getComputedStyle(el).boxShadow };
      });
      assert.ok(focused.active && focused.top >= focused.boundsTop - 1 && focused.bottom <= focused.boundsBottom + 1 &&
        focused.shadow !== "none", `Tab reveals the last card and its focus ring inside its own column: ${JSON.stringify(focused)}`);
      await page.keyboard.press("Tab");
      await checkDocument();
      await page.getByRole("heading", { name: "Servicios", exact: true }).hover();
      await page.mouse.wheel(0, 900);
      await checkDocument();
      const last = page.getByRole("button", { name: /USG-999999/ });
      await last.focus();
      await page.waitForFunction(() => {
        const el = document.querySelector('[aria-labelledby="service-column-unclassified"].sales-kanban-cards button')!;
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.top >= 64 && r.bottom <= innerHeight;
      });
      const boardBottom = await page.locator(".services-board-results").evaluate(el => el.getBoundingClientRect().bottom);
      assert.ok(boardBottom >= viewport.height - 24 && boardBottom <= viewport.height, `results reach viewport bottom: ${boardBottom}`);
    }
    await page.setViewportSize({ width: 1920, height: 1000 });
    const horizontal = page.locator(".services-kanban-scroll");
    await horizontal.focus();
    await horizontal.press("Home");
    await page.waitForFunction(() => document.querySelector(".services-kanban-scroll")!.scrollLeft <= 3);
    await page.getByRole("button", { name: "Etapas siguientes", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".services-kanban-scroll")!.scrollLeft > 100);
    await horizontal.focus();
    await horizontal.press("End");
    await page.waitForTimeout(1000);
    const endGeometry = await horizontal.evaluate(el => {
      const last = el.querySelector(".sales-kanban-column:last-child")!;
      return { scrollLeft: el.scrollLeft, width: el.clientWidth, scrollWidth: el.scrollWidth,
        board: el.getBoundingClientRect().toJSON(), last: last.getBoundingClientRect().toJSON() };
    });
    assert.ok(endGeometry.scrollLeft > 0 && endGeometry.last.right <= endGeometry.board.right &&
      endGeometry.last.left >= endGeometry.board.left, `End reaches final stage: ${JSON.stringify(endGeometry)}`);
    await horizontal.press("Home");
    await page.waitForFunction(() => document.querySelector(".services-kanban-scroll")!.scrollLeft <= 3);
    const widthBefore = await page.locator(".services-board-page").evaluate(el => el.clientWidth);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await page.waitForTimeout(350);
    assert.ok(await page.locator(".services-board-page").evaluate(el => el.clientWidth) > widthBefore + 150);
    await checkDocument();
    // Positioned accessibility descendants must remain within the column.
    await page.locator('[aria-labelledby="service-column-preparing"].sales-kanban-cards').locator("button").last().evaluate(el => {
      const span = document.createElement("span"); span.className = "sr-only"; span.textContent = "Accessible date context"; el.append(span);
    });
    await checkDocument();
    const search = page.getByRole("textbox", { name: "Buscar servicios" });
    await search.fill("does-not-exist");
    await page.getByText("No hay servicios para este filtro.", { exact: true }).waitFor();
    await checkDocument();
    await search.fill("Cliente 0");
    await page.getByRole("button", { name: /USG-000000/ }).waitFor();
    await page.getByRole("combobox", { name: "Filtrar servicios" }).click();
    await page.getByRole("option", { name: "Preparación Experiencia del Cliente", exact: true }).click();
    assert.equal(new URL(page.url()).searchParams.get("stage"), "preparing");
    await page.getByRole("button", { name: "Lista", exact: true }).click();
    await page.getByRole("table").waitFor();
    assert.equal(await page.locator(".services-board-layout").count(), 1, "list and board retain the same full-height shell");
    const tableViewport = page.getByRole("region", { name: "Recorrer tabla de servicios", exact: true });
    const tableBounds = await tableViewport.boundingBox();
    assert.ok(tableBounds && tableBounds.height > 200 && tableBounds.y + tableBounds.height <= (page.viewportSize()!.height + 1),
      "the table uses the available results height without escaping the viewport");
    await search.fill("");
    await page.getByRole("row").last().waitFor();
    await tableViewport.focus();
    await tableViewport.press("Control+End");
    await page.waitForFunction(() => document.querySelector(".services-table-workspace > [role=region]")!.scrollTop > 0);
    await checkDocument();
    await search.fill("Cliente 0");
    assert.ok(await shell!.evaluate(el => el === document.querySelector("main")), "query changes retain the outer shell");
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    assert.equal(new URL(page.url()).searchParams.get("search"), "Cliente 0");
    await page.goto(boardUrl);
    await page.getByRole("button", { name: /USG-000000/ }).waitFor();
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/services-board-desktop.png" });
    // Explicit small-screen fallback must keep controls and card keyboard targets reachable.
    for (const viewport of [{ width: 390, height: 844 }, { width: 640, height: 360 }]) {
      await page.setViewportSize(viewport);
      const style = await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      for (const control of [
        page.getByRole("textbox", { name: "Buscar servicios" }),
        page.getByRole("combobox", { name: "Filtrar servicios" }),
      ]) {
        await control.focus();
        const bounds = await control.boundingBox();
        const header = await page.locator(".services-board-frame > header").boundingBox();
        assert.ok(bounds && header && bounds.y >= header.y + header.height && bounds.y + bounds.height <= viewport.height + 1,
          `enlarged-text controls remain visible: ${JSON.stringify(bounds)}`);
      }
      const last = page.getByRole("button", { name: /USG-999999/ });
      await last.focus();
      await page.waitForTimeout(400);
      const r = await last.boundingBox();
      await page.screenshot({ path: `generated-artifacts/services-board-large-text-${viewport.width}.png` });
      assert.ok(r && r.x >= 0 && r.x + r.width <= viewport.width + 1 && r.y < viewport.height && r.y + r.height > 0,
        `focused card intersects the viewport: ${JSON.stringify(viewport)}: ${JSON.stringify(r)}`);
      // A 200%-text card may exceed a short window. Both ends must still
      // be readable through the explicit document/column scrolling fallback.
      for (const part of [last.locator("span").first(), last.locator("p").last()]) {
        await part.evaluate(el => el.scrollIntoView({ block: "center", inline: "nearest" }));
        const bounds = await part.boundingBox();
        assert.ok(bounds && bounds.y >= 64 && bounds.y + bounds.height <= viewport.height + 1,
          `card text remains reachable: ${JSON.stringify(bounds)}`);
      }
      const overflow = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth, viewport: innerWidth,
        elements: [...document.querySelectorAll<HTMLElement>("body *")].filter(el => {
          const r = el.getBoundingClientRect();
          return r.right > innerWidth + 1 && getComputedStyle(el).position !== "fixed" &&
            !el.closest(".services-kanban-scroll") && !el.closest("aside");
        }).map(el => ({ tag: el.tagName, class: el.className, right: el.getBoundingClientRect().right })).slice(0, 12),
      }));
      assert.ok(overflow.width <= overflow.viewport + 1, JSON.stringify(overflow));
      await style.evaluate(el => el.remove());
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction(() => !document.querySelector(".services-board-document-fallback"));
    await checkDocument();
    for (const state of ["loading", "error", "empty"] as const) {
      mode = state;
      await page.goto(boardUrl);
      if (state === "loading") {
        await page.getByLabel("Cargando servicios", { exact: true }).waitFor();
        await checkDocument();
        mode = "error"; releaseLoading?.();
      }
      if (state !== "empty") {
        await page.getByTestId("services-load-error").waitFor();
        await checkDocument();
        mode = "rows";
        await page.getByTestId("services-retry").click();
        await page.getByRole("button", { name: /USG-000000/ }).waitFor();
      } else await page.getByText("No hay servicios para este filtro.", { exact: true }).waitFor();
      await checkDocument();
    }
    for (const destination of ["service-overview", "service-stages"]) {
      await page.goto(`${origin}/admin/dashboard/${destination}?view=board&lang=es`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      assert.equal(await page.locator(".services-board-layout").count(), 0);
    }
    assert.equal(writes, 0); assert.deepEqual(errors, []);
  } finally {
    releaseLoading?.();
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
