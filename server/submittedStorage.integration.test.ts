import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { db, pool } from "./db";
import { freshLaunchState, ustorageBranches, quotes } from "@shared/schema";
import { registerRoutes } from "./routes";
import { storage } from "./storage";
import { storageReceipt, storageReceiptQuoteId } from "./services/submittedStorage";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";

test("submitted storage: narrow receipts, staff guards, fresh official-unit validation and immutable quotes", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.SESSION_SECRET = "synthetic_submitted_storage_signing_key";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async () => ({ status: "active", userId: "fixture-root" }));
  mock.method(clerkClient.users, "getUser", async () => ({
    id: "fixture-root", primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: INITIAL_ADMIN_EMAIL, verification: { status: "verified" } }],
  }));
  let available = true, wrongBranch = false, size = 5, checks = 0;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const authenticated = req.get("x-fixture-auth") === "root";
    (req as any).auth = Object.assign(() => ({
      tokenType: "session_token", userId: authenticated ? "fixture-root" : null,
      sessionId: authenticated ? "fixture-root" : null,
    }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const [branch] = await db.select().from(ustorageBranches);
  assert.ok(branch?.googlePlaceId);
  const [previousBranch] = await db.insert(ustorageBranches).values({
    externalId: "synthetic-previous-transfer", brand: "U-Storage",
    name: "Previous transfer branch", address: "Synthetic previous transfer address",
    googlePlaceId: "synthetic-previous-transfer", lat: branch.lat, lng: branch.lng,
    catalogStatus: "official", isActive: true,
  }).returning();
  app.get("/fixture/availability", (_req, res) => {
    checks++;
    res.json({ units: available ? [{ code: "chosen", usableSizeM2: size,
      branchGooglePlaceId: wrongBranch ? "another-branch" : branch.googlePlaceId }] : [] });
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  process.env.U_STORAGE_AVAILABILITY_URL = `${base}/fixture/availability`;
  const send = (path: string, body: unknown, staff = false) => fetch(`${base}${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(staff ? { "x-fixture-auth": "root" } : {}) },
    body: JSON.stringify(body),
  });
  try {
    await send("/api/impersonate/current", {}, true);
    const [quote] = await db.insert(quotes).values({
      fromAddress: "Synthetic origin", toAddress: branch.address, homeSize: "medium", serviceMode: "branch_connected",
      isPartial: false, storageMoveType: "into_storage", storageBranchId: branch.id,
      storageContractStatus: "needs_unit", storageRentalIntent: "reserve",
      storageSelectedUnitCode: "chosen", storageSelectedUnitSnapshot: { code: "chosen", usableSizeM2: 5 },
      contactName: "Private Contact", contactEmail: "private@example.test", contactPhone: "5550000000",
    }).returning();
    const receipt = storageReceipt(quote).storageReceipt;
    assert.equal(storageReceiptQuoteId(receipt), quote.id);
    assert.equal(storageReceiptQuoteId(receipt + "x"), null);
    const path = "/api/ustorage/reservation-handoff";
    for (const body of [{}, { branchId: branch.id, code: "chosen" }, { receipt: quote.quoteNumber }, { receipt: receipt + "x" }])
      assert.equal((await send(path, body)).status, 403);
    const before = await storage.getQuote(quote.id);
    const expired = storageReceipt({ ...quote, updatedAt: new Date("2001-01-01") }).storageReceipt;
    assert.equal((await send(path, { receipt: expired })).status, 403);
    const summary = await send(path, { receipt });
    assert.equal(summary.status, 200);
    assert.equal(summary.headers.get("cache-control"), "no-store");
    assert.deepEqual(await summary.json(), { eligible: true, branchName: branch.name, code: "chosen", unit: { usableSizeM2: 5 } });
    assert.equal(checks, 0, "Receipt refresh doesn't open or query the rental provider");
    for (let i = 0; i < 2; i++) {
      const response = await send(path, { receipt, open: true, branchId: "ignored", code: "ignored" });
      assert.equal(response.status, 200, await response.clone().text());
      const url = new URL((await response.json()).reservationUrl);
      assert.match(url.hostname, /^(www\.)?u-storage\.com\.mx$/);
      assert.equal(url.protocol, "https:");
      assert.deepEqual([...url.searchParams], [["code", "chosen"]]);
    }
    assert.equal(checks, 2, "Each explicit click bypasses cached availability");
    available = false;
    assert.equal((await send(path, { receipt, open: true })).status, 409);
    available = true; size = 8;
    assert.equal((await send(path, { receipt, open: true })).status, 409);
    size = 5; wrongBranch = true;
    assert.equal((await send(path, { receipt, open: true })).status, 409);
    wrongBranch = false;
    assert.deepEqual(await storage.getQuote(quote.id), before, "Handoffs never mutate commercial snapshots or reservation confirmation");
    for (const patch of [{ isPartial: true }, { storageContractStatus: "existing" }, { storageMoveType: "out_of_storage" },
      { storageSelectedUnitCode: null }, { storageRentalIntent: "no_reservation" }, { storageReservationStatus: "confirmed" }]) {
      const [item] = await db.insert(quotes).values({ ...quote, id: undefined, quoteNumber: null, ...patch }).returning();
      const response = await send(path, { receipt: storageReceipt(item).storageReceipt, open: true });
      if (patch.isPartial) assert.equal(response.status, 403);
      else assert.deepEqual(await response.json(), { eligible: false });
    }
    const [assisted] = await db.insert(quotes).values({ ...quote, id: undefined, quoteNumber: null, quoteOrigin: "assisted" }).returning();
    assert.equal((await send(path, { receipt: storageReceipt(assisted).storageReceipt, open: true })).status, 403);
    const staffPath = `/api/admin/assisted-quotes/drafts/${assisted.id}/storage-handoff`;
    assert.equal((await send(staffPath, { open: true })).status, 401);
    assert.equal((await send(staffPath, { open: true }, true)).status, 200);
    assert.deepEqual(await (await send(`/api/admin/assisted-quotes/drafts/${assisted.id}/completion`, {}, true)).json(),
      { submitted: true, id: assisted.id, reference: assisted.quoteNumber || assisted.id });
    const [assistedDraft] = await db.insert(quotes).values({
      ...assisted, id: undefined, isPartial: true, quoteNumber: null,
    }).returning();
    assert.equal((await send(`/api/admin/assisted-quotes/drafts/${assistedDraft.id}/storage-handoff`, { open: true }, true)).status, 403);
    // Exercise issuance through real draft persistence and finalization, for
    // guests and signed-in customers, not just a synthetic receipt fixture.
    for (const signedIn of [false, true]) for (const transfer of [false, true]) {
      const input = {
        quoteSessionId: `qs_${crypto.randomUUID()}`, fromAddress: "Synthetic origin", toAddress: branch.address,
        toBranchId: branch.id, homeSize: "medium", contactName: "Synthetic moving contact",
        ...(transfer ? { fromBranchId: branch.id, storageOriginAreaM2: 12, storageOriginHeightM: 3 } : {}),
        contactEmail: signedIn ? INITIAL_ADMIN_EMAIL : "moving-guest@example.test",
        moveAvailabilityStart: "2035-02-01", moveAvailabilityEnd: "2035-02-03",
        preferredMoveDates: ["2035-02-02"], blockedMoveDates: [],
        storageContractStatus: "needs_unit", storageRentalIntent: "reserve", storageSelectedUnitCode: "chosen",
        storageSelectedUnitSnapshot: { code: "chosen", usableSizeM2: 5 },
        inventoryItems: [{ name: "Synthetic chair", quantity: 3, category: "chairs", room: "living" }],
      };
      const created = await send("/api/quotes/partial", transfer ? {
        ...input, fromBranchId: previousBranch.id, toBranchId: previousBranch.id,
        storageOriginAreaM2: 6, storageOriginHeightM: 2,
        storageSelectedUnitCode: "previous-unit",
        storageSelectedUnitSnapshot: { code: "previous-unit", usableSizeM2: 8 },
      } : input, signedIn);
      assert.equal(created.status, 200, await created.clone().text());
      const draft = (await created.json()).quote;
      // A single public/customer save changes endpoints and their evidence.
      const changed = await send("/api/quotes/partial", { ...input, id: draft.id }, signedIn);
      assert.equal(changed.status, 200, await changed.clone().text());
      const resumed = (await storage.getQuote(draft.id))!;
      if (transfer) {
        assert.equal((resumed.storageBranchSnapshot as any).transfer.origin.id, branch.id);
        assert.equal((resumed.storageBranchSnapshot as any).transfer.destination.id, branch.id);
        assert.equal(resumed.storageOriginAreaM2, "12");
        assert.equal(resumed.storageOriginHeightM, "3");
        assert.equal(resumed.storageSelectedUnitCode, "chosen");
        assert.equal(resumed.storageRentalIntent, "reserve");
        assert.deepEqual(resumed.storageSelectedUnitSnapshot, input.storageSelectedUnitSnapshot);
      }
      assert.equal((await send(path, { receipt: draft.quoteNumber, open: true })).status, 403);
      const submitted = await send(`/api/quotes/${draft.id}/${signedIn ? "link-user" : "submit"}`, input, signedIn);
      assert.equal(submitted.status, 200, await submitted.clone().text());
      const issued = await submitted.json();
      const savedQuote = await storage.getQuote(draft.id);
      assert.equal(savedQuote?.isPartial, false);
      assert.equal(savedQuote?.contactName, input.contactName);
      assert.equal(savedQuote?.storageBranchId, branch.id);
      assert.equal(savedQuote?.storageSelectedUnitCode, "chosen");
      if (transfer) {
        assert.equal((savedQuote?.storageBranchSnapshot as any).transfer.origin.id, branch.id);
        assert.equal(savedQuote?.storageOriginAreaM2, "12");
        assert.equal(savedQuote?.storageOriginHeightM, "3");
      }
      assert.equal((await send(path, { receipt: issued.storageReceipt, open: true })).status, 200);
    }
  } finally {
    delete process.env.U_STORAGE_AVAILABILITY_URL;
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll();
    await pool.end();
  }
});
