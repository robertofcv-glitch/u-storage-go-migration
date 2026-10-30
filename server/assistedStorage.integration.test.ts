import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { freshLaunchState, quotes, ustorageBranches } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { storage } from "./storage";
import { meteredQuoteBudget } from "./services/quoteAbuseBudgets";

test("assisted storage measurements: real authenticated routes, persistence, validation and finalization", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_assisted_storage_session_secret";
  for (const kind of ["CALCULATION", "CHAT", "UPLOAD"]) {
    process.env[`QUOTE_BUDGET_${kind}_15M`] = "1";
    process.env[`QUOTE_BUDGET_IP_${kind}_15M`] = "1";
  }
  // Exercise the reviewed migration itself; ORM export does not install CHECKs.
  const measurementMigration = await readFile("migrations/0023_assisted_existing_storage.sql", "utf8");
  await db.execute(sql.raw(measurementMigration));
  await db.execute(sql.raw(measurementMigration));
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async () => ({ status: "active", userId: "fixture-root" }));
  mock.method(clerkClient.users, "getUser", async () => ({
    id: "fixture-root", primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: INITIAL_ADMIN_EMAIL, verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  for (const kind of ["calculation", "chat", "upload"] as const)
    app.post(`/fixture/public/${kind}`, meteredQuoteBudget(kind), (_req, res) => res.json({ ok: true }));
  app.use((req, _res, next) => {
    (req as any).auth = Object.assign(() => ({
      tokenType: "session_token", userId: "fixture-root", sessionId: "fixture-root",
    }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  let publicCookie = "";
  const request = (url: string, method = "GET", body?: unknown) => fetch(`${base}${url}`, {
    method, headers: { "Content-Type": "application/json", Cookie: publicCookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const expectOk = async (response: Response) => {
    assert.ok(response.status === 200 || response.status === 201, await response.clone().text());
    return response.json();
  };
  try {
    for (const kind of ["calculation", "chat", "upload"]) {
      const first = await request(`/fixture/public/${kind}`, "POST", {});
      assert.equal(first.status, 200);
      publicCookie ||= first.headers.getSetCookie().find(value => value.startsWith("usg_visitor="))!.split(";")[0];
      assert.equal((await request(`/fixture/public/${kind}`, "POST", {})).status, 429);
    }
    // The rest of this real authenticated create/save/finalize journey shares
    // the exhausted browser cookie and network, without resetting allowances.
    await expectOk(await request("/api/impersonate/current"));
    const [branch] = await db.select().from(ustorageBranches);
    assert.ok(branch);
    const loopbackFetch = globalThis.fetch;
    const listingUrls: string[] = [];
    mock.method(globalThis, "fetch", async (input: any, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === "u-storage.com.mx" && url.pathname === "/plugin/datos") {
        listingUrls.push(url.toString());
        return Response.json({ [branch.externalId!]: { m: Object.fromEntries(Array.from({ length: 14 }, (_, i) =>
          [String(i), { me: i + 0.25, heig: 2.4, available: false }])) } });
      }
      return loopbackFetch(input, init);
    });
    const sizes = await expectOk(await request(`/api/ustorage/reported-sizes?branchId=${branch.id}&volumeM3=999`));
    assert.equal(sizes.status, "reported");
    assert.equal(sizes.coverage, "partial");
    assert.equal(sizes.branchId, branch.id);
    assert.equal(sizes.options.length, 14);
    assert.equal(listingUrls.length, 1, "One bounded unfiltered provider request");
    const sameSizes = await expectOk(await request(`/api/ustorage/reported-sizes?branchId=${branch.id}&volumeM3=1`));
    assert.deepEqual(sameSizes.options, sizes.options, "Inventory cannot filter an existing branch size");
    assert.equal(listingUrls.length, 1, "Read-only source is cached independently from rental recommendations");
    assert.equal((await request("/api/ustorage/reported-sizes?branchId=not-an-official-branch")).status, 404);
    const selectedUnit = { code: "synthetic-selected-unit", usableSizeM2: 5.946, heightM: 2.4, capacityM3: 14.2704 };
    const customerSelection = await expectOk(await request("/api/quotes/partial", "POST", {
      fromAddress: "Synthetic customer origin", toAddress: branch.address, toBranchId: branch.id,
      homeSize: "medium", quoteSessionId: `qs_${crypto.randomUUID()}`,
      storageContractStatus: "needs_unit", storageRentalIntent: "reserve",
      storageSizeM2: selectedUnit.usableSizeM2, storageSizeLabel: "Selected 5.946 m²", storageSelectedUnitCode: selectedUnit.code,
      storageSelectedUnitSnapshot: selectedUnit,
    }));
    const customerQuote = await storage.getQuote(customerSelection.quote.id);
    assert.ok(customerQuote);
    assert.equal(Number(customerQuote.storageSizeM2), 5.95, "The legacy summary area is saved on initial creation");
    assert.equal(customerQuote.storageSelectedUnitCode, selectedUnit.code);
    assert.equal(customerQuote.storageSizeLabel, "Selected 5.946 m²");
    assert.deepEqual(customerQuote.storageSelectedUnitSnapshot, selectedUnit, "Selected height and capacity survive reload");
    assert.equal((customerQuote.storageSelectedUnitSnapshot as any).usableSizeM2, 5.946, "The actual selected unit retains full precision");
    assert.equal(customerQuote.storageExistingAreaM2, null, "A selected rental is not silently reclassified as a measured existing unit");
    await expectOk(await request("/api/quotes/partial", "POST", {
      id: customerQuote.id, quoteSessionId: customerQuote.quoteSessionId, homeSize: "large",
      fromAddress: customerQuote.fromAddress, toAddress: customerQuote.toAddress,
      fromBranchId: null, toBranchId: branch.id,
    }));
    const afterUnrelatedSave = await storage.getQuote(customerQuote.id);
    assert.equal(Number(afterUnrelatedSave?.storageSizeM2), 5.95, "Later autosaves do not clear the customer's size");
    assert.deepEqual(afterUnrelatedSave?.storageSelectedUnitSnapshot, selectedUnit);
    const prefix = "/api/admin/assisted-quotes/drafts";
    const created = await expectOk(await request(prefix, "POST", { customerName: "Synthetic storage customer", customerPhone: "5551234567", confirmNewLead: true }));
    const id = created.quote.id;
    for (const invalid of ["0", "-1", "'Infinity'", "'NaN'"]) {
      await assert.rejects(db.execute(sql.raw(`UPDATE quotes SET storage_existing_area_m2 = ${invalid}::numeric WHERE id = '${id}'`)));
    }
    const endpoint = `${prefix}/${id}`;
    await expectOk(await request(endpoint, "PATCH", {
      fromAddress: "Synthetic origin", toAddress: branch.address, fromBranchId: null, toBranchId: branch.id,
      homeSize: "medium", moveAvailabilityStart: "2035-01-01", moveAvailabilityEnd: "2035-01-01",
      preferredMoveDates: ["2035-01-01"], storageContractStatus: null,
      inventoryItems: [{ name: "Synthetic chair", quantity: 1, room: "living" }],
    }));
    assert.equal((await request(`${endpoint}/finalize`, "POST")).status, 400, "unanswered move-in cannot finalize");
    await expectOk(await request(endpoint, "PATCH", { storageContractStatus: "existing" }));
    const old = await expectOk(await request(`${endpoint}/resume`, "POST"));
    assert.equal(old.quote.storageExistingAreaM2, null, "legacy draft remains resumable");
    assert.equal((await request(`${endpoint}/finalize`, "POST")).status, 400, "missing measurements cannot finalize");
    for (const invalid of [0, -1, "Infinity", "NaN", "", "garbage"]) {
      assert.equal((await request(endpoint, "PATCH", { storageExistingAreaM2: invalid })).status, 400);
      assert.equal((await request(endpoint, "PATCH", { storageExistingHeightM: invalid })).status, 400);
    }
    await expectOk(await request(endpoint, "PATCH", {
      storageExistingAreaM2: 5.946, storageExistingHeightM: 2.4, storageSizeM2: 20,
      storageRentalIntent: "reserve", storageSelectedUnitCode: "must-not-leak",
      storageSelectedUnitSnapshot: { code: "must-not-leak", usableSizeM2: 20 },
      storageAvailabilityStatus: "available",
    }));
    const resumed = await expectOk(await request(`${endpoint}/resume`, "POST"));
    assert.equal(Number(resumed.quote.storageExistingAreaM2), 5.946);
    assert.equal(Number(resumed.quote.storageExistingHeightM), 2.4);
    await db.execute(sql.raw(measurementMigration));
    const afterMigrationRetry = await storage.getQuote(id);
    assert.equal(Number(afterMigrationRetry?.storageExistingAreaM2), 5.946, "Rollout retries preserve staff-recorded measurements");
    assert.equal(Number(afterMigrationRetry?.storageExistingHeightM), 2.4);
    assert.deepEqual((await storage.getQuote(customerQuote.id))?.storageSelectedUnitSnapshot, selectedUnit);
    assert.equal(Number(resumed.quote.storageSizeM2), 20);
    assert.equal(resumed.quote.storageRentalIntent, "no_reservation");
    assert.equal(resumed.quote.storageSelectedUnitSnapshot, null);
    assert.equal(resumed.quote.storageSelectedUnitCode, null);
    assert.equal(resumed.quote.storageAvailabilityStatus, null);
    await expectOk(await request(endpoint, "PATCH", { storageContractStatus: "needs_unit", storageRentalIntent: "no_reservation" }));
    const noUnit = await expectOk(await request(`${endpoint}/resume`, "POST"));
    assert.equal(noUnit.quote.storageExistingAreaM2, null);
    assert.equal(noUnit.quote.storageExistingHeightM, null);
    // Optional reservation: needs-unit can finalize without selecting a unit.
    await expectOk(await request(`${endpoint}/finalize`, "POST"));
    const second = await expectOk(await request(prefix, "POST", { customerName: "Second synthetic customer", customerPhone: "5551234568", confirmNewLead: true }));
    const secondEndpoint = `${prefix}/${second.quote.id}`;
    await expectOk(await request(secondEndpoint, "PATCH", {
      fromAddress: "Synthetic origin", toAddress: branch.address, fromBranchId: null, toBranchId: branch.id,
      homeSize: "medium", moveAvailabilityStart: "2035-01-01", moveAvailabilityEnd: "2035-01-01",
      preferredMoveDates: ["2035-01-01"], storageContractStatus: "existing",
      inventoryItems: [{ name: "Synthetic chair", quantity: 1, room: "living" }],
    }));
    await expectOk(await request(secondEndpoint, "PATCH", { storageExistingAreaM2: 1, storageExistingHeightM: 1 }));
    await expectOk(await request(`${secondEndpoint}/finalize`, "POST"));
    const stored = (await storage.getQuote(second.quote.id))!;
    assert.equal(stored.isPartial, false);
    assert.equal(Number(stored.storageExistingAreaM2), 1, "small estimate does not block moving quote");
    assert.equal(Number(stored.storageExistingHeightM), 1);
    // Changing direction retires inherited measurements, not explicit new
    // measurements entered for the verified origin in the same request.
    const third = await expectOk(await request(prefix, "POST", { customerName: "Third synthetic customer", customerPhone: "5551234569", confirmNewLead: true }));
    const thirdEndpoint = `${prefix}/${third.quote.id}`;
    await expectOk(await request(thirdEndpoint, "PATCH", {
      fromAddress: branch.address, toAddress: "Synthetic destination", fromBranchId: branch.id, toBranchId: null,
      homeSize: "medium", moveAvailabilityStart: "2035-01-01", moveAvailabilityEnd: "2035-01-01",
      storageContractStatus: "existing", storageExistingAreaM2: 10, storageExistingHeightM: 3,
      inventoryItems: [{ name: "Synthetic chair", quantity: 1, room: "living" }],
    }));
    const out = await expectOk(await request(`${thirdEndpoint}/resume`, "POST"));
    assert.equal(Number(out.quote.storageExistingAreaM2), 10);
    assert.equal(Number(out.quote.storageExistingHeightM), 3);
    await expectOk(await request(thirdEndpoint, "PATCH", {
      fromBranchId: branch.id, toBranchId: null,
      storageContractStatus: "existing", storageExistingAreaM2: 10.125, storageExistingHeightM: 3,
      storageSelectedUnitCode: "must-not-be-a-rental", storageRentalIntent: "reserve",
    }));
    const measuredOut = await expectOk(await request(`${thirdEndpoint}/resume`, "POST"));
    assert.equal(Number(measuredOut.quote.storageExistingAreaM2), 10.125);
    assert.equal(Number(measuredOut.quote.storageExistingHeightM), 3);
    assert.equal(measuredOut.quote.storageSelectedUnitCode, null);
    assert.equal(measuredOut.quote.storageRentalIntent, "no_reservation");
    await expectOk(await request(`${thirdEndpoint}/finalize`, "POST"));
    assert.equal(Number((await storage.getQuote(third.quote.id))?.storageExistingAreaM2), 10.125);
    // Both endpoints remain independently identified through authenticated
    // save/resume/finalize, including destination rental from an origin bodega.
    const [replacementBranch] = await db.insert(ustorageBranches).values({
      externalId: "synthetic-transfer-replacement", brand: "U-Storage",
      name: "Synthetic replacement branch", address: "Synthetic replacement address",
      googlePlaceId: "synthetic-transfer-replacement", lat: branch.lat, lng: branch.lng,
      catalogStatus: "official", isActive: true, url: branch.url,
    }).returning();
    for (const contract of ["existing", "needs_unit"]) {
      const started = await expectOk(await request(prefix, "POST", {
        customerName: `Synthetic transfer ${contract}`,
        customerPhone: contract === "existing" ? "5551234501" : "5551234502", confirmNewLead: true,
      }));
      const transferEndpoint = `${prefix}/${started.quote.id}`;
      await expectOk(await request(transferEndpoint, "PATCH", {
        fromAddress: branch.address, toAddress: branch.address,
        fromBranchId: branch.id, toBranchId: branch.id,
        homeSize: "medium", moveAvailabilityStart: "2035-01-01", moveAvailabilityEnd: "2035-01-01",
        preferredMoveDates: ["2035-01-01"], storageContractStatus: contract,
        inventoryItems: [{ name: "Synthetic transfer chair", quantity: 1, room: "living" }],
      }));
      await expectOk(await request(transferEndpoint, "PATCH", {
        // Change both endpoints and supply their replacement evidence in ONE
        // save. Neither supplied measurements nor the new rental may be reset.
        fromBranchId: replacementBranch.id, toBranchId: replacementBranch.id,
        storageOriginAreaM2: 10, storageOriginHeightM: null,
        ...(contract === "existing" ? { storageExistingAreaM2: 5, storageExistingHeightM: 2.4 }
          : { storageSelectedUnitCode: selectedUnit.code, storageSelectedUnitSnapshot: selectedUnit, storageRentalIntent: "reserve" }),
      }));
      const restored = await expectOk(await request(`${transferEndpoint}/resume`, "POST"));
      assert.equal(restored.quote.storageOriginAreaM2, "10");
      assert.equal(restored.quote.storageOriginHeightM, null);
      assert.equal(restored.quote.storageMoveType, "into_storage");
      assert.equal(restored.quote.storageContractStatus, contract, "origin does not override destination decision");
      assert.equal(restored.quote.storageBranchSnapshot.transfer.origin.id, replacementBranch.id);
      assert.equal(restored.quote.storageBranchSnapshot.transfer.destination.id, replacementBranch.id);
      if (contract === "existing") {
        assert.equal(Number(restored.quote.storageExistingAreaM2), 5);
        assert.equal(restored.quote.storageSelectedUnitCode, null);
      } else {
        assert.equal(restored.quote.storageSelectedUnitCode, selectedUnit.code);
        assert.deepEqual(restored.quote.storageSelectedUnitSnapshot, selectedUnit);
        assert.equal(restored.quote.storageRentalIntent, "reserve");
      }
      await expectOk(await request(`${transferEndpoint}/finalize`, "POST"));
      const handoff = await expectOk(await request(`${transferEndpoint}/storage-handoff`, "POST", {}));
      assert.equal(handoff.eligible, contract === "needs_unit");
    }
    // Missing optional metadata must not break authorized lists, detail,
    // draft creation/resume, or basic saves. Positive input fails atomically.
    const moveOutInput = {
      fromAddress: branch.address, toAddress: "Synthetic move-out destination", fromBranchId: branch.id,
      homeSize: "medium", storageContractStatus: "existing", quoteSessionId: `qs_${crypto.randomUUID()}`,
      storageExistingAreaM2: 7.123, storageExistingHeightM: 3.1,
    };
    const moveOut = await expectOk(await request("/api/quotes/partial", "POST", moveOutInput));
    const moveOutId = moveOut.quote.id;
    let moveOutSaved = await storage.getQuote(moveOutId);
    assert.equal(Number(moveOutSaved?.storageExistingAreaM2), 7.123);
    assert.equal(Number(moveOutSaved?.storageExistingHeightM), 3.1);
    for (const invalid of [0, -1, "Infinity", "not-a-number", true]) {
      assert.equal((await request("/api/quotes/partial", "POST", {
        ...moveOutInput, id: moveOutId, storageExistingAreaM2: invalid,
      })).status, 400);
    }
    await expectOk(await request("/api/quotes/partial", "POST", {
      ...moveOutInput, id: moveOutId, storageExistingHeightM: null,
    }));
    moveOutSaved = await storage.getQuote(moveOutId);
    assert.equal(Number(moveOutSaved?.storageExistingAreaM2), 7.123, "Area-only measurements persist");
    assert.equal(moveOutSaved?.storageExistingHeightM, null);
    await expectOk(await request("/api/quotes/partial", "POST", {
      ...moveOutInput, id: moveOutId, storageExistingAreaM2: null, storageExistingHeightM: null,
    }));
    assert.equal((await storage.getQuote(moveOutId))?.storageExistingAreaM2, null, "Opt-out clears recorded measurements");
    assert.equal((await request("/api/quotes/partial", "POST", {
      ...moveOutInput, fromAddress: "Synthetic non-storage origin", toAddress: branch.address,
      fromBranchId: null, toBranchId: branch.id,
      storageContractStatus: "needs_unit",
    })).status, 400, "Rental sizes cannot masquerade as measured origin units");
    await expectOk(await request("/api/quotes/partial", "POST", { ...moveOutInput, id: moveOutId }));
    await expectOk(await request("/api/quotes/partial", "POST", {
      id: moveOutId, quoteSessionId: moveOutInput.quoteSessionId, homeSize: "medium",
      fromAddress: "Synthetic new origin", toAddress: branch.address, fromBranchId: null, toBranchId: branch.id,
    }));
    assert.equal((await storage.getQuote(moveOutId))?.storageExistingAreaM2, null, "Endpoint changes retire old measurements");
    const publicFields = {
      homeSize: "medium", moveAvailabilityStart: "2035-01-01", moveAvailabilityEnd: "2035-01-01",
      preferredMoveDates: ["2035-01-01"], blockedMoveDates: [],
      storageContractStatus: "existing", storageRentalIntent: "no_reservation",
      inventoryItems: [{ name: "Synthetic chair", quantity: 1, room: "living" }],
    };
    for (const outOfStorage of [true, false]) {
      const input = { ...publicFields, quoteSessionId: `qs_${crypto.randomUUID()}`,
        contactName: "Synthetic public storage contact", contactEmail: `${crypto.randomUUID()}@example.test`,
        fromAddress: outOfStorage ? branch.address : "Synthetic pickup address",
        toAddress: outOfStorage ? "Synthetic destination address" : branch.address,
        fromBranchId: outOfStorage ? branch.id : null, toBranchId: outOfStorage ? null : branch.id,
        storageExistingAreaM2: 7.123, storageExistingHeightM: 3.1 };
      const saved = await expectOk(await request("/api/quotes/partial", "POST", input));
      const reloaded = await storage.getQuote(saved.quote.id);
      assert.equal(Number(reloaded?.storageExistingAreaM2), 7.123);
      assert.equal(Number(reloaded?.storageExistingHeightM), 3.1);
      if (!outOfStorage) {
        await expectOk(await request("/api/quotes/partial", "POST", {
          ...input, id: saved.quote.id, storageContractStatus: "needs_unit",
          storageExistingAreaM2: undefined, storageExistingHeightM: undefined,
        }));
        assert.equal((await storage.getQuote(saved.quote.id))?.storageExistingAreaM2, null,
          "Ownership change clears evidence even for older clients omitting resets");
      }
      await expectOk(await request("/api/quotes/partial", "POST", { ...input, id: saved.quote.id }));
      const receipt = await expectOk(await request(`/api/quotes/${saved.quote.id}/submit`, "POST", { quoteSessionId: input.quoteSessionId }));
      assert.equal((await storage.getQuote(saved.quote.id))?.isPartial, false);
      assert.equal(Number((await storage.getQuote(saved.quote.id))?.storageExistingAreaM2), 7.123);
      assert.equal((await storage.getQuote(saved.quote.id))?.storageSelectedUnitCode, null);
      assert.deepEqual(await expectOk(await request("/api/ustorage/reservation-handoff", "POST", {
        receipt: receipt.storageReceipt, open: true,
      })), { eligible: false });
    }

    await db.execute(sql`ALTER TABLE quotes DROP COLUMN storage_existing_area_m2,
      DROP COLUMN storage_existing_height_m`);
    const countBeforeUnavailable = await db.execute(sql`SELECT count(*)::int AS count FROM quotes`);
    const unavailablePublic = await request("/api/quotes/partial", "POST", {
      ...moveOutInput, quoteSessionId: `qs_${crypto.randomUUID()}`,
    });
    assert.equal(unavailablePublic.status, 503);
    assert.equal((await unavailablePublic.json()).code, "STORAGE_MEASUREMENTS_UNAVAILABLE");
    assert.deepEqual((await db.execute(sql`SELECT count(*)::int AS count FROM quotes`)).rows,
      countBeforeUnavailable.rows, "Unavailable optional persistence never acknowledges a saved size");
    await expectOk(await request("/api/quotes/partial", "POST", {
      ...moveOutInput, quoteSessionId: `qs_${crypto.randomUUID()}`,
      storageExistingAreaM2: null, storageExistingHeightM: null,
    }));
    const beforeReads = await db.execute(sql`SELECT jsonb_agg(to_jsonb(q) ORDER BY id) AS records FROM quotes q`);
    const list = await expectOk(await request("/api/admin/quotes"));
    assert.ok(list.quotes.some((quote: any) => quote.id === id));
    const detail = await expectOk(await request(`/api/admin/quotes/${id}`));
    assert.equal(detail.quote.storageExistingMeasurementsAvailable, false);
    assert.equal(detail.quote.storageExistingAreaM2, undefined);
    assert.deepEqual((await db.execute(sql`SELECT jsonb_agg(to_jsonb(q) ORDER BY id) AS records FROM quotes q`)).rows, beforeReads.rows);
    const fourth = await expectOk(await request(prefix, "POST", {
      customerName: "Fourth synthetic customer", customerPhone: "5551234570", confirmNewLead: true,
    }));
    const fourthEndpoint = `${prefix}/${fourth.quote.id}`;
    const resumedWithoutMetadata = await expectOk(await request(`${fourthEndpoint}/resume`, "POST"));
    assert.equal(resumedWithoutMetadata.quote.storageExistingMeasurementsAvailable, false);
    const withoutMeasurements = { ...publicFields, quoteSessionId: `qs_${crypto.randomUUID()}`,
      contactName: "Synthetic no-measurement contact", contactEmail: `${crypto.randomUUID()}@example.test`,
      fromAddress: branch.address, toAddress: "Synthetic destination address", fromBranchId: branch.id, toBranchId: null };
    const unrelated = await expectOk(await request("/api/quotes/partial", "POST", withoutMeasurements));
    await expectOk(await request("/api/quotes/partial", "POST", { ...withoutMeasurements, id: unrelated.quote.id }));
    await expectOk(await request(`/api/quotes/${unrelated.quote.id}/submit`, "POST", { quoteSessionId: withoutMeasurements.quoteSessionId }));
    assert.equal((await storage.getQuote(unrelated.quote.id))?.isPartial, false, "Optional schema does not block ordinary submissions");
    await expectOk(await request(fourthEndpoint, "PATCH", { homeSize: "medium", storageExistingAreaM2: null }));
    const beforeWrite = await storage.getQuote(fourth.quote.id);
    const unavailable = await request(fourthEndpoint, "PATCH", { homeSize: "large", storageExistingAreaM2: 9 });
    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).code, "STORAGE_MEASUREMENTS_UNAVAILABLE");
    assert.deepEqual(await storage.getQuote(fourth.quote.id), beforeWrite);
    await assert.rejects(storage.updateQuote(fourth.quote.id, {
      homeSize: "large", storageExistingHeightM: "3",
    }), (error: any) => error.code === "STORAGE_MEASUREMENTS_UNAVAILABLE");
    assert.deepEqual(await storage.getQuote(fourth.quote.id), beforeWrite, "Storage-level writes roll back atomically too");
    // Installing only one column is not a complete metadata rollout.
    await db.execute(sql`ALTER TABLE quotes ADD COLUMN storage_existing_area_m2 numeric`);
    assert.equal((await storage.getQuote(fourth.quote.id))?.storageExistingMeasurementsAvailable, false);
    assert.equal((await request(fourthEndpoint, "PATCH", { storageExistingAreaM2: 9 })).status, 503);
    assert.deepEqual(await storage.getQuote(fourth.quote.id), beforeWrite, "Partial rollout remains atomic");
    // Finish the reviewed additive rollout only in this disposable database,
    // then retry the very same rejected draft rather than creating another.
    await db.execute(sql.raw(measurementMigration));
    const constraints = await db.execute(sql`SELECT conname FROM pg_constraint
      WHERE conrelid='public.quotes'::regclass AND convalidated
      AND conname IN ('quotes_existing_area_positive','quotes_existing_height_positive')`);
    assert.equal(constraints.rows.length, 2);
    assert.equal((await storage.getQuote(fourth.quote.id))?.storageExistingMeasurementsAvailable, true);
    await expectOk(await request(fourthEndpoint, "PATCH", {
      fromAddress: "Synthetic recovered origin", toAddress: branch.address,
      fromBranchId: null, toBranchId: branch.id,
    }));
    await expectOk(await request(fourthEndpoint, "PATCH", {
      fromAddress: "Synthetic recovered origin", toAddress: branch.address,
      fromBranchId: null, toBranchId: branch.id, homeSize: "medium",
      ...publicFields, storageExistingAreaM2: 9.125, storageExistingHeightM: 2.75,
    }));
    const recovered = await expectOk(await request(`${fourthEndpoint}/resume`, "POST"));
    assert.equal(Number(recovered.quote.storageExistingAreaM2), 9.125);
    assert.equal(Number(recovered.quote.storageExistingHeightM), 2.75);
    await expectOk(await request(`${fourthEndpoint}/finalize`, "POST"));
    const recoveredSubmitted = await storage.getQuote(fourth.quote.id);
    assert.equal(recoveredSubmitted?.isPartial, false);
    assert.equal(Number(recoveredSubmitted?.storageExistingAreaM2), 9.125);
    assert.equal(recoveredSubmitted?.storageBranchId, branch.id);
    assert.equal(recoveredSubmitted?.storageRentalIntent, "no_reservation");
    assert.equal(recoveredSubmitted?.storageSelectedUnitCode, null);
    await db.execute(sql`ALTER TABLE quotes DROP COLUMN from_address`);
    assert.equal((await request("/api/admin/quotes")).status, 503, "Required-column drift is still a failure");
  } finally {
    for (const kind of ["CALCULATION", "CHAT", "UPLOAD"]) {
      delete process.env[`QUOTE_BUDGET_${kind}_15M`];
      delete process.env[`QUOTE_BUDGET_IP_${kind}_15M`];
    }
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
