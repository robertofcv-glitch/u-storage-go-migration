import { eq, asc, desc, and, sql } from "drizzle-orm";
import { db } from "./db";
import { quotes, inventoryItems, services, quoteServices, addOns, quoteAddOns, users,
  quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions, quoteOfferPaymentWindows,
  quoteAdditionalCharges, quotePaymentReceipts, quoteAdditionalChargeReceipts, activityLogs } from "@shared/schema";
import { reservationSummaryEstimates } from "./reservationSummaryEstimates";
import { readExistingStorageMetadata } from "./services/existingStorageMetadata";
import { commercialEvidence } from "./services/quoteLifecycle";
import { classifyHistoricalQuote } from "@shared/quoteLifecycle";

/** One consistent, read-only view. Failed evidence reads fail the download, never become empty data.
 * Raw rows stay server-side; reservationSummarySections is the output allowlist.
 */
export async function loadReservationSummary(quoteId: string) {
  return db.transaction(async tx => {
    const raw = await tx.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
    if (!raw) throw Object.assign(new Error("Quote not found"), { status: 404 });
    const quote = await readExistingStorageMetadata(raw, tx);
    const [calculation] = await tx.select({ details: activityLogs.details }).from(activityLogs).where(and(
      eq(activityLogs.action, "estimate.calculated"),
      sql`${activityLogs.details}->>'linkedQuoteId' = ${quoteId}`,
    )).orderBy(desc(activityLogs.createdAt), desc(activityLogs.id)).limit(1);
    const savedEstimates = reservationSummaryEstimates(calculation?.details);
    const inventory = await tx.select().from(inventoryItems).where(eq(inventoryItems.quoteId, quoteId)).orderBy(asc(inventoryItems.id));
    const selectedServices = await tx.select({ name: services.name, nameEs: services.nameEs }).from(quoteServices)
      .innerJoin(services, eq(services.id, quoteServices.serviceId)).where(eq(quoteServices.quoteId, quoteId));
    const selectedAddOns = await tx.select({ addOn: addOns }).from(quoteAddOns)
      .innerJoin(addOns, eq(addOns.id, quoteAddOns.addOnId)).where(eq(quoteAddOns.quoteId, quoteId));
    const person = async (id: string | null) => id ? (await tx.select({
      fullName: users.fullName, email: users.email, phone: users.phone,
    }).from(users).where(eq(users.id, id)))[0] : null;
    const offers = await tx.select({ id: quoteOfferRevisions.id, version: quoteOfferRevisions.version,
      amount: quoteOfferRevisions.amount, currency: quoteOfferRevisions.currency, snapshot: quoteOfferRevisions.snapshot,
      terms: quoteOfferRevisions.terms, preparedAt: quoteOfferRevisions.preparedAt, deadline: quoteOfferRevisions.deadline,
    }).from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, quoteId)).orderBy(asc(quoteOfferRevisions.version));
    // Never load contractual PDF blobs, payment bindings, tokens or private evidence into summary data.
    const states = await tx.select({ offerRevisionId: quoteFinalOfferStates.offerRevisionId,
      acceptedAt: quoteFinalOfferStates.acceptedAt, supersededAt: quoteFinalOfferStates.supersededAt,
      deactivated: sql<boolean>`${quoteFinalOfferStates.deactivationEvidence} is not null`,
      deliveryState: quoteFinalOfferStates.deliveryState,
    }).from(quoteFinalOfferStates).where(eq(quoteFinalOfferStates.quoteId, quoteId));
    const decisions = await tx.select({ offerRevisionId: quoteCustomerDecisions.offerRevisionId,
      decision: quoteCustomerDecisions.decision,
    }).from(quoteCustomerDecisions).where(eq(quoteCustomerDecisions.quoteId, quoteId));
    const windows = await tx.select({ offerRevisionId: quoteOfferPaymentWindows.offerRevisionId,
      expiresAt: quoteOfferPaymentWindows.expiresAt,
    }).from(quoteOfferPaymentWindows).where(eq(quoteOfferPaymentWindows.quoteId, quoteId));
    const charges = await tx.select({ id: quoteAdditionalCharges.id, offerRevisionId: quoteAdditionalCharges.offerRevisionId,
      amount: quoteAdditionalCharges.amount, currency: quoteAdditionalCharges.currency, concept: quoteAdditionalCharges.concept,
      sentAt: quoteAdditionalCharges.sentAt,
    }).from(quoteAdditionalCharges).where(eq(quoteAdditionalCharges.quoteId, quoteId));
    const receipts = await tx.select({ offerRevisionId: quotePaymentReceipts.offerRevisionId, amount: quotePaymentReceipts.amount,
      currency: quotePaymentReceipts.currency, status: quotePaymentReceipts.status }).from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, quoteId));
    const chargeReceipts = await tx.select({ chargeId: quoteAdditionalChargeReceipts.chargeId, amount: quoteAdditionalChargeReceipts.amount,
      currency: quoteAdditionalChargeReceipts.currency, status: quoteAdditionalChargeReceipts.status }).from(quoteAdditionalChargeReceipts)
      .where(eq(quoteAdditionalChargeReceipts.quoteId, quoteId));
    return { quote, savedEstimates, inventory, services: selectedServices, addOns: selectedAddOns,
      customer: await person(quote.userId), creator: await person(quote.createdByAdminId || quote.actingEmployeeId),
      owner: await person(quote.followUpOwnerId), offers, states, decisions, windows, charges, receipts, chargeReceipts,
      stage: classifyHistoricalQuote(quote, await commercialEvidence(tx, quote)).stage, generatedAt: new Date() };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export type ReservationSummaryData = Awaited<ReturnType<typeof loadReservationSummary>>;
