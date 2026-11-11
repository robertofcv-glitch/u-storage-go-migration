import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { biddingSchemaReady } from "./services/biddingSchemaReadiness";
import { biddingLaunchEnabled, closeRound, sendBidInvitation, selectedBidIssue } from "./services/sourcingBidding";
import { installPrivateConsole } from "./privateLogging";

after(() => pool.end());

test("nonempty retained bidding reads survive the exact four-column gap and forward-only staged upgrade", async () => {
  await db.execute(sql`INSERT INTO users(id,email) VALUES ('history-owner','history@example.test')`);
  // The schema-failure check must reach the command with current authority,
  // rather than relying on the historical owner's identity as a staff grant.
  await db.execute(sql`INSERT INTO user_roles(user_id,role) VALUES ('history-owner','admin'),('history-owner','super_admin')`);
  await db.execute(sql`INSERT INTO mover_profiles(id,user_id,company_name) VALUES ('history-mover','history-owner','Historical Mover')`);
  await db.execute(sql`INSERT INTO quotes(id,user_id,from_address,to_address,home_size,is_partial,service_mode)
    VALUES ('history-quote','history-owner','Synthetic origin','Synthetic destination','studio',false,'general_move')`);
  await db.execute(sql`INSERT INTO quote_invitations(id,quote_id,mover_profile_id,status,email_status,email_sent_at,message)
    VALUES ('history-invite','history-quote','history-mover','accepted','sent','2025-01-01','Original invitation')`);
  await db.execute(sql`INSERT INTO quote_bids(id,quote_id,mover_profile_id,invitation_id,amount,status,admin_review_status,notes,client_preference_rank)
    VALUES ('history-bid','history-quote','history-mover','history-invite',1200,'submitted','approved','Original bid',2)`);
  await db.execute(sql`ALTER TABLE quote_bids DROP COLUMN round_id, DROP COLUMN bid_terms;
    ALTER TABLE quote_invitations DROP COLUMN round_id, DROP COLUMN delivery_evidence;
    DROP TABLE sourcing_rounds; DROP TABLE sourcing_commands; DROP TABLE sourcing_commitments; DROP TABLE sourcing_launch`);
  const snapshot = async () => (await db.execute(sql`SELECT
    (SELECT jsonb_agg(to_jsonb(q)) FROM quotes q) AS quotes,
    (SELECT jsonb_agg(to_jsonb(i)) FROM quote_invitations i) AS invitations,
    (SELECT jsonb_agg(to_jsonb(b)) FROM quote_bids b) AS bids`)).rows;
  const before = await snapshot();
  const list = await storage.getAdminQuotesList("submitted_new");
  assert.equal(list.length, 1);
  const detail = (await storage.getQuoteWithDetails("history-quote"))!;
  for (const q of [list[0], detail]) {
    assert.equal(q.invitations?.[0].message, "Original invitation");
    assert.equal(q.invitations?.[0].emailStatus, "sent");
    assert.equal(q.bids?.[0].amount, "1200.00");
    assert.equal(q.bids?.[0].clientPreferenceRank, 2);
    assert.equal(q.bids?.[0].moverProfile.companyName, "Historical Mover");
    assert.equal(q.biddingMetadataUnavailable, true);
    assert.deepEqual(q.bids?.[0].biddingMetadataAvailability, { roundId: false, bidTerms: false });
    assert.deepEqual(q.invitations?.[0].biddingMetadataAvailability, { roundId: false, deliveryEvidence: false });
  }
  assert.equal((await storage.getAdminQuotesList("confirmed")).length, 0);
  for (const rows of [
    await storage.getQuoteBids("history-quote"), await storage.getApprovedBidsForClient("history-quote"),
    await storage.getBidsByMover("history-mover"), await storage.getBidsByMoverProfileId("history-mover"),
    await storage.getBidsByMoverWithDetails("history-mover"),
  ]) assert.equal(rows[0].notes, "Original bid");
  for (const rows of [
    await storage.getQuoteInvitations("history-quote"), await storage.getMoverInvitations("history-mover"),
    await storage.getMoverInvitationsWithDetails("history-mover"),
  ]) assert.equal(rows[0].message, "Original invitation");
  assert.equal((await storage.getQuoteBid("history-bid"))?.amount, "1200.00");
  assert.equal((await storage.getQuoteInvitation("history-invite"))?.emailStatus, "sent");
  assert.equal(await biddingSchemaReady(), false);
  assert.equal(await biddingLaunchEnabled(), false);
  assert.equal(await selectedBidIssue(db, {}, { roundId: "unknown" }), "bidding_schema_unavailable");
  await assert.rejects(storage.acceptBid("history-bid", "history-quote"), /read-only/);
  await assert.rejects(storage.updateQuoteInvitation("history-invite", { status: "accepted" }), /read-only/);
  const command = { key: "synthetic-retry", expectedVersion: 0, expectedReviewVersion: 0, expectedCommercialVersion: 0, roundId: "unknown" };
  await assert.rejects(closeRound("history-quote", command, "history-owner"), /schema and database guards/);
  let sent = false;
  await assert.rejects(sendBidInvitation("history-quote", "history-invite", async () => {
    sent = true; throw new Error("Must not contact transport");
  }), /schema and database guards/);
  assert.equal(sent, false);
  assert.deepEqual(await snapshot(), before, "Reads and rejected commands must not rewrite historical evidence");

  // A partial installation must not erase the modern fields it can supply.
  await db.execute(sql`ALTER TABLE quote_bids ADD COLUMN bid_terms jsonb;
    ALTER TABLE quote_invitations ADD COLUMN round_id varchar;
    UPDATE quote_bids SET bid_terms='{"terms":"Exact synthetic terms","version":7}';
    UPDATE quote_invitations SET round_id='synthetic-round'`);
  const partial = (await storage.getQuoteWithDetails("history-quote"))!;
  assert.deepEqual(partial.bids?.[0].bidTerms, { terms: "Exact synthetic terms", version: 7 });
  assert.equal(partial.invitations?.[0].roundId, "synthetic-round");
  assert.deepEqual(partial.bids?.[0].biddingMetadataAvailability, { roundId: false, bidTerms: true });
  assert.deepEqual(partial.invitations?.[0].biddingMetadataAvailability, { roundId: true, deliveryEvidence: false });
  assert.equal(await biddingLaunchEnabled(), false);

  // Reviewed destination, no launch row or historical reconstruction.
  for (const file of ["0064_direct_sourcing.sql", "0065_sourcing_bidding.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  assert.equal(await biddingSchemaReady(), true);
  assert.equal(await biddingLaunchEnabled(), false);
  await assert.rejects(closeRound("history-quote", command, "history-owner"), /independently disabled/);
  const upgraded = (await storage.getQuoteWithDetails("history-quote"))!;
  assert.equal(upgraded.biddingMetadataUnavailable, false);
  assert.deepEqual(upgraded.bids?.[0].bidTerms, partial.bids?.[0].bidTerms);
  assert.equal(upgraded.invitations?.[0].roundId, "synthetic-round");
  assert.equal(upgraded.invitations?.[0].deliveryEvidence, null, "Installation never manufactures delivery evidence");
  const afterUpgrade = await snapshot();
  for (const file of ["0064_direct_sourcing.sql", "0065_sourcing_bidding.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  assert.deepEqual(await snapshot(), afterUpgrade);
  await db.execute(sql`UPDATE quote_invitations SET delivery_evidence='{"messageId":"synthetic-accepted","reason":"fixture"}'`);
  const modern = (await storage.getQuoteWithDetails("history-quote"))!;
  assert.deepEqual(modern.invitations?.[0].deliveryEvidence, { messageId: "synthetic-accepted", reason: "fixture" });
  await db.execute(sql`INSERT INTO sourcing_rounds(id,quote_id,review_version,job_hash,packet,deadline,timezone,opened_by)
    VALUES ('synthetic-round','history-quote',0,'synthetic-job','{"preliminaryRange":{"low":"1000","high":"1600"}}',
      now()+interval '1 day','America/Mexico_City','history-owner')`);
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT set_config('app.quote_reason','sourcing.bid_response',true)`);
    await tx.execute(sql`INSERT INTO quote_bids(id,quote_id,mover_profile_id,invitation_id,round_id,amount,bid_terms)
      VALUES ('modern-bid','history-quote','history-mover','history-invite','synthetic-round',1300,
        '{"terms":"Current exact terms","version":1,"jobHash":"synthetic-job","nested":{"accepted":true}}')`);
  });
  const currentBid = (await storage.getQuoteBids("history-quote")).find(b => b.id === "modern-bid")!;
  assert.equal(currentBid.roundId, "synthetic-round");
  assert.deepEqual(currentBid.bidTerms, { terms: "Current exact terms", version: 1,
    jobHash: "synthetic-job", nested: { accepted: true } });
  assert.deepEqual((await storage.getQuoteWithDetails("history-quote"))?.bids?.find(b => b.id === "modern-bid"), currentBid);
  await db.execute(sql`INSERT INTO sourcing_launch(id,bidding_enabled,reviewed_by,evidence_reference)
    VALUES ('bidding',true,'history-owner','synthetic-approval')`);
  assert.equal(await biddingLaunchEnabled(), true);
  await db.execute(sql`ALTER TABLE quote_bids DISABLE TRIGGER sourcing_bid_guard`);
  assert.equal(await biddingLaunchEnabled(), false);
  await assert.rejects(closeRound("history-quote", command, "history-owner"), /schema and database guards/);
  await db.execute(sql`ALTER TABLE quote_bids ENABLE TRIGGER sourcing_bid_guard`);
  await db.execute(sql`CREATE OR REPLACE FUNCTION guard_round_bid() RETURNS trigger LANGUAGE plpgsql AS
    'BEGIN RETURN NEW; END'`);
  assert.equal(await biddingLaunchEnabled(), false, "A same-named no-op is not a reviewed guard");
  await pool.query(await readFile("migrations/0065_sourcing_bidding.sql", "utf8"));
  assert.equal(await biddingLaunchEnabled(), true);
  await db.execute(sql`DROP INDEX sourcing_round_bid`);
  assert.equal(await biddingLaunchEnabled(), false);

  // A real required related-row failure remains an honest error with authored diagnostics.
  const logs: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  try {
    await db.execute(sql`ALTER TABLE quote_bids RENAME COLUMN notes TO fixture_notes`);
    await assert.rejects(storage.getAdminQuotesList());
    await assert.rejects(storage.getQuoteWithDetails("history-quote"));
    assert.ok(logs.map(l => JSON.parse(l)).some(e =>
      e.stage === "quote-bids" && e.missingIdentifiers?.includes("quote_bids.notes")));
    await db.execute(sql`ALTER TABLE quote_bids RENAME COLUMN fixture_notes TO notes`);
    assert.equal((await storage.getAdminQuotesList()).length, 1, "Retry succeeds without restarting or caching the old schema");
  } finally { restore(); }
});
