import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { users, moverProfiles, quotes, quoteInvitations, quoteBids, sourcingLaunch,
  sourcingRounds, sourcingCommitments, operationalServices, quoteOfferRevisions } from "@shared/schema";
import { commercialEvidence } from "./services/quoteLifecycle";
import { sourcingSummary, directLaunchEnabled } from "./services/quoteSourcing";
import { biddingSummary, biddingLaunchEnabled } from "./services/sourcingBidding";
import { storage } from "./storage";

after(() => pool.end());

test("additive sourcing migrations preserve old bidding/dispatch records without manufacturing send, funds or launch approval", async () => {
  const [owner] = await db.insert(users).values({ email: "compatibility-owner@example.test" }).returning();
  const [partner] = await db.insert(moverProfiles).values({ userId: owner.id, companyName: "Historical Mover" }).returning();
  const historical = await db.insert(quotes).values(["bidding", "dispatch"].map(workflowMode => ({
    userId: owner.id, fromAddress: "Historical origin", toAddress: "Historical destination", homeSize: "studio", serviceMode: "general_point_to_point",
    workflowMode, workflowStatus: workflowMode === "bidding" ? "bidding_closed" : "dispatch_planning",
    status: "pending", suggestedPrice: "1400",
  }))).returning();
  const [invitation] = await db.insert(quoteInvitations).values({ quoteId: historical[0].id, moverProfileId: partner.id,
    status: "accepted", quotedAmount: "1400", emailStatus: "sent", emailSentAt: new Date() }).returning();
  const [bid] = await db.insert(quoteBids).values({ quoteId: historical[0].id, invitationId: invitation.id,
    moverProfileId: partner.id, amount: "1200", status: "accepted" }).returning();
  const migrations = ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql",
    "0020_quote_finance.sql", "0064_direct_sourcing.sql", "0065_sourcing_bidding.sql"];
  for (const file of migrations) await pool.query(await readFile(`migrations/${file}`, "utf8"));
  const migrated = await db.select().from(quotes);
  // Reapplying reviewed guards is safe; neither installation creates evidence.
  for (const file of migrations.slice(3)) await pool.query(await readFile(`migrations/${file}`, "utf8"));
  assert.deepEqual(await db.select().from(quotes), migrated);
  assert.deepEqual(await db.query.quoteInvitations.findFirst({ where: eq(quoteInvitations.id, invitation.id) }), invitation);
  assert.deepEqual(await db.query.quoteBids.findFirst({ where: eq(quoteBids.id, bid.id) }), bid);
  for (const old of historical) {
    const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, old.id) }))!;
    assert.equal(saved.workflowMode, old.workflowMode);
    assert.equal(saved.workflowStatus, old.workflowStatus);
    assert.equal(saved.sourcingRequired, false);
    const evidence = await commercialEvidence(db, saved);
    assert.equal(evidence.currentSend, false);
    assert.equal(evidence.fullyPaid, false);
    assert.equal((await sourcingSummary(old.id)).current, null);
    assert.deepEqual((await biddingSummary(old.id)).rounds, []);
  }
  for (const table of [sourcingLaunch, sourcingRounds, sourcingCommitments, operationalServices, quoteOfferRevisions])
    assert.equal((await db.select().from(table)).length, 0);
  assert.equal(await directLaunchEnabled(), false);
  assert.equal(await biddingLaunchEnabled(), false);
  await assert.rejects(storage.acceptBid(bid.id, historical[0].id), /read-only/);
  assert.equal((await db.query.quoteBids.findFirst({ where: eq(quoteBids.id, bid.id) }))!.status, "accepted");
});
