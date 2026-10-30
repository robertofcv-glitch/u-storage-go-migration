import test from "node:test";
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { db, pool } from "../db";
import { storage } from "../storage";
import { ustorageBranches } from "@shared/schema";
import { restoreQuoteEndpoints } from "@shared/quoteEndpointSelection";
import { getStorageMoveContext } from "@shared/storageMoveContext";
import { storageTransfer } from "@shared/storageTransfer";
import { submittedStorageSelection } from "./submittedStorage";
import { validAssistedStorageDecision } from "@shared/existingStorageAssessment";
import { assistedQuoteDraftSchema } from "./assistedQuote";

test("transfer persistence keeps independent official identities, optional origin, destination measurements and rental choice", async () => {
  await db.execute(sql.raw(await readFile("migrations/0023_assisted_existing_storage.sql", "utf8")));
  const branches = await db.select().from(ustorageBranches).where(and(
    eq(ustorageBranches.isActive, true), eq(ustorageBranches.catalogStatus, "official")));
  assert.ok(branches.length >= 1);
  const [origin] = branches;
  const [destination, other] = await db.insert(ustorageBranches).values(["destination", "other"].map(key => ({
    externalId: `transfer-${key}`, brand: "U-Storage", name: `Synthetic ${key}`,
    address: `Synthetic official ${key} address`, googlePlaceId: `synthetic-${key}`,
    lat: origin.lat, lng: origin.lng, catalogStatus: "official", isActive: true,
  }))).returning();
  await storage.updateUstorageSettings({
    branchMovesEnabled: true, generalMovesEnabled: true, intoStorageEnabled: true, outOfStorageEnabled: true,
  });
  try {
    for (const assisted of [false, true]) {
      const created = await storage.createQuote({
        fromAddress: "Untrusted origin", toAddress: "Untrusted destination",
        fromBranchId: origin.id, toBranchId: destination.id,
        homeSize: "medium", isPartial: true,
        quoteOrigin: assisted ? "assisted" : "public",
        storageContractStatus: "existing",
        storageExistingAreaM2: "5", storageExistingHeightM: "2.8",
        storageOriginAreaM2: "10", storageOriginHeightM: "3",
      });
      assert.equal(created.fromAddress, origin.address);
      assert.equal(created.toAddress, destination.address);
      assert.equal(created.storageOriginAreaM2, "10");
      assert.equal(created.storageExistingAreaM2, "5");
      assert.ok(validAssistedStorageDecision(created), "smaller destination does not block submission");
      const saved = (await storage.getQuote(created.id))!;
      assert.deepEqual(restoreQuoteEndpoints(saved as any).selection,
        { fromBranchId: origin.id, toBranchId: destination.id });
      const context = getStorageMoveContext(saved);
      assert.equal(context.originBranch?.id, origin.id);
      assert.equal(context.destinationBranch?.id, destination.id);
      assert.equal(context.labels.directionEn, "Between storage units");
      const withoutHeight = await storage.updateQuote(saved.id, { storageOriginHeightM: null });
      assert.equal(withoutHeight.storageOriginAreaM2, "10");
      assert.equal(withoutHeight.storageOriginHeightM, null);
      assert.ok(validAssistedStorageDecision(withoutHeight));
      const manual = await storage.updateQuote(saved.id, { storageOriginAreaM2: "7.2" });
      assert.equal(manual.storageOriginAreaM2, "7.2");
      assert.equal(manual.storageExistingAreaM2, "5");
      const changedOrigin = await storage.updateQuote(saved.id, { fromBranchId: other.id });
      assert.equal(changedOrigin.storageOriginAreaM2, null);
      assert.equal(changedOrigin.storageExistingAreaM2, "5");
      await storage.updateQuote(saved.id, {
        storageOriginAreaM2: "8", storageOriginHeightM: "2",
        storageContractStatus: "needs_unit",
        storageSelectedUnitCode: "chosen",
        storageSelectedUnitSnapshot: { code: "chosen", usableSizeM2: 4, heightM: 3 },
        storageRentalIntent: "reserve",
      });
      const changedOriginAgain = await storage.updateQuote(saved.id, { fromBranchId: origin.id });
      assert.equal(changedOriginAgain.storageSelectedUnitCode, "chosen");
      assert.equal(changedOriginAgain.storageExistingAreaM2, null);
      assert.equal(changedOriginAgain.storageOriginAreaM2, null);
      const originMeasured = await storage.updateQuote(saved.id, { storageOriginAreaM2: "9" });
      const changedDestination = await storage.updateQuote(saved.id, { toBranchId: other.id });
      assert.equal(changedDestination.storageOriginAreaM2, originMeasured.storageOriginAreaM2);
      assert.equal(changedDestination.storageSelectedUnitCode, null);
      assert.equal(storageTransfer(changedDestination.storageBranchSnapshot)?.origin.id, origin.id);
      const noOriginSize = await storage.updateQuote(saved.id, {
        storageOriginAreaM2: null, storageOriginHeightM: null,
        storageSelectedUnitCode: "new-choice",
        storageSelectedUnitSnapshot: { code: "new-choice", usableSizeM2: 4 },
        storageRentalIntent: "reserve",
      });
      assert.equal(noOriginSize.storageOriginAreaM2, null);
      assert.deepEqual(submittedStorageSelection({ ...noOriginSize, isPartial: false }),
        { branchId: other.id, code: "new-choice" });
      assert.equal(submittedStorageSelection({ ...noOriginSize, isPartial: false, storageContractStatus: "existing" }), null);
      const finalized = await storage.updateQuote(saved.id, { isPartial: false });
      assert.deepEqual(storageTransfer((await storage.getQuote(saved.id))!.storageBranchSnapshot),
        storageTransfer(finalized.storageBranchSnapshot));
      await assert.rejects(storage.updateQuote(saved.id, { fromBranchId: other.id }), /cannot be changed/);
    }
    const parsed = assistedQuoteDraftSchema.parse({ storageOriginAreaM2: "6.5", storageOriginHeightM: null });
    assert.equal(parsed.storageOriginAreaM2, 6.5);
    assert.equal(parsed.storageOriginHeightM, null);
    assert.equal(assistedQuoteDraftSchema.safeParse({ storageOriginAreaM2: -1 }).success, false);
  } finally { await pool.end(); }
});
