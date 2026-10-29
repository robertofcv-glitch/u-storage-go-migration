import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { filterMoverFinance, moverFinanceCsv, type MoverFinanceView, type MoverFinanceRow } from "@shared/moverFinance";

test("finance UI filters, sources, export, denial and company/session isolation in English/Spanish at desktop/mobile", { timeout: 150000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "mover-finance-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite, transformWithEsbuild } = await import("vite");
  const mock = `import {useSyncExternalStore} from "react";
    let state={sessionId:"one",data:{user:{id:"finance-reader",activePlatformRole:"accounting",effectivePermissions:["module:payments"]},isImpersonated:false}};
    const listeners=new Set();
    window.financeScope=(allowed,sessionId)=>{state={...state,sessionId,data:{...state.data,user:{...state.data.user,effectivePermissions:allowed?["module:payments"]:["module:companies"]}}};listeners.forEach(fn=>fn())};
    export function useCurrentIdentity(){return useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>state)}`;
  const vite = await createVite({ configFile: false, root: path.resolve("client"),
    plugins: [{ name: "finance-identity", enforce: "pre",
      resolveId(source) { if (source === "@/hooks/useAuth" || source.endsWith("/hooks/useAuth")) return "\0finance-auth.tsx"; },
      async load(id) { if (id === "\0finance-auth.tsx") return (await transformWithEsbuild(mock, "fixture.tsx", { loader: "tsx", jsx: "automatic" })).code; },
    }, react(), tailwindcss()], css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.use(async (req, res, next) => {
    if (!req.headers.accept?.includes("text/html")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/moverFinanceBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const row = (company: string, source: MoverFinanceRow["source"], currency: string): MoverFinanceRow => ({
    id: `${source}:${company}`, source, sourceId: `${company}-source`, quoteId: "private-quote-id", stage: "accepted",
    recordedAt: "2026-10-20T23:30:00Z", periodBasis: "recorded_at", amount: "1234.5678", currency,
    basis: `${company} explicit compensation evidence`, terms: `${company} recorded terms`, current: true,
    internal: false, serviceStage: "completed", serviceWindow: null,
    exceptions: source === "customer_receipt" ? ["customer_context_only"] : ["missing_settlement_basis"],
    earned: null, due: null, settled: null, commission: null, net: null,
  });
  const view = (company: string, filters = {}): MoverFinanceView => ({
    companyId: company, companyName: `Mover ${company}`, internal: false,
    rows: filterMoverFinance([row(company, "sourcing_commitment", "MXN"), row(company, "customer_receipt", "USD")], filters),
    sources: [{ source: "sourcing_commitments", state: "available", reason: "Recorded source" },
      { source: "mover_settlements_adjustments", state: "not_configured", reason: "No authoritative settlement ledger" }],
    totals: null, period: { from: null, to: null, basis: "Source date UTC" },
    missingBasis: { earned: "Unknown recognition basis", due: "Unknown due schedule", settled: "Unknown settlement basis",
      commission: "Not configured contractual commission", net: "Unknown net basis" },
  });
  try {
    for (const [lang, width] of [["en", 1280], ["es", 390]] as const) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(12000);
      const es = lang === "es", errors: string[] = [];
      let unavailable = false, deny = false, financeReads = 0, exportQuery = "";
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/api/**", async route => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/admin/mover-finance/companies") return route.fulfill({ json: { companies: [
          { id: "a", companyName: "Mover A", internal: false }, { id: "b", companyName: "Mover B", internal: false },
        ] } });
        financeReads++;
        const company = url.pathname.includes("/partners/b/") ? "b" : "a";
        if (deny) return route.fulfill({ status: 403, json: {} });
        const filters = Object.fromEntries(url.searchParams.entries());
        const result = view(company, filters);
        if (unavailable) {
          result.rows = [];
          result.sources[0] = { source: "sourcing_commitments", state: "unavailable", reason: "Missing source schema" };
        }
        if (url.pathname.endsWith("/export")) {
          exportQuery = url.search;
          return route.fulfill({ contentType: "text/csv", body: moverFinanceCsv(result) });
        }
        return route.fulfill({ json: result });
      });
      await page.goto(`http://127.0.0.1:${(server.address() as any).port}/?lang=${lang}`);
      await page.getByRole("combobox").click();
      await page.getByRole("option", { name: "Mover A" }).click();
      await page.getByText("1,234.57 MXN", { exact: true }).first().waitFor();
      assert.equal(await page.getByRole("link").count(), 0, "accounting without quotes must not offer quote navigation");
      await page.getByText(es ? "Compromiso de abastecimiento" : "Sourcing commitment", { exact: true }).click();
      await page.getByText("a recorded terms", { exact: true }).first().waitFor();
      assert.ok((await page.textContent("body"))?.includes("Unknown settlement basis"));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      const currency = page.getByRole("combobox").nth(1);
      await currency.click();
      await page.getByRole("option", { name: "MXN", exact: true }).click();
      await page.getByRole("button", { name: es ? "Aplicar filtros" : "Apply filters" }).click();
      await page.getByText(es ? "Recibo del cliente · solo contexto" : "Customer receipt · context only", { exact: true }).waitFor({ state: "detached" });
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: es ? "Exportar CSV" : "Export CSV" }).click();
      await download;
      assert.equal(exportQuery, "?currency=MXN");
      await page.getByRole("combobox").first().click();
      await page.getByRole("option", { name: "Mover B" }).click();
      await page.getByText(es ? "Compromiso de abastecimiento" : "Sourcing commitment", { exact: true }).click();
      await page.getByText("b recorded terms", { exact: true }).first().waitFor();
      assert.equal(await page.getByText("a recorded terms", { exact: true }).count(), 0);
      const beforeDeny = financeReads;
      await page.evaluate(() => (window as any).financeScope(false, "denied-session"));
      await page.waitForTimeout(200);
      assert.equal(financeReads, beforeDeny);
      assert.equal(await page.getByText("b recorded terms", { exact: true }).count(), 0);
      await page.evaluate(() => (window as any).financeScope(true, "fresh-session"));
      unavailable = true;
      await page.getByRole("combobox").first().click();
      await page.getByRole("option", { name: "Mover A" }).click();
      await page.getByText("Missing source schema", { exact: true }).waitFor();
      assert.ok(await page.getByText(es ? "No disponible" : "Unavailable", { exact: true }).count());
      deny = true;
      await page.getByRole("button", { name: es ? "Aplicar filtros" : "Apply filters" }).click();
      // Fresh scope forces a fresh authorized request, not a previous response.
      await page.evaluate(() => (window as any).financeScope(true, "role-changed"));
      await page.getByRole("combobox").first().click();
      await page.getByRole("option", { name: "Mover B" }).click();
      await page.getByText(es ? "Acceso denegado a las finanzas." : "Finance access was denied.", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: es ? "Exportar CSV" : "Export CSV" }).isDisabled(), true);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
