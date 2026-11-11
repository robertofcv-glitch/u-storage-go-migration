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

test("ES/EN Commercial and invited Mover bidding, comparison, explicit selection and recorded fallback", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "bidding-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const context = { name: "bidding-company-fixture", enforce: "pre" as const,
    resolveId(source: string) {
      if (source === "@/contexts/PartnerCompanyContext" || source.endsWith("/contexts/PartnerCompanyContext")) return "\0bidding-company-fixture";
    },
    load(id: string) {
      if (id === "\0bidding-company-fixture") return `export function usePartnerCompany(){const p=new URLSearchParams(location.search);return {
        active:{company:{id:p.get("company")||"partner-a"}},can:()=>p.get("readonly")!=="1"};}`;
    } };
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [context, react(), tailwindcss()],
    css: { postcss: { plugins: [] } }, resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__bidding", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/biddingBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const lang of ["en", "es"]) for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(15000); page.setDefaultNavigationTimeout(45000);
      const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
      const packet: any = { quote: { id: "synthetic", quoteNumber: "SYN-1", fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
        moveDate: "2035-02-01T00:00:00Z", requiredCrewCount: 2, requiredVehicleWeightKg: 100, requiredVehicleVolumeM3: 2 },
        inventory: [{ itemName: "Synthetic sofa", quantity: 1 }], services: [], addOns: [], details: { agreedHours: "09:00–12:00" },
        preliminaryRange: { low: "1000.00", high: "1600.00", currency: "MXN", calculation: { fingerprint: "synthetic-reviewed-hash", calculatedAt: "2030-01-01T12:00:00Z" } } };
      const invitations = [{ invitation: { id: "invite-a", moverProfileId: "partner-a", emailStatus: "suppressed", respondedAt: null }, companyName: "Mover A" },
        { invitation: { id: "invite-b", moverProfileId: "partner-b", emailStatus: "suppressed", respondedAt: null }, companyName: "Mover B" }];
      let round: any = null, bid: any = null, version = 0;
      const writes: Array<{ path: string; body: any }> = [];
      await page.route("**/api/**", async route => {
        const req = route.request(), p = new URL(req.url()).pathname;
        if (p.endsWith("/sourcing/suitability")) {
          const b = req.postDataJSON();
          assert.equal(b.method, "bidding");
          const ready = { state: "ready", reasons: [] };
          return route.fulfill({ json: { checkedAt: new Date().toISOString(), preliminary: true, holdsResources: false,
            companyId: b.moverProfileId, quoteId: "synthetic", timezone: "America/Mexico_City",
            window: { startsAt: b.startsAt, endsAt: b.endsAt, occupiedStartsAt: b.startsAt, occupiedEndsAt: b.endsAt },
            companyApproval: ready, methodEligibility: { directAllocation: { state: "blocked", reasons: [{ code: "method_not_enabled" }] }, bidding: ready },
            genericCapacity: ready, quoteSuitability: ready, vehicles: [], combinations: [], reasons: [] } });
        }
        if (req.method() === "POST") {
          const b = req.postDataJSON(); writes.push({ path: p, body: b });
          if (p.endsWith("/open")) round = { id: "round-a", quoteId: "synthetic", current: true, status: "open", packet,
            jobHash: b.expectedJobHash, deadline: b.deadline, timezone: b.timezone, invitations, bids: [], responses: 0, nonresponders: 2 };
          if (p.endsWith("/open")) {
            round.packet = { ...packet, proposedInterval: { startsAt: b.startsAt, endsAt: b.endsAt, timezone: b.serviceTimezone },
              biddingTerms: { terms: b.invitationTerms, validUntil: b.bidValidUntil, validityEvidence: b.validityEvidence } };
          }
          if (p.endsWith("/respond")) {
            assert.equal(req.headers()["x-partner-company"], "partner-a");
            bid = { id: "bid-a", moverProfileId: "partner-a", status: "submitted", amount: b.amount, currency: b.currency,
              availabilityStart: b.startsAt, availabilityEnd: b.endsAt, validUntil: b.validUntil,
              bidTerms: { version: 1, amountBasis: b.amountBasis, terms: b.terms, timezone: b.timezone } };
            round.bids = [bid]; round.responses = 1; round.nonresponders = 1;
          }
          if (p.endsWith("/select")) { round.status = "selected"; round.selectedBidId = b.bidId; }
          if (p.endsWith("/fallback")) { round.status = "switched_direct"; round.current = false; round.fallbackReason = b.reason; }
          version++;
          return route.fulfill({ json: { id: "result", status: "pending" } });
        }
        if (p.endsWith("/bidding/preview")) return route.fulfill({ json: { packet, ready: true, jobHash: "reviewed-job-hash" } });
        if (p.endsWith("/sourcing/partners")) return route.fulfill({ json: { partners: [
          { id: "partner-a", companyName: "Mover A", eligibleBidding: true },
          { id: "partner-b", companyName: "Mover B", eligibleBidding: false, eligibleDirectAllocation: true },
          { id: "partner-both", companyName: "Both methods Mover", eligibleBidding: true, eligibleDirectAllocation: true },
          { id: "partner-disabled", companyName: "Disabled Mover", eligibleBidding: false, eligibleDirectAllocation: false }] } });
        if (p === "/api/partner/sourcing/bidding") {
          const company = req.headers()["x-partner-company"];
          return route.fulfill({ json: { invitations: company === "partner-b" ? [] : [{
            id: "invite-a", quoteId: "synthetic", roundId: round.id, packet: round.packet, jobHash: round.jobHash,
            deadline: round.deadline, timezone: round.timezone, roundStatus: round.status, status: "invited", bid: bid ? {
              ...bid, startsAt: bid.availabilityStart, endsAt: bid.availabilityEnd, ...bid.bidTerms } : null,
          }] } });
        }
        if (p.endsWith("/sourcing/bidding")) return route.fulfill({ json: { enabled: true, version, reviewVersion: 3, commercialVersion: 5,
          rounds: round ? [round] : [] } });
        return route.fulfill({ status: 404, json: { message: "Unexpected synthetic request" } });
      });
      const base = `http://127.0.0.1:${address.port}/__bidding?lang=${lang}`;
      await page.goto(base);
      const expand = () => page.getByRole("button", { name: lang === "es" ? "Elegir / revisar licitación" : "Choose / review bidding" }).click();
      await expand();
      await page.getByTestId("bidding-job-packet").waitFor();
      assert.match(await page.getByTestId("bidding-job-packet").innerText(), /1000.00 – 1600.00/);
      assert.equal(await page.getByLabel("Mover B").count(), 0, "ineligible partners are not selectable");
      assert.equal(await page.getByLabel("Both methods Mover", { exact: true }).count(), 1);
      assert.equal(await page.getByLabel("Disabled Mover", { exact: true }).count(), 0);
      await page.getByLabel("Mover A").check();
      await page.getByLabel(lang === "es" ? "Zona IANA explícita" : "Explicit IANA timezone").fill("America/Mexico_City");
      await page.getByLabel(lang === "es" ? "Cierre en esa zona" : "Deadline in that timezone").fill("2035-01-31T12:00");
      await page.getByLabel(lang === "es" ? "Zona del servicio" : "Service timezone", { exact: true }).fill("America/Mexico_City");
      await page.getByLabel(lang === "es" ? "Inicio propuesto" : "Proposed start", { exact: true }).fill("2035-02-01T09:00");
      await page.getByLabel(lang === "es" ? "Fin propuesto" : "Proposed end", { exact: true }).fill("2035-02-01T12:00");
      await page.getByLabel(lang === "es" ? "Términos de invitación" : "Invitation terms", { exact: true }).fill("Reviewed independent compensation, no reservation");
      await page.getByLabel(lang === "es" ? "Vigencia requerida" : "Required bid validity", { exact: true }).fill("2035-02-02T12:00");
      await page.getByLabel(lang === "es" ? "Evidencia de vigencia" : "Validity evidence", { exact: true }).fill("Reviewed explicit validity");
      await page.getByRole("checkbox").first().check();
      await page.getByRole("button", { name: lang === "es" ? "Abrir ronda" : "Open round", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("timer").waitFor();
      assert.equal(writes[0].body.deadline, "2035-01-31T18:00:00.000Z");
      assert.equal(writes[0].body.startsAt, "2035-02-01T15:00:00.000Z");
      assert.equal(writes[0].body.endsAt, "2035-02-01T18:00:00.000Z");
      assert.equal(await page.getByRole("button", { name: /Close after deadline|Cerrar al vencer/ }).isDisabled(), true);
      assert.equal(writes.filter(w => /final-offers|payment|send/.test(w.path)).length, 0);

      await page.goto(`${base}&mode=partner`);
      await page.getByText(lang === "es" ? "Preparar propuesta" : "Prepare bid", { exact: true }).click();
      await page.getByLabel(lang === "es" ? "Importe de propuesta (MXN)" : "Bid amount (MXN)").fill("2100");
      await page.getByLabel(/What the amount represents|Qué representa el importe/).fill("Independent reference amount");
      await page.getByLabel(/Bid terms and scope|Términos y alcance/).fill("Full reviewed service, no reservation");
      assert.equal(await page.getByLabel(/Proposed service start|Inicio de servicio propuesto/).inputValue(), "2035-02-01T09:00");
      assert.equal(await page.getByLabel(/Proposed service end|Fin de servicio propuesto/).inputValue(), "2035-02-01T12:00");
      assert.equal(await page.getByLabel(/Proposed service start|Inicio de servicio propuesto/).getAttribute("readonly"), "");
      await page.getByLabel(/Bid valid until|Propuesta válida hasta/).fill("2035-02-02T12:00");
      await page.getByLabel(/Agreed validity evidence|Evidencia de vigencia/).fill("Explicit synthetic validity");
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: lang === "es" ? "Enviar propuesta" : "Submit bid", exact: true }).click();
      await page.getByText(/2,100 MXN/).waitFor();
      assert.equal(writes.at(-1)!.body.amount, "2100");
      assert.equal(writes.at(-1)!.body.requiredServicesAccepted, true);
      assert.equal(writes.at(-1)!.body.startsAt, "2035-02-01T15:00:00.000Z");

      await page.goto(`${base}&mode=partner&company=partner-b`);
      await page.getByText(lang === "es" ? "No tienes invitaciones a licitar." : "You have no bid invitations.").waitFor();
      assert.equal(await page.getByTestId("bidding-job-packet").count(), 0);
      round.status = "closed"; round.deadline = "2035-01-01T12:00:00Z";
      await page.goto(base); await expand();
      await page.getByText(/^1\/2 /).waitFor();
      await page.getByText(lang === "es" ? "Seleccionar esta propuesta explícitamente" : "Explicitly select this bid", { exact: true }).click();
      await page.getByLabel(/Reviewed compensation|Compensación revisada/).fill("700");
      await page.getByLabel(/Terms for partner acceptance|Términos para aceptación/).fill("Separately reviewed compensation and scope");
      await page.getByLabel(/Selection reason and validity evidence|Justificación y evidencia/).fill("Explicit choice and terms");
      await page.getByRole("button", { name: /Select and request partner acceptance|Seleccionar y solicitar aceptación/ }).click();
      await page.getByText(/Winner selected|Ganador seleccionado/).waitFor();
      const selection = writes.find(w => w.path.endsWith("/select"))!;
      assert.equal(selection.body.compensation, "700");
      assert.equal(selection.body.bidId, "bid-a");
      assert.equal(writes.some(w => w.path.includes("/final-offers")), false);
      round.selection = { id: "winning-commitment", status: "accepted", current: true };
      round.fallbackBlocker = "Accepted partner terms require Operations";
      await page.goto(base); await expand();
      await page.getByText(/Winner accepted|Ganador aceptó/).waitFor();
      assert.equal(await page.getByRole("button", { name: /Withdraw invitations and switch|Retirar invitaciones y cambiar/ }).count(), 0);
      round.selection.status = "declined"; round.fallbackBlocker = null;
      await page.goto(base); await expand();
      await page.getByLabel(/Switch explanation|Explicación del cambio/).fill("Unsuitable operational availability; choose direct");
      await page.getByRole("button", { name: /Withdraw invitations and switch|Retirar invitaciones y cambiar/ }).click();
      await page.getByText(lang === "es" ? "Cambiada a asignación directa" : "Switched to direct allocation", { exact: true }).waitFor();
      assert.equal(writes.at(-1)!.body.reasonType, "other");
      assert.equal(await page.getByRole("button", { name: /Select and request|Seleccionar y solicitar/ }).count(), 0);
      round.current = true; round.status = "closed"; round.bids = []; round.responses = 0; round.nonresponders = 2;
      await page.goto(base); await expand();
      await page.getByText(/No bids received\.|No llegaron propuestas\./).waitFor();
      await page.getByLabel(/Reason for switching to direct|Motivo del cambio a directa/).click();
      await page.getByRole("option", { name: lang === "es" ? "No llegaron propuestas" : "No bids received", exact: true }).click();
      await page.getByLabel(/Switch explanation|Explicación del cambio/).fill("Deadline closed with no responses");
      await page.getByRole("button", { name: /Withdraw invitations and switch|Retirar invitaciones y cambiar/ }).click();
      await page.getByText(lang === "es" ? "Cambiada a asignación directa" : "Switched to direct allocation", { exact: true }).waitFor();
      assert.equal(writes.at(-1)!.body.reasonType, "no_bids");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true }); }
});
