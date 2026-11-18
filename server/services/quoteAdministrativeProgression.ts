import { and, eq, sql } from "drizzle-orm";
import { db, inQuoteCommercialTransaction } from "../db";
import { quoteActivityLog, quoteBusinessActions, quotes, users } from "@shared/schema";
import { administrativeProgressionInput, administrativeProgressionAvailable, administrativelyAdvanced } from "@shared/quoteAdministrativeProgression";
import { assertDraftOpen } from "./assistedDraftClosure";
import { setAuditActor } from "./quoteLifecycle";
import { fingerprint } from "./durableDelivery";

function fail(message: string, status = 409): never { throw Object.assign(new Error(message), { status }); }
export async function administrativeProgression(quoteId: string) {
  await assertDraftOpen(quoteId);
  const quote = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!quote) fail("No se encontró la cotización.", 404);
  return { advanced: administrativelyAdvanced(quote),
    emailRecorded: quote.commercialStage === "sent",
    available: administrativeProgressionAvailable(quote),
    evidence: quote.finalReview?.administrativeProgression || null };
}
/** Only administrative queue placement; deliberately no payment or acceptance
 * reads, no provider calls and no mutation of protected commercial/send states. */
export async function advanceQuoteWithoutSending(quoteId: string, actorId: string, raw: unknown) {
  const input = administrativeProgressionInput.parse(raw);
  await assertDraftOpen(quoteId);
  return inQuoteCommercialTransaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + quoteId}, 0))`);
    const [quote] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for("update");
    if (!quote) fail("No se encontró la cotización.", 404);
    const hash = fingerprint(input);
    const prior = await tx.query.quoteBusinessActions.findFirst({ where: and(
      eq(quoteBusinessActions.quoteId, quoteId), eq(quoteBusinessActions.key, input.key)) });
    if (prior) {
      if (prior.fingerprint !== hash || (prior.result as any).actorId !== actorId)
        fail("El intento anterior corresponde a otra acción. Actualiza el estado antes de continuar.");
      return prior.result;
    }
    if (quote.isPartial) fail("Guarda la solicitud antes de avanzar. No necesitas enviarla al cliente.");
    if (!administrativeProgressionAvailable(quote))
      fail("La etapa comercial cambió. Este avance no reabre ni altera envíos o servicios existentes.");
    if (quote.finalReview?.administrativeProgression?.kind === "advanced_without_sending" &&
        (await (await import("./quoteLifecycle")).commercialEvidence(tx, quote)).hasFundsOrUncertainty)
      fail("Hay fondos registrados o sin conciliar. El avance histórico debe conservarse.");
    await setAuditActor(tx, actorId, "quote.administrative_progression");
    const now = new Date();
    const [actor] = await tx.select({ name: users.fullName, email: users.email }).from(users).where(eq(users.id, actorId));
    const evidence = input.action === "advance" ? {
      kind: quote.commercialStage === "sent" ? "delivery_confirmed" : "advanced_without_sending", actorId, actorName: actor?.name || actor?.email || null,
      recordedAt: now.toISOString(), notes: input.notes || null,
      emailSent: quote.commercialStage === "sent", paymentVerified: false, acceptanceVerified: false,
    } : null;
    await tx.update(quotes).set({ finalReview: { ...quote.finalReview, administrativeProgression: evidence }, updatedAt: now })
      .where(eq(quotes.id, quoteId));
    await tx.insert(quoteActivityLog).values({ quoteId, actorId, actorType: "admin",
      actorName: actor?.name || actor?.email || null, actionType: "quote.administrative_progression",
      description: input.action === "advance" ? quote.commercialStage === "sent"
        ? "Envío registrado revisado por el administrador; avance manual a Enviada, sin verificar pago ni aceptación"
        : "Cotización avanzada sin enviar; sin verificación de pago ni aceptación" :
        "Avance administrativo retirado; sin envío ni cambios financieros",
      metadata: { action: input.action, ...evidence, notes: input.notes || null,
        emailSent: quote.commercialStage === "sent", paymentVerified: false, acceptanceVerified: false } });
    const result = { advanced: input.action === "advance", actorId, evidence };
    await tx.insert(quoteBusinessActions).values({ quoteId, key: input.key, fingerprint: hash, result });
    return result;
  });
}
