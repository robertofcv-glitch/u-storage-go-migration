import { formatAppointment } from "@shared/cityTime";
import { requireSpanish, SpanishContentError } from "./communicationLanguage";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { operationalServices, quotes, quotePaymentReceipts, serviceConfirmations, quoteCancellations } from "@shared/schema";
import { migrationModeEnabled } from "../migrationSafety";
import { mailboxStatus } from "./supportMailboxControl";
import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { DefinitiveRejection } from "./durableDelivery";
import { commercialEvidence, QuoteLifecycleError } from "./quoteLifecycle";
import { InboxError } from "./supportGmailProvider";
import type { ReservationOutcome } from "./paidServiceReservations";
import { currentPaidReservation } from "./paidServiceReservations";
import { emailTextFrame } from "./emailPresentation";
import { loadEditorial, editorialText } from "./communicationEditorial";

type Release = { ready: boolean; generation?: number | null; cutoff?: string | null; environment?: string };
export async function confirmationRelease(): Promise<Release> {
  if (migrationModeEnabled()) return { ready: false };
  try {
    const m = await mailboxStatus();
    return { ready: m.sendReady && m.generalReleaseApproved && !m.controlledRecipient && m.transactionalPolicy === "allow",
      generation: m.generation, cutoff: m.cutoff, environment: m.environment };
  } catch { return { ready: false }; }
}
const escape = (value: unknown) => String(value ?? "—").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Frozen payload and release scope are committed in the handoff transaction.
 * Suppressed rows can never be released by a later credential/config change. */
export async function queueServiceConfirmation(tx: any, q: any, service: any, offer: any, reservation: ReservationOutcome,
  approvedRelease?: Release) {
  const release = approvedRelease || await confirmationRelease();
  const terms = service.snapshot?.commercialTerms;
  const snapshot = terms?.snapshot || offer.snapshot;
  const contact = service.snapshot?.contact || snapshot?.quote || {};
  const to = contact.email || snapshot?.quote?.contactEmail;
  const payload = {
    language: "es", renderingVersion: 2,
    editorial: await loadEditorial("paid_service_confirmation", tx),
    to: typeof to === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) ? to : null,
    quoteNumber: q.quoteNumber || q.id, serviceId: service.id,
    offerRevisionId: offer.id, offerVersion: offer.version, amount: offer.amount, currency: offer.currency,
    origin: service.snapshot?.addresses?.from || snapshot?.quote?.fromAddress,
    destination: service.snapshot?.addresses?.to || snapshot?.quote?.toAddress,
    serviceStart: snapshot?.agreedServiceStart, timezone: snapshot?.serviceTimezone,
    appointmentContext: snapshot?.appointmentContext || null,
    details: snapshot?.details, services: snapshot?.services, addOns: snapshot?.addOns,
    ancillaryBreakdown: snapshot?.ancillaryBreakdown, inventory: snapshot?.inventory,
    storage: service.snapshot?.storage, contact, clientNotes: snapshot?.quote?.clientNotes, release,
  };
  const eligible = release.ready && payload.to && payload.serviceStart && payload.timezone &&
    release.cutoff && new Date(q.createdAt) >= new Date(release.cutoff) &&
    (!terms?.offerRevisionId || terms.offerRevisionId === offer.id);
  const [row] = await tx.insert(serviceConfirmations).values({ serviceId: service.id, quoteId: q.id,
    payload, reservation, status: eligible ? "pending" : "suppressed",
    safeError: eligible ? null : "Customer communication withheld: outbound release, current source or contact details not eligible" })
    .onConflictDoNothing({ target: serviceConfirmations.serviceId }).returning();
  return row;
}

export function confirmationMessage(payload: any, reservation: ReservationOutcome) {
  return renderConfirmationPreview(payload, reservation, "es");
}
export function renderConfirmationPreview(payload: any, reservation: ReservationOutcome, language: "es" | "en") {
  const es = language === "es";
  const label = (spanish: string, english: string) => es ? spanish : english;
  const localTime = formatAppointment(payload.serviceStart, payload.appointmentContext?.pickup || { timezone: payload.timezone }, language);
  const text = [
    editorialText(payload.editorial, language, "intro"),
    `${label("Confirmación de servicio", "Service confirmation")} — ${payload.quoteNumber}`,
    `${label("Servicio", "Service")}: ${payload.serviceId}`,
    `${label("Oferta", "Offer")}: ${payload.offerRevisionId} · v${payload.offerVersion}`,
    `${label("Pago verificado", "Verified payment")}: ${payload.amount} ${payload.currency}`,
    `${label("Origen", "Origin")}: ${payload.origin || "—"}`,
    `${label("Destino", "Destination")}: ${payload.destination || "—"}`,
    `${label("Recolección (hora local del origen)", "Pickup (origin-local time)")}: ${localTime}`,
    payload.appointmentContext?.destination && `${label("Entrega", "Delivery")}: ${payload.appointmentContext.destination.city} · ${payload.appointmentContext.destination.timezone}. ${label("Sin cita acordada", "No agreed appointment")}.`,
    // Never promise a mover based on old enqueue-time evidence. Assignment can
    // change between the claim commit and provider acceptance.
    label("La venta y el pago están confirmados; esto no garantiza vehículo o cuadrilla asignados. Operaciones confirmará la coordinación vigente.", "Sale and payment are confirmed; this does not guarantee an assigned vehicle or crew. Operations will confirm current coordination."),
    reservation.status === "confirmed" && label("Se validó una reserva de recursos al confirmar la venta; su estado actual puede cambiar.", "A resource reservation was validated when the sale was confirmed; current status may change."),
    payload.details?.originAccess && `${label("Acceso origen", "Origin access")}: ${payload.details.originAccess}`,
    payload.details?.destinationAccess && `${label("Acceso destino", "Destination access")}: ${payload.details.destinationAccess}`,
    payload.details?.agreedHours && `${label("Horario", "Hours")}: ${payload.details.agreedHours}`,
    payload.details?.specialRequirements && `${label("Maniobras", "Requirements")}: ${payload.details.specialRequirements}`,
    payload.storage?.storageBranchName && `${label("Bodega", "Storage")}: ${payload.storage.storageBranchName}`,
    payload.storage?.storageSizeLabel && `${label("Tamaño", "Size")}: ${payload.storage.storageSizeLabel}`,
    payload.storage?.storageExistingAreaM2 && `${label("Área", "Area")}: ${payload.storage.storageExistingAreaM2} m²`,
    ...(payload.inventory || []).map((item: any) => `${label("Inventario", "Inventory")}: ${item.itemName} × ${item.quantity}`),
    ...(payload.services || []).map((service: any) => `${label("Servicio", "Service")}: ${es ? requireSpanish(service.nameEs, "nombre del servicio") : service.name || service.nameEs || service.id}`),
    ...(payload.ancillaryBreakdown?.lines || []).map((line: any) =>
      `${label("Adicional", "Add-on")}: ${es ? requireSpanish(line.nameEs, "nombre del adicional") : line.name || line.nameEs || line.id} ${line.quantity ?? ""} ${(line.itemLines || []).map((item: any) => `${es ? requireSpanish(item.nameEs, "nombre del artículo") : item.name || item.nameEs || item.itemId}: ${item.quantity}`).join(", ")}`),
    ...(!payload.ancillaryBreakdown?.lines?.length ? payload.addOns || [] : []).map((item: any) => `${label("Adicional", "Add-on")}: ${es ? requireSpanish(item.nameEs, "nombre del adicional") : item.name || item.nameEs || item.id}`),
    payload.clientNotes && `${label("Notas", "Notes")}: ${payload.clientNotes}`,
    `${label("Atención", "Support")}: 800 966 0000`,
    editorialText(payload.editorial, language, "closing"),
  ].filter(Boolean).join("\n");
  return { subject: `U-Storage Go — ${label("Servicio confirmado", "Service confirmed")} ${String(payload.quoteNumber).replace(/[\r\n]/g, " ")}`,
    text, html: emailTextFrame(text, language) };
}
type Sender = (to: string, subject: string, html: string, intent: string, quoteId: string, text?: string) => Promise<{ id: string; state: string }>;
const sender: Sender = (to, subject, html, intent, quoteId, text) =>
  sendAutomatedSupportEmail(to, subject, html, undefined, intent, { policy: "transactional", quoteId, templateKey: "paid_service_confirmation", plainText: text });

/** Only committed rows are visible here. Commit the claim before any provider
 * call; a crash or unknown result is review, never an automatic retry. */
export async function dispatchServiceConfirmation(quoteId: string, send: Sender = sender,
  availability: () => Promise<Release> = confirmationRelease) {
  const release = await availability();
  const row = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + quoteId}, 0))`);
    const item = await tx.query.serviceConfirmations.findFirst({ where: eq(serviceConfirmations.quoteId, quoteId) });
    if (!item || item.status !== "pending") return null;
    const q = await tx.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
    const s = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.id, item.serviceId) });
    const p = item.payload as any;
    // Legacy queued confirmations would otherwise be re-rendered under new copy.
    // Retain their payload; require an authorized replacement instead.
    if (p.language !== "es" || p.renderingVersion !== 2) {
      await tx.update(serviceConfirmations).set({ status: "review",
        safeError: "Contenido histórico inmutable: requiere una nueva revisión autorizada en español.", updatedAt: new Date() })
        .where(eq(serviceConfirmations.id, item.id));
      return null;
    }
    const validRelease = release.ready && p.release?.ready && release.generation === p.release.generation &&
      release.cutoff === p.release.cutoff && release.environment === p.release.environment;
    const e = q ? await commercialEvidence(tx, q) : null;
    const cancellation = await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, quoteId) });
    if (!validRelease || !q || q.commercialStage !== "confirmed" || !s || s.quoteId !== quoteId ||
        s.stage === "cancelled" || cancellation || !e?.fullyPaid || e.offer?.id !== p.offerRevisionId ||
        !p.to || !p.serviceStart || new Date(p.serviceStart) <= new Date()) {
      await tx.update(serviceConfirmations).set({ status: "suppressed", safeError: "Release scope or committed confirmation no longer eligible", updatedAt: new Date() })
        .where(eq(serviceConfirmations.id, item.id));
      return null;
    }
    const [claimed] = await tx.update(serviceConfirmations).set({ status: "sending", attempts: item.attempts + 1, updatedAt: new Date() })
      .where(eq(serviceConfirmations.id, item.id)).returning();
    return claimed;
  });
  if (row) {
    try {
      const p = row.payload as any;
      const message = confirmationMessage(p, row.reservation as ReservationOutcome);
      const result = await send(p.to, message.subject, message.html, `service-confirmation:${row.id}`, quoteId, message.text);
      if (result.state !== "accepted" || !result.id) throw new Error("Acceptance unconfirmed");
      await db.update(serviceConfirmations).set({ status: "provider_accepted", providerId: result.id, safeError: null, updatedAt: new Date() })
        .where(and(eq(serviceConfirmations.id, row.id), eq(serviceConfirmations.status, "sending")));
    } catch (error) {
      const paused = error instanceof InboxError && ["OUTBOUND_PAUSED", "PRELAUNCH_PAUSED", "TRANSACTIONAL_POLICY_PAUSED", "CONTROLLED_TEST_ONLY", "OLD_INTENT_DENIED", "HISTORICAL_SOURCE_DENIED"].includes(error.code);
      await db.update(serviceConfirmations).set({ status: paused ? "suppressed" : error instanceof DefinitiveRejection ? "failed" : "review",
        safeError: error instanceof SpanishContentError ? error.message + " Requiere una nueva revisión autorizada; el contenido congelado no se modifica." :
          paused ? "Customer send suppressed by outbound safeguards; no automatic replay" :
          error instanceof DefinitiveRejection ? "Provider explicitly rejected the send; safe retry available" : "Provider acceptance uncertain; review required, do not resend",
        updatedAt: new Date() }).where(and(eq(serviceConfirmations.id, row.id), eq(serviceConfirmations.status, "sending")));
    }
  }
  return db.query.serviceConfirmations.findFirst({ where: eq(serviceConfirmations.quoteId, quoteId) });
}

export async function retryServiceConfirmation(quoteId: string, send: Sender = sender,
  availability: () => Promise<Release> = confirmationRelease) {
  const [row] = await db.update(serviceConfirmations).set({ status: "pending", safeError: null, updatedAt: new Date() })
    .where(and(eq(serviceConfirmations.quoteId, quoteId), eq(serviceConfirmations.status, "failed"),
      sql`${serviceConfirmations.attempts} < 8`)).returning();
  if (!row) throw new QuoteLifecycleError("Only an explicitly failed confirmation can be retried; suppressed or uncertain intents require review", 409);
  return dispatchServiceConfirmation(quoteId, send, availability);
}
export async function getPaidHandoff(quoteId: string) {
  const [service, confirmation, receipts] = await Promise.all([
    db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quoteId) }),
    db.query.serviceConfirmations.findFirst({ where: eq(serviceConfirmations.quoteId, quoteId) }),
    db.select({ id: quotePaymentReceipts.id, amount: quotePaymentReceipts.amount, currency: quotePaymentReceipts.currency,
      status: quotePaymentReceipts.status, reference: quotePaymentReceipts.reference }).from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, quoteId)),
  ]);
  // Payload contains only operational confirmation details; never payment instructions.
  return { service: service ? { id: service.id, serviceNumber: service.serviceNumber, stage: service.stage, assignmentId: service.assignmentId } : null,
    confirmation: confirmation ? { ...confirmation, currentReservation: await currentPaidReservation(db, service) } : null, receipts };
}
export async function recoverInterruptedServiceConfirmationClaims() {
  await db.update(serviceConfirmations).set({ status: "review", safeError: "Interrupted send requires provider review", updatedAt: new Date() })
    .where(and(eq(serviceConfirmations.status, "sending"), sql`${serviceConfirmations.updatedAt} < now() - interval '10 minutes'`));
}
export async function processServiceConfirmations(send: Sender = sender,
  availability: () => Promise<Release> = confirmationRelease) {
  // Existing-platform deployments can send newly approved intents too. Migration
  // stays inert; release/pause checks precede even recovery writes. Each dispatch
  // still verifies the intent's frozen release scope and current paid service.
  if (migrationModeEnabled() || !(await availability()).ready) return;
  await recoverInterruptedServiceConfirmationClaims();
  const rows = await db.select().from(serviceConfirmations).where(inArray(serviceConfirmations.status, ["pending"])).limit(10);
  for (const row of rows) await dispatchServiceConfirmation(row.quoteId, send, availability);
}
