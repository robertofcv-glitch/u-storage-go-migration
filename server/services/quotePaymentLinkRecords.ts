import { and, eq, sql, desc } from "drizzle-orm";
import { db, inQuoteCommercialTransaction } from "../db";
import { quoteActivityLog, quotes, users } from "@shared/schema";
import { paymentLinkRecordInput, type PaymentLinkRecord } from "@shared/quotePaymentLinkRecord";
import { assertDraftOpen } from "./assistedDraftClosure";
import { setAuditActor } from "./quoteLifecycle";
import { fingerprint } from "./durableDelivery";

const actionType = "quote.payment_link_recorded";
function fail(message: string, status = 409): never { throw Object.assign(new Error(message), { status }); }
function present(row: typeof quoteActivityLog.$inferSelect): PaymentLinkRecord {
  const m = row.metadata as any;
  return { id: row.id, recordedAt: row.createdAt!.toISOString(), actorName: row.actorName,
    provider: m.provider, url: m.url, reference: m.reference, linkCreatedOn: m.linkCreatedOn,
    linkExpiresOn: m.linkExpiresOn, state: m.state, notes: m.notes, recordOnly: true };
}
export async function paymentLinkRecords(quoteId: string) {
  await assertDraftOpen(quoteId);
  const rows = await db.select().from(quoteActivityLog).where(and(
    eq(quoteActivityLog.quoteId, quoteId), eq(quoteActivityLog.actionType, actionType)))
    .orderBy(desc(quoteActivityLog.createdAt), desc(quoteActivityLog.id)).limit(100);
  return rows.map(present);
}
/** An archival reference, not a provider import, settlement or customer send. */
export async function recordPaymentLink(quoteId: string, actorId: string, raw: unknown) {
  const input = paymentLinkRecordInput.parse(raw);
  await assertDraftOpen(quoteId);
  return inQuoteCommercialTransaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + quoteId}, 0))`);
    const [quote] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for("update");
    if (!quote) fail("No se encontró la cotización.", 404);
    const { key, ...reference } = input;
    reference.url = new URL(reference.url).toString();
    const hash = fingerprint(reference);
    const rows = await tx.select().from(quoteActivityLog).where(and(
      eq(quoteActivityLog.quoteId, quoteId), eq(quoteActivityLog.actionType, actionType)));
    const prior = rows.find(row => (row.metadata as any)?.key === key);
    if (prior) {
      if ((prior.metadata as any)?.hash !== hash || prior.actorId !== actorId)
        fail("El intento anterior corresponde a otro contenido. Revisa la referencia antes de guardar.");
      return present(prior);
    }
    const duplicate = rows.find(row => (row.metadata as any)?.hash === hash);
    if (duplicate) return present(duplicate);
    await setAuditActor(tx, actorId, "quote.payment_link_recorded");
    const [actor] = await tx.select({ name: users.fullName, email: users.email }).from(users).where(eq(users.id, actorId));
    const [saved] = await tx.insert(quoteActivityLog).values({
      quoteId, actorId, actorType: "admin", actorName: actor?.name || actor?.email || null,
      actionType, description: "Referencia de enlace de pago archivada; sin envío, cobro ni verificación de pago",
      metadata: { ...reference, key, hash, customerId: quote.userId || quote.leadCustomerId || null,
        recordOnly: true, providerVerified: false, paymentVerified: false },
    }).returning();
    return present(saved);
  });
}
