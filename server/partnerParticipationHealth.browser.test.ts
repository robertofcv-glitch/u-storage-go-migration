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

test("unavailable participation setup is explicit and read-only in ES/EN, with directory and history intact", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "participation-health-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const fixtureModules: Record<string, string> = {
    "@/hooks/useAuth": `export function useCurrentIdentity() { return {sessionId:"fixture-health-session",data:{user:{id:"fixture-operator",activePlatformRole:"super_admin",effectivePermissions:["*"]},isImpersonated:false}}; }`,
    "@/components/mover/PartnerFleetManager": "export const PartnerFleetManager=()=>null;",
    "@/pages/mover/MoverDrivers": "export default ()=>null;",
    "@/pages/mover/MoverCalendar": "export default ()=>null;",
  };
  const vite = await createVite({ configFile: false, root: path.resolve("client"),
    plugins: [{ name: "participation-health-fixtures", enforce: "pre",
      resolveId(source) {
        const key = Object.keys(fixtureModules).find(name => source === name ||
          [name.slice(1), `${name.slice(1)}.ts`, `${name.slice(1)}.tsx`].some(suffix => source.endsWith(suffix)));
        if (key) return `\0${key}`;
      },
      load(id) { if (id.startsWith("\0")) return fixtureModules[id.slice(1)]; },
    }, react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get(["/admin/dashboard/partners", "/admin/dashboard/partners/:partnerId"], async (req, res) =>
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/partnerParticipationHealthBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  try {
    for (const lang of ["en", "es"]) for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(15_000);
      const errors: string[] = []; page.on("pageerror", error => { errors.push(error.message); console.error("Fixture browser error:", error.message); });
      let unavailable = true, writes = 0;
      const partner = () => ({
        id: "fixture-partner", companyName: "Synthetic Mover", companyId: "fixture-company", companyActive: true,
        partnerStatus: "active", isInternal: false, serviceAreas: ["CDMX"],
        participation: { reviewed: false, enabled: false, directAllocation: false, bidding: false, version: 0 },
        eligibleDirectAllocation: false, eligibleBidding: false,
        ...(unavailable ? { participationAvailable: false } : {}),
      });
      await page.route("**/api/admin/operations/partners**", async route => {
        if (route.request().method() !== "GET") { writes++; return route.fulfill({ status: 409, json: { message: "Blocked" } }); }
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith("/readiness")) return route.fulfill({ status: 503, json: { message: "Unavailable" } });
         if (path.endsWith("/work")) return route.fulfill({ json: {
           companyId: "fixture-partner", counts: { bidding: 0, direct: 0, upcoming: 1, in_progress: 0, history: 0 },
           facts: { invitations: 0, selectedCommitments: 0, acceptedCommitments: 0, paidBookings: 0, acceptedAssignments: 1 },
           eligibility: { directAllocation: false, bidding: false, issues: ["Participation setup unavailable"] },
           items: [{ id: "fixture-assignment", kind: "assignment", quoteId: "fixture-quote", folio: "fixture-quote",
             group: "upcoming", status: "accepted", method: null, selected: false, sourcingAccepted: false,
             paidBooking: false, assignmentStatus: "accepted", issue: "partner_ineligible", resolution: "operations_review",
             href: "/admin/dashboard/quotes/fixture-quote" }],
           impact: [],
         } });
        if (path.endsWith("/commitments")) return route.fulfill({ json: { bids: [], services: [], assignments: [{ id: "fixture-assignment", quoteId: "fixture-quote", status: "accepted" }] } });
        const detail = path.endsWith("/fixture-partner");
        return route.fulfill({ json: detail ? { partner: partner(), legacyProfileAccess: false,
          commitments: { bids: [], services: [], assignments: [{ id: "fixture-assignment", quoteId: "fixture-quote", status: "accepted" }] } }
          : { partners: [partner()] } });
      });
      const base = `http://127.0.0.1:${address.port}/admin/dashboard/partners`;
      const warning = lang === "es" ? /configuración opcional de participación no está disponible/ : /Optional participation configuration is unavailable/;
      await page.goto(`${base}?lang=${lang}`);
      await page.getByText("Synthetic Mover", { exact: true }).waitFor();
      await page.goto(`${base}/fixture-partner?lang=${lang}`);
      await page.getByText(warning).first().waitFor();
      const save = page.getByRole("button", { name: lang === "es" ? "Guardar configuración" : "Save configuration", exact: true });
      assert.equal(await save.isDisabled(), true);
      // Optional participation readiness governs these four sourcing settings,
      // not unrelated lifecycle controls elsewhere in the partner workspace.
      // Assert each participation control by its accessible identity, not a
      // page-wide count that also includes other company settings.
      const participationLabels = lang === "es"
        ? ["Elegible para nuevas oportunidades", "Asignación directa", "Ofertas competitivas", "Flota interna"]
        : ["Eligible for new opportunities", "Direct allocation", "Competitive bidding", "Internal fleet"];
      for (const name of participationLabels) {
        const control = page.getByRole("switch", { name, exact: true });
        assert.equal(await control.count(), 1);
        assert.equal(await control.isDisabled(), true);
      }
      await page.getByRole("link", { name: lang === "es" ? "Trabajos" : "Jobs", exact: true }).click();
       await page.getByText("fixture-quote", { exact: true }).waitFor();
       await page.locator('a[href="/admin/dashboard/quotes/fixture-quote"]').waitFor();
      assert.equal(writes, 0);
      unavailable = false;
      await page.goto(`${base}/fixture-partner?lang=${lang}`);
      await page.getByRole("button", { name: lang === "es" ? "Guardar configuración" : "Save configuration", exact: true }).waitFor();
      assert.equal(await save.isEnabled(), true, "Omitted flag preserves ordinary unreviewed-partner behavior");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
