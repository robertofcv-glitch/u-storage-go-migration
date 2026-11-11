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

test("Mover own capacity, immutable intervals, company retirement and uncertain exact response retries", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "mover-responses-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const context = { name: "response-company-fixture", enforce: "pre" as const,
    resolveId(source: string) {
      if (source === "@/contexts/PartnerCompanyContext" || source.endsWith("/contexts/PartnerCompanyContext")) return "\0response-company";
    },
    load(id: string) {
      if (id !== "\0response-company") return;
      return `import {useSyncExternalStore} from "react";
        let company="a"; const listeners=new Set();
        window.addEventListener("fixture-company", e=>{company=e.detail; for(const notify of listeners)notify()});
        export function usePartnerCompany(){const id=useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>company);
          return {active:{company:{id,partnerStatus:"active"},membership:{id:"member-"+id,role:"admin",status:"active"},permissions:["company:read","dispatch:manage"]},can:()=>true}}
      `;
    } };
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [context, react(), tailwindcss()],
    css: { postcss: { plugins: [] } }, resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__responses", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/moverResponsesBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(15000);
    const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
    const writes: Array<{ path: string; body: any }> = [];
    let restricted = false;
    const ready = { state: "ready", reasons: [] };
    // The later occurrence of Tijuana's repeated 01:30 must remain exact.
    const start = "2035-11-04T09:30:00.000Z", end = "2035-11-04T11:00:00.000Z", timezone = "America/Tijuana";
    const capacity = (companyId: string) => ({ companyId, quoteId: "quote-a", checkedAt: "2035-01-01T12:00:00Z",
      preliminary: true, holdsResources: false, timezone,
      window: { startsAt: start, endsAt: end, occupiedStartsAt: "2035-11-04T08:30:00Z", occupiedEndsAt: "2035-11-04T11:30:00Z" },
      companyApproval: ready, methodEligibility: { directAllocation: ready, bidding: ready }, genericCapacity: ready, quoteSuitability: ready,
      vehicles: [{ id: "truck-a", name: "Own configured truck", capacityKg: 1000, capacityM3: 10, ...ready, intervals: [{ startsAt: start, endsAt: end }], reservations: [] }],
      personnel: [{ id: "driver-a", name: "Own driver", role: "driver" }],
      combinations: [{ vehicleIds: ["truck-a"], roster: [{ crewId: "driver-a", vehicleId: "truck-a", source: "regular" }], ...ready }], reasons: [] });
    const packet = { quote: { quoteNumber: "OWN-JOB", fromAddress: "Own origin", toAddress: "Own destination" },
      inventory: [], preliminaryRange: { low: "1000", high: "1500", currency: "MXN" },
      proposedInterval: { startsAt: start, endsAt: end, timezone },
      biddingTerms: { terms: "Immutable invitation scope", validUntil: "2035-11-05T18:00:00Z", validityEvidence: "Agreed" } };
    await page.route("**/api/**", async route => {
      const request = route.request(), p = new URL(request.url()).pathname, company = request.headers()["x-partner-company"];
      if (p === "/api/partner/company") return route.fulfill({ json: {
        company: { id: company, companyName: `Synthetic Mover ${company}`, partnerStatus: "active", onboardingComplete: true },
        membership: { id: `member-${company}`, role: "admin", status: "active" }, permissions: ["company:read", "dispatch:manage"],
      } });
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        assert.equal(company, "a"); assert.equal(body.expectedCompanyId, "a");
        writes.push({ path: p, body });
        const same = writes.filter(write => write.path === p);
        if (same.length === 1) return route.fulfill({ status: 503, json: { message: "Uncertain response" } });
        assert.deepEqual(body, same[0].body);
        if (p.includes("/proposals/") && same.length === 2) return route.fulfill({ status: 403, json: { message: "Authority changed before receipt lookup" } });
        return route.fulfill({ json: { id: "saved" } });
      }
      if (p === "/api/partner/sourcing/proposals") return route.fulfill({ json: { proposals: company !== "a" ? [] : [{
        id: "proposal-a", quoteId: "quote-a", moverProfileId: "a", status: "pending", current: true, version: 1,
        expectedVersion: 1, expectedReviewVersion: 2, expectedCommercialVersion: 3, startsAt: start, endsAt: end, timezone,
        terms: "Immutable direct terms", validUntil: "2035-11-03T18:00:00Z", packet, capacity: capacity("a"),
        issue: restricted ? "partner_ineligible" : null,
      }] } });
      if (p === "/api/partner/sourcing/bidding") return route.fulfill({ json: { invitations: company !== "a" ? [] : [{
        id: "invitation-a", quoteId: "quote-a", roundId: "round-a", jobHash: "immutable-hash", roundStatus: "open", status: "invited",
        deadline: "2035-11-03T18:00:00Z", timezone, packet, capacity: capacity("a"), issue: restricted ? "partner_ineligible" : null,
      }] } });
      throw new Error(`Unexpected request: ${p}`);
    });
    await page.goto(`http://127.0.0.1:${address.port}/__responses`);
    const direct = page.getByTestId("card-direct-proposal-proposal-a"), bids = page.getByTestId("partner-bid-invitations");
    await direct.getByText("Immutable direct terms", { exact: true }).waitFor();
    await direct.getByText("Vehicle details", { exact: false }).click();
    await direct.getByText("Own configured truck", { exact: true }).first().waitFor();
    await direct.getByText("Evaluated combinations", { exact: false }).click();
    await direct.getByText(/Own driver → Own configured truck/).waitFor();
    await direct.getByText(/Occupied window/).waitFor();
    assert.equal(await direct.getByLabel("Local start").getAttribute("readonly"), "");
    assert.equal(await direct.getByLabel("Local start").inputValue(), "2035-11-04T01:30");
    await direct.getByLabel("Optional note for the record").fill("Exact original note");
    await direct.getByRole("button", { name: "Accept terms", exact: true }).focus();
    await page.keyboard.press("Enter");
    await direct.getByRole("alert").filter({ hasText: "Uncertain response" }).waitFor();
    const change = async (company: string) => page.evaluate(id => window.dispatchEvent(new CustomEvent("fixture-company", { detail: id })), company);
    await change("b");
    await page.getByText("No direct proposals are awaiting a response.", { exact: true }).waitFor();
    assert.equal(await page.getByText("Exact original note", { exact: true }).count(), 0);
    await change("a");
    const retry = direct.getByRole("button", { name: "Retry response: accepted", exact: true });
    await retry.waitFor();
    restricted = true;
    await page.getByTestId("partner-direct-proposals").getByRole("button", { name: "Refresh", exact: true }).click();
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent?.includes("Retry response: accepted") && b.disabled));
    restricted = false;
    await page.getByTestId("partner-direct-proposals").getByRole("button", { name: "Refresh", exact: true }).click();
    await retry.click();
    await direct.getByRole("alert").filter({ hasText: "Authority changed before receipt lookup" }).waitFor();
    await retry.click();
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent === "Accept terms"));
    assert.equal(writes.length, 3, "a denial after an uncertain attempt must not retire its retry identity");
    await bids.getByText("Prepare bid", { exact: true }).click();
    await bids.getByLabel("Bid amount (MXN)").fill("1200");
    await bids.getByLabel(/What the amount represents/).fill("Reference only");
    await bids.getByLabel("Bid terms and scope").fill("Exact bid scope");
    await bids.getByLabel(/Bid valid until/).fill("2035-11-05T12:00");
    await bids.getByLabel("Agreed validity evidence").fill("Agreed validity");
    await bids.getByRole("checkbox").check();
    await bids.getByRole("button", { name: "Submit bid", exact: true }).click();
    await bids.getByRole("alert").filter({ hasText: "Uncertain response" }).waitFor();
    await change("b"); await page.getByText("You have no bid invitations.", { exact: true }).waitFor();
    await change("a");
    await bids.getByRole("button", { name: "Retry response", exact: true }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll("button")].some(b => b.textContent === "Retry response"));
    assert.equal(writes.length, 5);
    assert.equal(writes[3].body.startsAt, start); assert.equal(writes[3].body.endsAt, end);
    assert.deepEqual(errors, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.close();
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
