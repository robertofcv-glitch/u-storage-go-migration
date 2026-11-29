import { and, eq, sql } from "drizzle-orm";
import { operationalServices, quoteActivityLog, quoteOfferRevisions, quotes, quoteStatusHistory, serviceCollections, serviceTimelineEvents } from "@shared/schema";
import { administrativelyAdvanced, administrativeWorkStage } from "@shared/quoteAdministrativeProgression";
import { COLLECTION_STATUS } from "@shared/schema";

/** Owner-requested temporary work-queue progression. It deliberately does not
 * write commercial/payment/acceptance/send evidence or release any resources. */
export async function recordAdvisoryOutcome(tx: any, quote: any, actorId: string,
  target: "confirmed" | "lost", reason: string, warning: string, reasonCode?: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + quote.id}, 0))`);
  const current = await tx.query.quotes.findFirst({ where: eq(quotes.id, quote.id) });
  if (!current || current.commercialVersion !== quote.commercialVersion)
    throw new Error("La cotización cambió; vuelve a abrirla.");
  quote = current;
  await tx.execute(sql`select set_config('app.scheduled_rebooking',${quote.id + ":" + quote.commercialVersion},true)`);
  const from = administrativeWorkStage(quote.commercialStage || "submitted_new", quote);
  if (quote.isPartial || (target === "lost" ? from !== "sent" : !["sent", "confirmed"].includes(from)))
    throw Object.assign(new Error("El avance con advertencias está disponible desde Enviada al cliente."), { status: 409 });
  const warnings = [warning];
  const evidence: any = { kind: "advanced_with_warnings", target, actorId, recordedAt: new Date().toISOString(),
    reason, warnings, financialConfirmation: false, ...(reasonCode ? { reasonCode } : {}) };
  let service: any = null;
  if (target === "confirmed") {
    // A savepoint keeps a missing optional service prerequisite advisory. No
    // fake service number, accepted contract, payment or outbound is generated.
    try {
      service = await tx.transaction(async (optional: any) => {
        const existing = await optional.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quote.id) });
        if (existing) return existing;
        const offer = await optional.query.quoteOfferRevisions.findFirst({ where: and(
          eq(quoteOfferRevisions.quoteId, quote.id), eq(quoteOfferRevisions.version, quote.priceProposalVersion)) });
        const installed = await optional.execute(sql`select 1 from pg_trigger where tgrelid=to_regclass('public.operational_services')
          and tgname='operational_service_number_guard' and tgenabled='O' and not tgisinternal`);
        if (!installed.rows?.length) throw new Error("service_numbering_unavailable");
        const frozen = offer?.snapshot as any;
        const [created] = await optional.insert(operationalServices).values({
          quoteId: quote.id, customerId: quote.userId, companyId: quote.companyId,
          stage: "confirmed", snapshot: {
            source: { version: 1, scope: "administrative_booking", acceptanceVerified: false, paymentVerified: false },
            administrativeOutcome: evidence,
            quoteId: quote.id, quoteNumber: quote.quoteNumber, fromAddress: quote.fromAddress, toAddress: quote.toAddress,
            contact: { name: quote.contactName, email: quote.contactEmail, phone: quote.contactPhone },
            inventory: frozen?.inventory || [], serviceStart: frozen?.agreedServiceStart || null,
            serviceTimezone: frozen?.agreedServiceTimezone || null,
            commercialTerms: offer ? { offerRevisionId: offer.id, offerVersion: offer.version,
              amount: offer.amount, currency: offer.currency, snapshot: frozen, administrativelyRecorded: true } : null,
          },
        }).onConflictDoNothing({ target: operationalServices.quoteId }).returning();
        const saved = created || await optional.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quote.id) });
        if (!saved?.serviceNumber) throw new Error("service_numbering_unavailable");
        if (created) {
          if (offer) await optional.insert(serviceCollections).values({
            serviceId: saved.id, offerRevisionId: offer.id, method: "manual", status: COLLECTION_STATUS.PENDING,
            amount: offer.amount, currency: offer.currency, notes: "Avance administrativo; pago no verificado.",
          }).onConflictDoNothing({ target: serviceCollections.serviceId });
          await optional.insert(serviceTimelineEvents).values({
            serviceId: saved.id, actorId, type: "service.administratively_scheduled",
            note: reason, metadata: { warnings, paymentVerified: false, acceptanceVerified: false },
          });
        }
        return saved;
      });
    } catch {
      warnings.push("Servicio pendiente de preparación; la cotización sí avanzó.");
    }
  }
  const [updated] = await tx.update(quotes).set({
    finalReview: { ...(quote.finalReview || {}), administrativeOutcome: evidence },
    commercialVersion: sql`${quotes.commercialVersion} + 1`, updatedAt: new Date(),
  }).where(and(eq(quotes.id, quote.id), eq(quotes.commercialVersion, quote.commercialVersion))).returning();
  if (!updated) throw new Error("La cotización cambió; actualiza antes de continuar.");
  await tx.insert(quoteStatusHistory).values({ quoteId: quote.id, fromStatus: from, toStatus: target,
    actorType: "admin", actorId, note: "Avance administrativo con advertencias: " + reason });
  await tx.insert(quoteActivityLog).values({ quoteId: quote.id, actorId, actorType: "admin",
    actionType: "commercial.administrative_outcome", description: "Administrator advanced the work queue with warnings; financial and delivery evidence unchanged",
    descriptionEs: "Avance administrativo con advertencias; no acredita pago, aceptación ni envío.",
    metadata: { ...evidence, serviceId: service?.id || null, previouslyAdvancedWithoutSending: administrativelyAdvanced(quote) } });
  return { quote: updated, service, warnings };
}
