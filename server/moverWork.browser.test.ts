import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import express from "express";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import type { MoverWork, MoverWorkItem } from "@shared/moverWork";

function fixture(companyId: string): MoverWork {
  const item = (id: string, group: MoverWorkItem["group"], resolution: MoverWorkItem["resolution"], href: string,
    extras: Partial<MoverWorkItem> = {}): MoverWorkItem => ({
    id, kind: group === "bidding" ? "invitation" : group === "upcoming" ? "assignment" : "commitment",
    group, quoteId: `quote-${id}`, folio: `${companyId}-${id.toUpperCase()}`, status: "synthetic_status",
    method: null, selected: false, sourcingAccepted: false, paidBooking: false, assignmentStatus: null,
    issue: null, resolution, href, ...extras,
  });
  const bidding = item("bid-1", "bidding", "respond_bid", "/admin/dashboard/quotes/quote-bid?tab=sourcing");
  const direct = item("direct-1", "direct", "commercial_review", "/admin/dashboard/quotes/quote-direct", {
    issue: "Synthetic proposal has no protected final offer.", selected: true,
  });
  const upcoming = item("upcoming-1", "upcoming", "respond_assignment", "/admin/dashboard/quotes/quote-upcoming", {
    assignmentId: "assignment-upcoming",
  });
  const active = item("active-1", "in_progress", "service_detail", "/admin/dashboard/partners/company-a?section=jobs&serviceId=service-1", {
    kind: "service", serviceId: "service-1", selected: true, sourcingAccepted: true, paidBooking: true,
    assignmentStatus: "accepted",
  });
  const history = item("history-1", "history", "read_only", "/admin/dashboard/quotes/quote-history");
  const impactCommercial = { ...direct, issue: "Synthetic sent proposal is unprotected.", resolution: "commercial_review" as const };
  const impactOperations = item("obligation-1", "history", "operations_review", "/admin/dashboard/quotes/quote-obligation", {
    issue: "Synthetic accepted and paid work must be reviewed.", sourcingAccepted: true, paidBooking: true,
    assignmentStatus: "accepted",
  });
  return {
    companyId,
    counts: { bidding: 1, direct: 1, upcoming: 1, in_progress: 1, history: 1 },
    facts: { invitations: 11, selectedCommitments: 8, acceptedCommitments: 5, paidBookings: 3, acceptedAssignments: 4 },
    items: [bidding, direct, upcoming, active, history],
    eligibility: { directAllocation: false, bidding: true, issues: ["Synthetic eligibility issue."] },
    impact: [impactCommercial, impactOperations],
  };
}

test("MoverWorkBoard admin scope, bilingual responsive facts, impact, links, errors and company reset", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "mover-work-browser-"));
  const app = express();
  const server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const fixtureMocks = {
    name: "synthetic-mover-work-hooks",
    enforce: "pre" as const,
    resolveId(source: string) {
      if (source === "@/contexts/PartnerCompanyContext" || source.endsWith("/contexts/PartnerCompanyContext")) return "\0mover-work-company";
      if (source === "@/hooks/usePartnerRequest" || source.endsWith("/hooks/usePartnerRequest")) return "\0mover-work-request";
    },
    load(id: string) {
      if (id === "\0mover-work-company") return `export function usePartnerCompany(){throw new Error("Admin work must not require a partner provider")}`;
      if (id === "\0mover-work-request") return `export function usePartnerRequest(){throw new Error("Admin work must not require a partner provider")}`;
    },
  };
  const vite = await createVite({
    configFile: false, root: path.resolve("client"), cacheDir: path.join(directory, "cache"),
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    plugins: [fixtureMocks, (await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/moverWorkBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  let failNext = false;
  let holdCompanyB = false;
  let releaseCompanyB: (() => void) | undefined;
  const requests: string[] = [];
  try {
    for (const language of ["en", "es"]) for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(12_000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/api/admin/operations/partners/*/work", async route => {
        const url = new URL(route.request().url());
        requests.push(url.pathname);
        const companyId = url.pathname.split("/").slice(-2)[0];
        if (companyId === "company-b" && holdCompanyB) await new Promise<void>(resolve => { releaseCompanyB = resolve; });
        if (failNext) {
          failNext = false;
          return route.fulfill({ status: 503, json: { message: "Synthetic work unavailable" } });
        }
        return route.fulfill({ json: fixture(companyId) });
      });
      await page.goto(`http://127.0.0.1:${address.port}/?lang=${language}`);
      await page.evaluate(async lang => { await (window as any).__setMoverWorkLanguage(lang); }, language);
      await page.getByTestId("mover-work-board").waitFor();
      const text = language === "es" ? {
        stage: ["Licitaciones", "Propuestas directas", "Próximos", "En curso", "Historial"],
        facts: ["Invitaciones", "Compromisos seleccionados", "Compromisos aceptados", "Reservas pagadas", "Asignaciones aceptadas"],
        commercial: "Revisión Comercial", operations: "Revisión de Operaciones", retry: "Reintentar",
      } : {
        stage: ["Bidding", "Direct proposals", "Upcoming", "In progress", "History"],
        facts: ["Invitations", "Selected commitments", "Accepted commitments", "Paid bookings", "Accepted assignments"],
        commercial: "Commercial review", operations: "Operations review", retry: "Retry",
      };
      for (const label of text.stage) assert.ok(await page.getByRole("heading", { name: label, exact: true }).isVisible(), `missing stage ${label}`);
      for (const label of text.facts) assert.ok(await page.getByText(label, { exact: true }).isVisible(), `missing independent fact ${label}`);
      for (const [key, value] of Object.entries({ bidding: 1, direct: 1, upcoming: 1, in_progress: 1, history: 1 })) {
        assert.equal(await page.getByTestId(`mover-work-count-${key}`).innerText(), String(value));
      }
      for (const [key, value] of Object.entries({ invitations: 11, selectedCommitments: 8, acceptedCommitments: 5, paidBookings: 3, acceptedAssignments: 4 })) {
        assert.equal(await page.getByTestId(`mover-work-fact-${key}`).innerText(), String(value));
      }
      assert.ok(await page.getByRole("link", { name: text.commercial, exact: true }).last().isVisible());
      assert.ok(await page.getByRole("link", { name: text.operations, exact: true }).last().isVisible());
      assert.ok(await page.getByText(language === "es"
        ? "Las propuestas enviadas, compromisos aceptados, reservas pagadas y asignaciones aceptadas se conservan. No hay cancelación automática."
        : "Sent proposals, accepted commitments, paid bookings and accepted assignments are retained. Nothing is automatically cancelled.").isVisible());
      const links = page.locator('[data-testid="mover-work-board"] a[href]');
      const hrefs = await links.evaluateAll(anchors => anchors.map(anchor => (anchor as HTMLAnchorElement).href));
      assert.ok(hrefs.length >= 7);
      for (const href of hrefs) {
        const parsed = new URL(href);
        assert.equal(parsed.origin, `http://127.0.0.1:${address.port}`);
        assert.ok(parsed.pathname.startsWith("/admin/dashboard/"));
      }
      assert.ok(await page.getByText("Synthetic eligibility issue.", { exact: true }).isVisible());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "work board should not overflow the viewport");

      if (language === "en" && width === 1280) {
        assert.ok(requests.includes("/api/admin/operations/partners/company-a/work"), "admin request is scoped by company id");
        failNext = true;
        await page.getByTestId("refetch-work").click();
        await page.getByText("Work could not be verified.", { exact: true }).waitFor();
        assert.equal(await page.getByTestId("mover-work-fact-invitations").count(), 0, "failed request hides previously displayed facts");
        assert.equal(await page.getByText("11", { exact: true }).count(), 0, "stale counts are not represented as current");
        await page.getByRole("button", { name: text.retry, exact: true }).click();
        await page.getByTestId("mover-work-fact-invitations").waitFor();

        holdCompanyB = true;
        await page.getByTestId("switch-company").click();
        await page.getByTestId("mover-work-loading").waitFor();
        assert.equal(await page.getByText("company-a-BID-1", { exact: true }).count(), 0, "old company work is cleared during company change");
        assert.ok(requests.includes("/api/admin/operations/partners/company-b/work"));
        holdCompanyB = false;
        releaseCompanyB?.();
        releaseCompanyB = undefined;
        await page.getByText("company-b-BID-1", { exact: true }).waitFor();
        assert.equal(await page.getByText("company-a-BID-1", { exact: true }).count(), 0);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    holdCompanyB = false;
    releaseCompanyB?.();
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
