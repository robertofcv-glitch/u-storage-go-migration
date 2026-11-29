import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { companies, companyMemberships, countries, cities, truckTypes, cityTruckPricing, freshLaunchState, guestQuoteSubmissions, preQuoteNotifications, quotes, users, quoteProspects, clientProspects, services, quoteServices, inventoryItems, inventoryCategories, operationalServices, serviceCollections } from "@shared/schema";
import { storage } from "./storage";
import { registerRoutes } from "./routes";
import { createHmac } from "node:crypto";
import { quoteAccessRateLimits } from "@shared/schema";
import { makeAcquisitionTouch } from "@shared/quoteAttribution";
import { readFile } from "node:fs/promises";

test("submit first: atomic receipts, no private guest access, verified cross-device claims and ownership isolation", { timeout: 90_000 }, async t => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.MIGRATION_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_quote_session_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  await storage.updateUstorageSettings({ generalMovesEnabled: true });
  // Submission captures configured load evidence; synthetic inventory needs
  // explicit fixture estimates just like real configured categories.
  await db.insert(inventoryCategories).values({
    key: "chairs", labelEs: "Sillas sintéticas", labelEn: "Synthetic chairs", avgWeightKg: "8", avgVolumeM3: "0.3",
  }).onConflictDoUpdate({ target: inventoryCategories.key, set: { avgWeightKg: "8", avgVolumeM3: "0.3" } });
  // Explicit approved synthetic backup tariff; never rely on legacy truck defaults.
  const [country] = await db.insert(countries).values({ code: "MX", name: "Mexico", nameEs: "México", currency: "MXN" }).returning();
  const [city] = await db.insert(cities).values({ countryId: country.id, name: "Mexico City", nameEs: "Ciudad de México",
    timezone: "America/Mexico_City" }).returning();
  const [truck] = await db.insert(truckTypes).values({ name: "Synthetic quote truck", nameEs: "Camión sintético",
    capacityTons: "3.5", capacityKg: 3500, capacityM3: "30", includedMovers: 2, baseRate: "1500", hourlyRate: "300", perKmRate: "10" }).returning();
  await db.insert(cityTruckPricing).values({ cityId: city.id, truckTypeId: truck.id, quotingEnabled: true,
    baseRate: "1500", hourlyRate: "300", perKmRate: "10" });
  const provider: Record<string, { email: string; verified?: boolean }> = {
    owner: { email: "quote-owner@example.test" },
    other: { email: "other@example.test" },
    collision: { email: "historical@example.test" },
    unverified: { email: "quote-owner@example.test", verified: false },
    repeat: { email: "repeat-guest@example.test" },
    origin: { email: "signed-origin@example.test" },
  };
  let revoked = false;
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: revoked ? "revoked" : "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: provider[subject].email, verification: { status: provider[subject].verified === false ? "unverified" : "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({
      tokenType: "session_token", userId: subject || null, sessionId: subject || null,
    }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  async function request(path: string, data?: unknown, subject?: string, language = "en") {
    return fetch(`${base}${path}`, {
      method: data === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json", "Accept-Language": language,
        ...(subject ? { Cookie: `fixture_provider=${subject}` } : {}),
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
  }
  function fields(session = `qs_${randomUUID()}`, email = provider.owner.email) {
    return {
      quoteSessionId: session, fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
      homeSize: "medium", contactEmail: email, contactName: "Synthetic client",
      moveAvailabilityStart: "2035-02-01", moveAvailabilityEnd: "2035-02-03",
      preferredMoveDates: ["2035-02-02"], blockedMoveDates: [],
      inventoryItems: [{ name: "Synthetic chair", quantity: 3, category: "chairs", room: "living" }],
    };
  }
  async function draft(input = fields(), subject?: string) {
    const response = await request("/api/quotes/partial", input, subject);
    assert.equal(response.status, 200, await response.clone().text());
    const { quote } = await response.json();
    const saved = await request("/api/quotes/partial", { ...input, id: quote.id }, subject);
    assert.equal(saved.status, 200, await saved.clone().text());
    return { id: quote.id as string, input };
  }
  try {
    await t.test("invalid draft inventory stays resumable without automatic pricing or replacement", async () => {
      const input = fields(undefined, "invalid-inventory@example.test");
      input.inventoryItems[0].quantity = -1;
      const saved = await draft(input);
      const before = (await storage.getQuote(saved.id))!;
      assert.equal(before.isPartial, true);
      assert.equal(before.estimatedCost, null, "Draft saving must not calculate invalid inventory");
      assert.equal((await request(`/api/quotes/${saved.id}/submit`, input)).status, 422);
      assert.deepEqual(await storage.getQuote(saved.id), before);
      input.inventoryItems[0].quantity = 3;
      const corrected = await request("/api/quotes/partial", { ...input, id: saved.id });
      assert.equal(corrected.status, 200);
      assert.equal((await corrected.json()).quote.id, saved.id);
      assert.ok((await storage.getQuote(saved.id))!.estimatedCost);
    });
    await t.test("base capture, resume and submission work before the optional origin rollout", async () => {
      const first = makeAcquisitionTouch({ capturedAt: Date.now(), landingPage: "/",
        utmSource: "google", utmMedium: "cpc", utmCampaign: "first" })!;
      const input = { ...fields(undefined, "optional-origin@example.test"),
        acquisition: { version: 1, first, latest: first } };
      const created = await request("/api/quotes/partial", input);
      assert.equal(created.status, 200, await created.clone().text());
      const receipt = (await created.json()).quote;
      assert.deepEqual(Object.keys(receipt), ["id"], "Guest capture exposes only its reference");
      const quote = (await storage.getQuote(receipt.id))!;
      assert.equal(quote.acquisitionAvailable, false);
      assert.equal(quote.acquisition, null);
      assert.equal(quote.utmSource, "google");
      assert.equal((await storage.getQuote(quote.id))!.acquisitionAvailable, false);
      const resumed = await request("/api/quotes/partial", { ...input, id: quote.id });
      assert.equal(resumed.status, 200, await resumed.clone().text());
      const submitted = await request(`/api/quotes/${quote.id}/submit`, input);
      assert.equal(submitted.status, 200, await submitted.clone().text());
      assert.equal((await storage.getQuote(quote.id))!.isPartial, false);
      assert.equal((await storage.getQuote(quote.id))!.utmCampaign, "first");
    });
    await db.execute(sql`ALTER TABLE quotes ADD COLUMN acquisition jsonb`);
    await t.test("column-only rollout permits ordinary capture/resume/submit but never acknowledges detailed writes", async () => {
      const first = makeAcquisitionTouch({ capturedAt: Date.now(), landingPage: "/", utmSource: "google" })!;
      const input = { ...fields(undefined, "column-only@example.test"),
        acquisition: { version: 1, first, latest: first } };
      const saved = await draft(input);
      const before = (await storage.getQuote(saved.id))!;
      assert.equal(before.acquisitionAvailable, true);
      assert.equal(before.acquisition, null);
      assert.equal(before.utmSource, "google");
      const submitted = await request(`/api/quotes/${saved.id}/submit`, input);
      assert.equal(submitted.status, 200, await submitted.clone().text());
      const after = (await storage.getQuote(saved.id))!;
      assert.equal(after.acquisition, null);
      assert.equal(after.isPartial, false);
      assert.equal(after.utmSource, "google");
    });
    await db.execute(await readFile("migrations/0068_quote_acquisition.sql", "utf8"));
    await db.execute(await readFile("migrations/0095_campaign_attribution.sql", "utf8"));
    await t.test("one-step authenticated creation initializes and freezes optional history atomically", async () => {
      const first = makeAcquisitionTouch({ capturedAt: Date.now(), landingPage: "/",
        utmSource: "google", utmMedium: "cpc" })!;
      const acquisition = { version: 1 as const, first, latest: first };
      const response = await request("/api/quotes", {
        fromAddress: "Synthetic one-step origin", toAddress: "Synthetic one-step destination",
        homeSize: "medium", acquisition,
      }, "origin");
      assert.equal(response.status, 200, await response.clone().text());
      const quote = (await response.json()).quote;
      assert.equal(quote.isPartial, false);
      assert.deepEqual(quote.acquisition, acquisition);
      await assert.rejects(() => storage.updateQuote(quote.id, { acquisition: null }), /immutable|Failed query/);
    });
    await t.test("a new latest referral received only at submission is persisted atomically with the original first arrival", async () => {
      const now = Date.now();
      const first = makeAcquisitionTouch({ capturedAt: now - 1000, landingPage: "/", utmSource: "google", utmCampaign: "first" })!;
      const latest = makeAcquisitionTouch({ capturedAt: now, landingPage: "/quote", utmSource: "instagram" })!;
      const campaignEvidence = { status: "recorded", session: { version: 1, id: randomUUID(),
        startedAt: first.capturedAt, activeAt: now, first, last: first } };
      const input = { ...fields(undefined, "submit-origin@example.test"), acquisition: { version: 1, first, latest: first }, campaignEvidence };
      const saved = await draft(input);
      const submitted = await request(`/api/quotes/${saved.id}/submit`, { ...input, acquisition: { version: 1, first: latest, latest } });
      assert.equal(submitted.status, 200, await submitted.clone().text());
      const after = (await storage.getQuote(saved.id))!;
      assert.deepEqual(after.acquisition, { version: 1, first, latest });
      assert.equal(after.utmSource, "instagram");
      assert.equal(after.utmCampaign, null);
      assert.equal(after.isPartial, false);
      assert.equal(after.campaignEvidence?.status, "recorded");
      assert.notEqual(after.campaignEvidence?.status === "recorded" && after.campaignEvidence.session.id,
        campaignEvidence.session.id, "Stored evidence uses the server hash");
      const frozen = after.campaignEvidence;
      await request(`/api/quotes/${saved.id}/submit`, { ...input, campaignEvidence: { status: "excluded" } });
      assert.deepEqual((await storage.getQuote(saved.id))!.campaignEvidence, frozen);
    });
    await t.test("guest and signed-in snapshots freeze at submission without campaign mixing or ownership changes", async () => {
      for (const subject of [undefined, "origin"]) {
        const now = Date.now();
        const first = makeAcquisitionTouch({ capturedAt: now - 1000, landingPage: "/",
          utmSource: "google", utmMedium: "cpc", utmCampaign: "first", utmTerm: "supplied" })!;
        const latest = makeAcquisitionTouch({ capturedAt: now, landingPage: "/quote",
          utmSource: "instagram", utmMedium: "social", utmContent: "bio" })!;
        const acquisition = { version: 1 as const, first, latest: first };
        const input = { ...fields(undefined, subject ? provider[subject].email : "origin-guest@example.test"), acquisition };
        const created = await request("/api/quotes/partial", input, subject);
        assert.equal(created.status, 200, await created.clone().text());
        const id = (await created.json()).quote.id;
        const newer = { version: 1, first: latest, latest };
        const save = await request("/api/quotes/partial", { ...input, id, acquisition: newer }, subject);
        assert.equal(save.status, 200, await save.clone().text());
        const stale = await request("/api/quotes/partial", { ...input, id }, subject);
        assert.equal(stale.status, 200);
        const before = (await storage.getQuote(id))!;
        assert.deepEqual(before.acquisition, { version: 1, first, latest });
        assert.equal(before.utmSource, "instagram");
        assert.equal(before.utmCampaign, null);
        assert.equal(before.utmTerm, null);
        assert.equal(before.createdByAdminId, null);
        await assert.rejects(() => storage.updateQuote(id, { acquisition: { version: 1, first: latest, latest } }), /immutable|Failed query/);
        const malformed = await request("/api/quotes/partial", { ...input, id, acquisition: { first: "malformed" } }, subject);
        assert.equal(malformed.status, 200);
        assert.deepEqual((await storage.getQuote(id))!.acquisition, before.acquisition);
        const submitted = await request(`/api/quotes/${id}/submit`, { ...input, acquisition: newer }, subject);
        assert.equal(submitted.status, 200, await submitted.clone().text());
        const after = (await storage.getQuote(id))!;
        assert.equal(after.isPartial, false);
        const staleAfterSubmit = await request("/api/quotes/partial", { ...input, id }, subject);
        assert.equal(staleAfterSubmit.status, 200);
        assert.deepEqual((await storage.getQuote(id))!.acquisition, after.acquisition);
        assert.equal((await storage.getQuote(id))!.createdByAdminId, null);
        await assert.rejects(() => storage.updateQuote(id, { acquisition }), /immutable|Failed query/);
      }
    });
    await t.test("assisted drafts cannot use the public finalization path", async () => {
      const assisted = await draft();
      await storage.updateQuote(assisted.id, { quoteOrigin: "assisted" });
      const response = await request(`/api/quotes/${assisted.id}/submit`, assisted.input);
      assert.equal(response.status, 403);
      assert.equal((await storage.getQuote(assisted.id))?.isPartial, true);
      assert.equal((await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.quoteId, assisted.id))).length, 0);
    });
    await t.test("guest and signed-in ES/EN receipts freeze saved public inventory, services, contact and notes, not submit-body overrides", async () => {
      for (const subject of [undefined, "origin"]) for (const language of ["es", "en"]) {
        const input = { ...fields(undefined, subject ? provider[subject].email : `details-${language}@example.test`),
          contactPhone: "+525500001234", clientNotes: "Customer <fragile> & {{reference}}" };
        const saved = await draft(input, subject);
        const [service] = await db.insert(services).values({ name: "Requested service", nameEs: "Servicio solicitado",
          description: "PRIVATE DESCRIPTION", basePrice: "987654" }).returning();
        await db.insert(quoteServices).values({ quoteId: saved.id, serviceId: service.id });
        await db.update(quotes).set({ adminNotes: "PRIVATE ADMIN", finalPrice: "987654" }).where(eq(quotes.id, saved.id));
        const response = await request(`/api/quotes/${saved.id}/submit`, { ...input, clientNotes: "UNSAVED OVERRIDE",
          inventoryItems: [{ name: "UNSAVED OVERRIDE", quantity: 999 }] }, subject, language);
        assert.equal(response.status, 200, await response.clone().text());
        const [receipt] = await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.id, `pre-quote:${saved.id}:email`));
        const payload = receipt.payload as any;
        assert.equal(payload.to, input.contactEmail);
        assert.equal(payload.language, "es", "Sending language is independent of capture language");
        for (const value of [input.contactPhone, input.contactEmail, "Synthetic chair × 3", "2035-02-02", input.clientNotes,
          "Servicio solicitado"])
          assert.ok(payload.text.includes(value), value);
        assert.doesNotMatch(JSON.stringify(payload), /PRIVATE|987654|UNSAVED/);
        await db.update(quotes).set({ clientNotes: "LATER EDIT", contactPhone: "999" }).where(eq(quotes.id, saved.id));
        await db.update(inventoryItems).set({ quantity: 99 }).where(eq(inventoryItems.quoteId, saved.id));
        await db.update(services).set({ name: "LATER EDIT", nameEs: "LATER EDIT" }).where(eq(services.id, service.id));
        assert.equal((await request(`/api/quotes/${saved.id}/submit`, input, subject, language)).status, 200);
        const receipts = await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.quoteId, saved.id));
        assert.equal(receipts.length, 2);
        assert.deepEqual(receipts.find(row => row.channel === "email")!.payload, payload);
      }
    });
    const guest = await draft();
    await t.test("another guest quote uses an independent reference and quotas never alter the first receipt", async () => {
      let cookie = "";
      const send = async (path: string, data: any) => {
        const response = await fetch(`${base}${path}`, {
          method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify(data),
        });
        const issued = response.headers.get("set-cookie");
        if (issued) cookie = issued.split(";")[0];
        return response;
      };
      const first = fields(undefined, provider.repeat.email), second = fields(undefined, provider.repeat.email), third = fields(undefined, provider.repeat.email);
      const create = async (input: ReturnType<typeof fields>) => {
        const response = await send("/api/quotes/partial", input);
        assert.equal(response.status, 200, await response.clone().text());
        const id = (await response.json()).quote.id as string;
        const saved = await send("/api/quotes/partial", { ...input, id });
        assert.equal(saved.status, 200, await saved.clone().text());
        return id;
      };
      const firstId = await create(first);
      const submitted = await send(`/api/quotes/${firstId}/submit`, first);
      assert.equal(submitted.status, 200);
      const firstReceipt = await submitted.json();
      const immutable = await storage.getQuote(firstId);
      const secondId = await create(second);
      assert.notEqual(firstId, secondId);
      const secondSubmission = await send(`/api/quotes/${secondId}/submit`, second);
      assert.equal(secondSubmission.status, 200);
      assert.notEqual((await secondSubmission.json()).reference, firstReceipt.reference);
      const thirdId = await create(third);
      const denied = await send(`/api/quotes/${thirdId}/submit`, third);
      assert.equal(denied.status, 429);
      assert.ok(Number(denied.headers.get("retry-after")) > 0);
      assert.equal((await storage.getQuote(thirdId))?.isPartial, true);
      assert.equal((await storage.getInventoryByQuote(thirdId)).length, 1);
      const retry = await send(`/api/quotes/${firstId}/submit`, first);
      assert.equal(retry.status, 200);
      assert.deepEqual(await retry.json(), firstReceipt);
      const autosave = await send("/api/quotes/partial", { ...first, contactEmail: "never-saved@example.test", inventoryItems: [] });
      assert.equal(autosave.status, 200);
      assert.deepEqual(await autosave.json(), { submitted: true, reference: firstReceipt.reference });
      assert.deepEqual(await storage.getQuote(firstId), immutable);
      assert.equal((await storage.getInventoryByQuote(firstId))[0].quantity, 3);
      assert.equal((await request(`/api/quotes/${firstId}`)).status, 401);
      assert.equal((await request("/api/quote-access/claim", { reference: firstReceipt.reference, email: provider.repeat.email }, "repeat")).status, 200,
        "Submission exhaustion never disables verified consultation");
      assert.equal((await request(`/api/quotes/${firstId}`, undefined, "repeat")).status, 200);
      assert.equal((await request(`/api/quotes/${secondId}`, undefined, "repeat")).status, 403,
        "Consulting one reference never silently claims another quote");
    });
    await t.test("direct upload calls enforce file count and byte caps before providers", async () => {
      const many = new FormData();
      many.append("file", new Blob(["synthetic"]), "a.txt");
      many.append("file", new Blob(["synthetic"]), "b.txt");
      const countDenied = await fetch(`${base}/api/clara/inventory-upload`, { method: "POST", body: many });
      assert.equal(countDenied.status, 400);
      const large = new FormData();
      large.append("file", new Blob([new Uint8Array(26 * 1024 * 1024)]), "large.txt");
      const sizeDenied = await fetch(`${base}/api/clara/inventory-upload`, { method: "POST", body: large });
      assert.equal(sizeDenied.status, 413);
      assert.equal((await sizeDenied.json()).code, "QUOTE_BUDGET_UPLOAD_BYTES");
    });
    await t.test("different drafts concurrently finalizing for one visitor share one atomic allowance", async () => {
      let cookie = "";
      const send = async (path: string, input: any) => {
        const result = await fetch(`${base}${path}`, { method: "POST",
          headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(input) });
        cookie ||= result.headers.get("set-cookie")?.split(";")[0] || "";
        return result;
      };
      const drafts = [];
      for (let i = 0; i < 3; i++) {
        const input = fields(undefined, `concurrent-${i}@example.test`);
        const response = await send("/api/quotes/partial", input);
        assert.equal(response.status, 200);
        const { quote } = await response.json();
        assert.equal((await send("/api/quotes/partial", { ...input, id: quote.id })).status, 200);
        drafts.push({ id: quote.id, input });
      }
      const results = await Promise.all(drafts.map(draft => send(`/api/quotes/${draft.id}/submit`, draft.input)));
      assert.equal(results.filter(result => result.status === 200).length, 2);
      assert.equal(results.filter(result => result.status === 429).length, 1);
      for (let i = 0; i < drafts.length; i++) {
        const record = await storage.getQuote(drafts[i].id);
        assert.equal(record?.isPartial, results[i].status === 429);
        if (results[i].status === 200) assert.equal((await send(`/api/quotes/${drafts[i].id}/submit`, drafts[i].input)).status, 200);
      }
    });
    const [prospect] = await db.select().from(quoteProspects).where(eq(quoteProspects.quoteId, guest.id));
    assert.ok(prospect.userId, "first public draft persists a durable prospect, not ownership");
    assert.equal((await db.select().from(clientProspects).where(eq(clientProspects.userId, prospect.userId)))[0].state, "unclaimed");
    assert.equal((await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.quoteId, guest.id))).length, 0,
      "Saving a draft must not create a pre-quote acknowledgement");
    let reference = "";
    await t.test("concurrent submit and lost-response retries record once and expose receipt only", async () => {
      const receipts = await Promise.all(Array.from({ length: 12 }, async () => {
        const response = await request(`/api/quotes/${guest.id}/submit`, guest.input);
        assert.equal(response.status, 200, await response.clone().text());
        const receipt = await response.json();
        assert.deepEqual(Object.keys(receipt), ["reference", "storageReceipt"]);
        return receipt.reference as string;
      }));
      reference = receipts[0];
      assert.ok(reference.startsWith("RK-"));
      assert.ok(receipts.every(value => value === reference));
      const confirmations = await db.select().from(preQuoteNotifications)
        .where(eq(preQuoteNotifications.quoteId, guest.id));
      assert.equal(confirmations.length, 2, "Concurrent submit retries must not duplicate either channel");
      assert.equal(confirmations.find(row => row.channel === "email")?.state, "held");
      assert.equal(confirmations.find(row => row.channel === "whatsapp")?.state, "not_configured");
      const saved = await storage.getQuote(guest.id);
      assert.equal(saved?.isPartial, false);
      assert.equal(saved?.userId, null);
      assert.equal(saved?.workflowStatus, "intake");
      assert.equal((await db.select().from(guestQuoteSubmissions).where(eq(guestQuoteSubmissions.quoteId, guest.id))).length, 1);
      assert.equal((await storage.getInventoryByQuote(guest.id))[0].quantity, 3);
      const retry = await request("/api/quotes/partial", { ...guest.input, contactEmail: "tamper@example.test", inventoryItems: [] });
      assert.equal(retry.status, 200);
      assert.deepEqual(await retry.json(), { submitted: true, reference });
      assert.equal((await storage.getQuote(guest.id))?.contactEmail, provider.owner.email);
      assert.equal((await storage.getInventoryByQuote(guest.id)).length, 1);
    });
    await t.test("guest sessions, references, contact email, wrong identities and unverified identities grant no private access", async () => {
      for (const suffix of ["", "/pdf", "/pdf/generate", "/approved-bids", "/ratings"]) {
        assert.equal((await request(`/api/quotes/${guest.id}${suffix}`)).status, 401);
      }
      assert.equal((await request(`/api/inventory/${guest.id}`)).status, 401);
      assert.equal((await request("/api/quotes/calculate-estimate", { quoteId: guest.id, quoteSessionId: guest.input.quoteSessionId, items: [{ name: "Chair", quantity: 1 }] })).status, 403);
      assert.equal((await request("/api/quote-access/claim", { reference, email: provider.owner.email })).status, 401);
      assert.equal((await request("/api/quote-access/claim", { reference, email: provider.owner.email }, "unverified")).status, 403);
      const denied = await request("/api/quote-access/claim", { reference, email: provider.other.email }, "other");
      const unknown = await request("/api/quote-access/claim", { reference: "RK-NOT-FOUND", email: provider.other.email }, "other");
      assert.equal(denied.status, 403);
      assert.deepEqual(await denied.json(), await unknown.json());
      assert.equal((await request(`/api/quotes/${guest.id}/link-user`, guest.input, "other")).status, 200);
      assert.equal((await storage.getQuote(guest.id))?.userId, null, "old endpoint cannot bypass verified-email claim");
      const badProof = await request(`/api/quotes/${guest.id}/submit`, { quoteSessionId: `qs_${randomUUID()}` });
      assert.equal(badProof.status, 403);
      assert.equal((await request("/api/quotes", guest.input)).status, 401);
    });
    await t.test("cross-device verified identity claims only this newly submitted quote; repeat claims are idempotent", async () => {
      // Existing service/move lineage is recovered through ownership of the same
      // quote, not by rewriting the contact or duplicating a service on signup.
      const beforeContact = await storage.getQuote(guest.id);
      const [service] = await db.insert(operationalServices).values({ quoteId: guest.id,
        stage: "confirmed", snapshot: { reference: "distinct-pre-registration-service" } }).returning();
      await db.insert(serviceCollections).values({ serviceId: service.id, method: "bank_transfer",
        status: "pending", amount: "4321", currency: "MXN" });
      assert.ok([403, 404].includes((await request(`/api/client/dispatch/quotes/${guest.id}/detail`, undefined, "other")).status));
      const claims = await Promise.all([0, 1].map(() => request("/api/quote-access/claim", { reference, email: provider.owner.email }, "owner")));
      assert.ok(claims.every(response => response.status === 200));
      for (const response of claims) assert.deepEqual(await response.json(), { quoteId: guest.id });
      const owner = await storage.getUserByEmail(provider.owner.email);
      const quote = await storage.getQuote(guest.id);
      assert.equal(quote?.userId, owner?.id);
      assert.equal(owner?.id, prospect.userId, "verified Clerk claim preserves the original local prospect ID");
      assert.equal(quote?.companyId, null, "Claiming a personal quote never creates or selects a client company");
      assert.equal((await db.select().from(companies)).length, 0, "Submitting and claiming personal quotes do not provision companies");
      assert.equal(quote?.workflowStatus, "solicited");
      assert.equal((await request(`/api/quotes/${guest.id}`, undefined, "owner")).status, 200);
      assert.equal((await request(`/api/inventory/${guest.id}`, undefined, "owner")).status, 200);
      assert.equal((await request(`/api/quotes/${guest.id}`, undefined, "other")).status, 403);
      const moveList = await request("/api/client/quotes", undefined, "owner");
      assert.equal(moveList.status, 200);
      assert.equal((await moveList.json()).quotes.filter((row: any) => row.id === guest.id).length, 1);
      const linkedService = await request(`/api/client/dispatch/quotes/${guest.id}/detail`, undefined, "owner");
      assert.equal(linkedService.status, 200);
      assert.equal((await linkedService.json()).quote.collectionStatus, "pending", "existing service collection remains reachable through the recovered move");
      assert.ok([403, 404].includes((await request(`/api/client/dispatch/quotes/${guest.id}/detail`, undefined, "other")).status));
      assert.deepEqual(await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, service.id) }), service);
      assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, guest.id))).length, 1);
      assert.deepEqual([quote?.contactName, quote?.contactEmail, quote?.contactPhone],
        [beforeContact?.contactName, beforeContact?.contactEmail, beforeContact?.contactPhone], "verified registration does not replace the moving contact");
      assert.equal((await request("/api/quote-access/claim", { reference, email: provider.owner.email }, "other")).status, 403);
      revoked = true;
      assert.equal((await request(`/api/quotes/${guest.id}`, undefined, "owner")).status, 401);
      revoked = false;
    });
    await t.test("historical unowned quotes and identity collisions never auto-link", async () => {
      const historic = await storage.createQuote({
        fromAddress: "Historical origin", toAddress: "Historical destination", homeSize: "small",
        contactEmail: provider.owner.email, isPartial: false,
      });
      assert.equal((await request("/api/quote-access/claim", { reference: historic.quoteNumber, email: provider.owner.email }, "owner")).status, 403);
      await db.insert(users).values({ email: provider.collision.email, fullName: "Historical user", userType: "client" });
      const collision = await draft(fields(undefined, provider.collision.email));
      assert.equal((await request(`/api/quotes/${collision.id}/submit`, collision.input)).status, 200);
      const response = await request("/api/quote-access/claim", { reference: "RK-any", email: provider.collision.email }, "collision");
      assert.equal(response.status, 409);
      assert.equal((await response.json()).code, "ACCOUNT_LINK_REVIEW_REQUIRED");
      assert.equal((await storage.getQuote(collision.id))?.userId, null);
    });
    await t.test("draft proof is required even when signed in; invalid finalization leaves inventory and state intact", async () => {
      const incomplete = await draft();
      const noProof = await request("/api/quotes/partial", { ...incomplete.input, id: incomplete.id, quoteSessionId: `qs_${randomUUID()}` }, "other");
      assert.equal(noProof.status, 403);
      await storage.updateQuote(incomplete.id, { contactEmail: "invalid" });
      const invalid = await request(`/api/quotes/${incomplete.id}/submit`, incomplete.input, undefined, "es");
      assert.equal(invalid.status, 422);
      assert.match((await invalid.json()).message, /Revisa/);
      assert.equal((await storage.getQuote(incomplete.id))?.isPartial, true);
      assert.equal((await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.quoteId, incomplete.id))).length, 0);
      assert.equal((await storage.getInventoryByQuote(incomplete.id))[0].quantity, 3);
      const failedInventorySave = await request("/api/quotes/partial", {
        ...incomplete.input, id: incomplete.id, contactEmail: "failed-correction@example.test",
        inventoryItems: [{ name: "Good", quantity: 2 }, { quantity: 1 }],
      });
      assert.equal(failedInventorySave.status, 500);
      assert.equal((await storage.getInventoryByQuote(incomplete.id))[0].quantity, 3, "failed replacement rolls back inventory deletion");
      assert.equal((await storage.getQuote(incomplete.id))?.contactEmail, "invalid", "failed replacement rolls back contact correction too");
      assert.equal((await db.select().from(clientProspects).where(eq(clientProspects.email, "failed-correction@example.test"))).length, 0);
    });
    await t.test("signed-in submission preserves ownership and concurrent session creation stays unique", async () => {
      const signedIn = await draft(fields(), "owner");
      assert.equal((await request(`/api/quotes/${signedIn.id}/link-user`, signedIn.input, "owner")).status, 200);
      assert.equal((await storage.getQuote(signedIn.id))?.isPartial, false);
      const input = fields();
      const results = await Promise.all([0, 1, 2].map(() => request("/api/quotes/partial", input)));
      assert.ok(results.every(result => result.status === 200));
      const records = await db.select().from(quotes).where(eq(quotes.quoteSessionId, input.quoteSessionId));
      assert.equal(records.length, 1);
      assert.equal((await storage.getInventoryByQuote(records[0].id))[0].quantity, 3);
    });
     await t.test("guest and signed-in existing destinations require saved evidence, retain precision and never offer rental", async () => {
       const { ustorageBranches } = await import("@shared/schema");
       const [branch] = await db.select().from(ustorageBranches);
       assert.ok(branch);
       await db.execute(sql.raw(await readFile("migrations/0023_assisted_existing_storage.sql", "utf8")));
       for (const subject of [undefined, "owner"]) {
         const input = { ...fields(undefined, subject ? provider.owner.email : "guest-storage@example.test"),
           toAddress: branch.address, toBranchId: branch.id, fromBranchId: null,
           storageContractStatus: "existing", storageRentalIntent: "no_reservation" };
         const saved = await draft(input, subject);
         assert.equal((await request(`/api/quotes/${saved.id}/submit`, input, subject)).status, 422,
           "An old readable draft cannot submit without destination measurements");
         for (const invalid of [0, -1, "Infinity", "NaN"]) {
           assert.equal((await request("/api/quotes/partial", { ...input, id: saved.id,
             storageExistingAreaM2: invalid, storageExistingHeightM: 2.75 }, subject)).status, 400);
         }
         const measured = { ...input, id: saved.id, storageExistingAreaM2: 5.946, storageExistingHeightM: 2.75 };
         const response = await request("/api/quotes/partial", measured, subject);
         assert.equal(response.status, 200, await response.clone().text());
         const before = (await storage.getQuote(saved.id))!;
         assert.equal(Number(before.storageExistingAreaM2), 5.946);
         const endpoint = `/api/quotes/${saved.id}/${subject ? "link-user" : "submit"}`;
         const submissions = await Promise.all([request(endpoint, input, subject), request(endpoint, input, subject)]);
         assert.deepEqual(submissions.map(r => r.status), [200, 200]);
         const receipts = await Promise.all(submissions.map(r => r.json()));
         assert.equal(receipts[0].reference, receipts[1].reference);
         const after = (await storage.getQuote(saved.id))!;
         assert.equal(after.isPartial, false);
         assert.equal(Number(after.storageExistingAreaM2), 5.946);
         assert.equal(Number(after.storageExistingHeightM), 2.75);
         assert.equal(after.storageBranchId, branch.id);
         assert.equal(after.storageRentalIntent, "no_reservation");
         assert.equal(after.storageSelectedUnitCode, null);
         assert.notEqual(after.quoteOrigin, "assisted");
         if (!subject) assert.equal(after.userId, null, "Guest submit precedes identity access");
         if (subject) {
           const detail = await request(`/api/client/quotes/${saved.id}`, undefined, subject);
           assert.equal(detail.status, 200, await detail.clone().text());
           const body = await detail.json();
           assert.equal(Number(body.quote.storageExistingAreaM2), 5.946);
           assert.equal(Number(body.quote.storageExistingHeightM), 2.75);
           assert.equal(body.quote.storageContractStatus, "existing");
           assert.equal(body.quote.storageBranchId, branch.id);
         }
       }
     });
     await t.test("requested catalog services retain quantities and language without catalog pricing or private metadata", async () => {
       await pool.query(await readFile("migrations/0025_ancillary_service_config.sql", "utf8"));
       await pool.query(await readFile("migrations/0026_simplified_ancillary_services.sql", "utf8"));
       await db.execute(sql`UPDATE ancillary_service_config SET configuration = configuration ||
         '{"active":true,"customerVisible":true,"pricingMode":"catalog","fixedAmount":null,
           "description":"PRIVATE CATALOG","descriptionEs":"PRIVATE CATALOG",
           "items":[{"id":"small","name":"Small box","nameEs":"Caja chica","unitPrice":"9876.54","active":true}]}'::jsonb
         WHERE id='ancillary-boxes'`);
       for (const language of ["es", "en"]) {
         const input = { ...fields(undefined, `catalog-${language}@example.test`), addOnIds: ["ancillary-boxes"],
           addOnQuantities: { "ancillary-boxes": { small: 4 } } };
         const saved = await draft(input);
         const response = await request(`/api/quotes/${saved.id}/submit`, input, undefined, language);
         assert.equal(response.status, 200, await response.clone().text());
         const [receipt] = await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.id, `pre-quote:${saved.id}:email`));
         const payload = receipt.payload as any;
         assert.match(payload.text, /Cajas \(Caja chica × 4\)/, "Outbound receipts remain Spanish regardless of interface language");
         assert.doesNotMatch(JSON.stringify(payload), /PRIVATE|9876|unitPrice|fixedAmount/);
       }
     });
     await t.test("secure reference recovery selects only the authorized owner's personal or active company workspace", async () => {
       const owner = (await storage.getUserByEmail(provider.owner.email))!;
       const [company] = await db.insert(companies).values({ name: "Synthetic recovery company", ownerUserId: owner.id }).returning();
       const [membership] = await db.insert(companyMemberships).values({
         companyId: company.id, userId: owner.id, role: "owner", status: "active",
       }).returning();
       const [companyQuote] = await db.insert(quotes).values({ quoteNumber: `RECOVERY-${randomUUID()}`,
         userId: owner.id, companyId: company.id, contactEmail: provider.owner.email, contactPhone: "+525512345678",
         fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", isPartial: false,
         serviceMode: "general_point_to_point", workflowMode: "dispatch",
       }).returning();
       const claim = { reference: companyQuote.quoteNumber, email: provider.owner.email };
       const recovered = await request("/api/quote-access/claim", claim, "owner");
       assert.equal(recovered.status, 200);
       assert.deepEqual(await recovered.json(), { quoteId: companyQuote.id, workspace: company.id });
       assert.equal((await request("/api/quote-access/claim", { ...claim, email: provider.other.email }, "other")).status, 403);
       await db.update(companyMemberships).set({ status: "revoked" }).where(eq(companyMemberships.id, membership.id));
       const denied = await request("/api/quote-access/claim", claim, "owner");
       assert.equal(denied.status, 403);
       assert.equal((await storage.getQuote(companyQuote.id))?.userId, owner.id);
     });
     await t.test("embedded email-only and phone-only first capture persists locally; exhausted allocation budget fails atomically", async () => {
      for (const contact of [{ contactEmail: "embedded@example.test", contactPhone: undefined },
        { contactEmail: undefined, contactPhone: "5566667777" }]) {
        const input = { ...fields(), ...contact, partner: "u-storage" };
        const saved = await draft(input as any);
        const [link] = await db.select().from(quoteProspects).where(eq(quoteProspects.quoteId, saved.id));
        assert.ok(link.userId);
        assert.equal((await storage.getQuote(saved.id))?.userId, null);
        assert.equal((await storage.getUser(link.userId))?.email, contact.contactEmail || null);
      }
      const key = createHmac("sha256", process.env.SESSION_SECRET!).update("prospect-intake:127.0.0.1").digest("hex");
      const now = new Date();
      await db.insert(quoteAccessRateLimits).values({ key, attempts: 40, windowStartedAt: now, lastAttemptAt: now })
        .onConflictDoUpdate({ target: quoteAccessRateLimits.key, set: { attempts: 40, windowStartedAt: now, lastAttemptAt: now } });
      const input = fields(undefined, "budget-denied@example.test");
      const response = await request("/api/quotes/partial", input);
      assert.equal(response.status, 429);
      assert.equal((await db.select().from(clientProspects).where(eq(clientProspects.email, input.contactEmail))).length, 0);
      assert.equal((await db.select().from(quotes).where(eq(quotes.quoteSessionId, input.quoteSessionId))).length, 0);
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
    mock.restoreAll();
  }
});
