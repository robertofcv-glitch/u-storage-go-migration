import test, { after } from "node:test";
import assert from "node:assert/strict";
import { db, pool } from "./db";
import { users, moverProfiles, companies, quotes, quoteBids, quoteInvitations } from "@shared/schema";
import { moverWork } from "./services/moverWork";

after(() => pool.end());
test("legacy bids and invitations remain history without inferred modern selection or paid work", async () => {
  const [user] = await db.insert(users).values({ email: "legacy-work@example.test" }).returning();
  const [profile] = await db.insert(moverProfiles).values({ userId: user.id, companyName: "Historical Mover", partnerStatus: "inactive" }).returning();
  await db.insert(companies).values({ id: profile.id, moverProfileId: profile.id, ownerUserId: user.id,
    name: profile.companyName, classification: "partner" });
  const [q] = await db.insert(quotes).values({ serviceMode: "general_point_to_point", homeSize: "small",
    fromAddress: "Historical origin", toAddress: "Historical destination", workflowMode: "bidding" }).returning();
  const [invitation] = await db.insert(quoteInvitations).values({ quoteId: q.id, moverProfileId: profile.id }).returning();
  const [bid] = await db.insert(quoteBids).values({ quoteId: q.id, moverProfileId: profile.id, invitationId: invitation.id,
    amount: "1500", currency: "MXN", status: "submitted" }).returning();
  const work = await moverWork(profile.id);
  assert.equal(work.counts.history, 1);
  assert.equal(work.items[0].bidId, bid.id);
  assert.equal(work.items[0].resolution, "read_only");
  assert.equal(work.facts.selectedCommitments, 0);
  assert.equal(work.facts.paidBookings, 0);
  assert.equal(work.eligibility.bidding, false);
  const linked = await moverWork(profile.id);
  assert.equal(linked.items.length, 1, "a legacy invitation and its own bid are one historical opportunity");
  assert.equal(linked.items[0].bidId, bid.id);
  assert.equal(linked.items[0].selected, false);
  assert.equal(linked.items[0].href, "/mover/dashboard/quotes");
});
