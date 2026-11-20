import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool } from "../db";
import { assertIsolatedTestTarget } from "./databaseTarget";
import { ensureQuoteHistoryRetention } from "../adminDeletion/historyRetentionInstall";
import { installProductionTestCleanup } from "../adminDeletion/testCleanupInstall";
import { financeCommand } from "../services/quoteFinance";
import { finalReviewContext } from "../services/finalOffers";
import { COMMERCIAL_POLICY } from "@shared/quoteFinance";
import { quotes, quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions, quoteOfferPaymentWindows } from "@shared/schema";

export const cleanupGuardMigrations = [
  "0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
  "0021_toku_payments.sql", "0022_assisted_draft_closure.sql", "0023_quote_additional_charges.sql",
  "0028_final_offer_payment_binding.sql", "0029_sent_quote_followup.sql", "0059_paid_service_handoff.sql",
  "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0064_direct_sourcing.sql",
  "0064_unresolved_quote_intake.sql", "0065_sourcing_bidding.sql", "0072_review_entry_ownership.sql",
  "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql", "0080_quote_price_adjustments.sql",
  "0084_service_first_allocation.sql", "0086_sent_quote_settlement.sql", "0089_toku_api_recovery_guard.sql",
];

/** Synthetic routes use the production finance commands and real SQL guards. */
export async function prepareCleanupBrowserFixture({ legacyHistory = false } = {}) {
  assertIsolatedTestTarget(process.env);
  await pool.query(`INSERT INTO users(id,email) VALUES('sa','cleanup@example.test');
    INSERT INTO user_roles(user_id,role) VALUES('sa','admin'),('sa','super_admin');
    INSERT INTO admin_permissions(user_id,is_super_admin) VALUES('sa',true)`);
  for (const file of cleanupGuardMigrations) await pool.query(await readFile(`migrations/${file}`, "utf8"));
  if (legacyHistory) {
    // Rehearse an older deployed layout, including its original cascade FKs,
    // rather than assuming the ORM's newer soft-reference layout.
    await pool.query(`INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode)
        VALUES('synthetic-legacy-history','LEGACY-SYNTHETIC','Origin','Destination','studio','general_point_to_point');
      DROP TRIGGER retained_quote_identity ON quotes;
      DROP TABLE quote_history_references;
      ALTER TABLE quote_activity_log ADD CONSTRAINT synthetic_old_activity_quote
        FOREIGN KEY(quote_id) REFERENCES quotes(id) ON DELETE CASCADE;
      ALTER TABLE quote_status_history ADD CONSTRAINT synthetic_old_status_quote
        FOREIGN KEY(quote_id) REFERENCES quotes(id) ON DELETE CASCADE;
      INSERT INTO quote_activity_log(id,quote_id,action_type,description,actor_id)
        VALUES('legacy-original-activity','synthetic-legacy-history','quote_created','Original synthetic history','sa');
      INSERT INTO quote_status_history(id,quote_id,to_status,actor_id)
        VALUES('legacy-original-status','synthetic-legacy-history','pending','sa')`);
  }
  await ensureQuoteHistoryRetention();
  const c = await pool.connect();
  try { await installProductionTestCleanup(c); } finally { c.release(); }
}

export async function createCleanupBrowserOpportunity(id: string, paid: boolean) {
  let [q] = await db.insert(quotes).values({ id, quoteNumber: `TEST-${id}`, fromAddress: "Synthetic origin",
    toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_point_to_point",
    contactName: "Synthetic client", contactEmail: "client@example.test", contactPhone: "+525555555555",
    moveDate: new Date(Date.now() + 10 * 86400_000), isPartial: false, workflowMode: "dispatch" }).returning();
  [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review",
    priceProposalVersion: 1, priceProposalAmount: "10000.00", priceProposalCurrency: "MXN" }).where(eq(quotes.id, id)).returning();
  const context = await finalReviewContext(db, q);
  const start = new Date(Date.now() + 240 * 3600_000), sent = new Date(Date.now() - 3600_000), expires = new Date(Date.now() + 36 * 3600_000);
  const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: id, version: 1, amount: "10000.00", currency: "MXN",
    sentBy: "sa", deadline: expires, snapshot: { fingerprints: context.fingerprints, paymentPolicy: COMMERCIAL_POLICY,
      agreedServiceStart: start.toISOString(), serviceTimezone: "America/Mexico_City", quote: q },
    paymentRequest: { amount: "10000.00", currency: "MXN", instructions: "Synthetic only" } }).returning();
  await db.insert(quoteFinalOfferStates).values({ quoteId: id, offerRevisionId: offer.id, deliveryState: "accepted",
    acceptedAt: sent, providerEvidence: { offerRevisionId: offer.id, recipient: q.contactEmail },
    sendKey: randomUUID(), pdfEs: "synthetic", pdfEn: "synthetic" });
  await db.insert(quoteCustomerDecisions).values({ quoteId: id, offerRevisionId: offer.id, decision: "offer_sent", actorId: "sa" });
  await db.insert(quoteOfferPaymentWindows).values({ quoteId: id, offerRevisionId: offer.id, sentAt: sent, expiresAt: expires,
    timezone: "America/Mexico_City", serviceStart: start, policy: COMMERCIAL_POLICY });
  await pool.query("UPDATE quotes SET commercial_stage='sent',workflow_status='sent' WHERE id=$1", [id]);
  if (paid) {
    await financeCommand(id, { action: "mark_paid", key: randomUUID(), offerRevisionId: offer.id }, "sa");
    await financeCommand(id, { action: "confirm_booking", offerRevisionId: offer.id, reason: "Synthetic explicit confirmation" }, "sa");
  }
  return offer;
}
