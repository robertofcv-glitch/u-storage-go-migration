import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { serviceSurveyDeliveries as deliveries, serviceSurveyInvitations as invitations,
  serviceSurveyResponses as responses, operationalServices } from "@shared/schema";
import { SurveyError, ensureSurveyInvitationTx, lockSurveyService, surveyContact, surveyEvent, surveySchemaReady, surveyUrl } from "./serviceSurveys";
import { migrationModeEnabled } from "../migrationSafety";
import { confirmationRelease } from "./paidServiceConfirmation";
import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { DefinitiveRejection, isBeforeProviderDispatch } from "./durableDelivery";
import { emailTextFrame } from "./emailPresentation";
import { trackWorker } from "./workerExecution";

export type SurveyRelease = Awaited<ReturnType<typeof confirmationRelease>>;
export type SurveySender = (to: string, subject: string, html: string, intent: string, text: string) => Promise<{ id: string; state: string }>;
const sender: SurveySender = (to, subject, html, intent, text) => sendAutomatedSupportEmail(
  to, subject, html, undefined, intent, { policy: "transactional", templateKey: "service_survey_v1", plainText: text });
export function surveyEmailMessage(url: string) {
  // Fixed Spanish message revision 1. Questionnaire copy is independently frozen at issuance.
  const text = `Encuesta de servicio\n\nGracias por confiar en U-Storage Go. Nos encantaría conocer su experiencia con la mudanza.\n\nResponda su encuesta aquí:\n${url}\n\nEste enlace es personal. No necesita crear una cuenta.\n\n¡Gracias por su tiempo!\n800 966 0000`;
  return { subject: "U-Storage Go — Encuesta de servicio", text, html: emailTextFrame(text, "es") };
}
export async function requestSurveyEmail(serviceId: string, raw: unknown, actorId: string,
  availability: () => Promise<SurveyRelease> = confirmationRelease) {
  const input = z.object({ resend: z.boolean().default(false) }).strict().parse(raw);
  if (!await surveySchemaReady()) throw new SurveyError("Encuestas no disponibles.", 503);
  // Validate the approved origin before committing a new intent.
  const release = await availability();
  const result = await db.transaction(async tx => {
    const service = await lockSurveyService(tx, serviceId);
    if ((await tx.select().from(responses).where(eq(responses.serviceId, serviceId))).length) throw new SurveyError("Encuesta terminada");
    const [previous] = await tx.select().from(deliveries).where(eq(deliveries.serviceId, serviceId)).orderBy(desc(deliveries.createdAt)).limit(1);
    if (previous && ["sending", "review"].includes(previous.state))
      throw new SurveyError("El resultado anterior requiere revisión del proveedor. No se reenviará.");
    if (previous?.state === "pending") return { state: "pending", deliveryId: previous.id };
    if (previous?.state === "accepted" && !input.resend) throw new SurveyError("El correo fue aceptado. Confirma Reenviar correo para otro envío.");
    const invitation = await ensureSurveyInvitationTx(tx, service, actorId);
    if (invitation.revokedAt || invitation.expiresAt <= new Date()) throw new SurveyError("Enlace revocado o vencido; no se enviará.");
    surveyUrl(invitation);
    const contact = await surveyContact(tx, service);
    const email = z.string().email().max(320).safeParse(contact.email);
    const state = migrationModeEnabled() ? "suppressed" : !email.success ? "missing_contact" : !release.ready ? "provider_unavailable" : "pending";
    const id = randomUUID();
    await tx.insert(deliveries).values({ id, serviceId, invitationId: invitation.id, automatic: false, release,
      recipient: email.success ? email.data : null, requestedBy: actorId, state,
      safeError: state === "suppressed" ? "Envíos pausados en este entorno; este intento nunca se reproducirá." :
        state === "missing_contact" ? "Falta un correo válido del cliente." : state === "provider_unavailable" ? "El proveedor de correo no está listo." : null });
    await surveyEvent(tx, actorId, input.resend ? "survey.email_resend_requested" : "survey.email_requested", serviceId, { deliveryId: id, state });
    return { state, deliveryId: id };
  });
  return result;
}
/** Persist sending before crossing the provider boundary. No network/5xx retry. */
export async function dispatchSurveyEmail(id: string, send: SurveySender = sender,
  availability: () => Promise<SurveyRelease> = confirmationRelease, allowIsolatedTest = false) {
  if (migrationModeEnabled() && !allowIsolatedTest) return;
  const release = await availability();
  const claimed = await db.transaction(async tx => {
    // Same service-first lock order as public submission/revocation/manual commands.
    const [initial] = await tx.select().from(deliveries).where(eq(deliveries.id, id));
    if (!initial || initial.state !== "pending") return null;
    const [service] = await tx.select().from(operationalServices).where(eq(operationalServices.id, initial.serviceId)).for("update");
    const [delivery] = await tx.select().from(deliveries).where(eq(deliveries.id, id)).for("update");
    if (delivery.state !== "pending") return null;
    const [invitation] = await tx.select().from(invitations).where(eq(invitations.id, delivery.invitationId));
    const [response] = await tx.select().from(responses).where(eq(responses.serviceId, delivery.serviceId));
    const frozen = delivery.release as SurveyRelease;
    const valid = frozen.ready && release.ready && frozen.generation === release.generation &&
      frozen.cutoff === release.cutoff && frozen.environment === release.environment;
    if (!valid || !service || service.stage === "cancelled" || response || !invitation || invitation.answeredAt ||
        invitation.revokedAt || invitation.expiresAt <= new Date() || !delivery.recipient || delivery.messageRevision !== 1) {
      await tx.update(deliveries).set({ state: "retired", safeError: "La invitación o autorización de envío ya no está vigente.", updatedAt: new Date() }).where(eq(deliveries.id, id));
      return null;
    }
    const url = surveyUrl(invitation);
    await tx.update(deliveries).set({ state: "sending", updatedAt: new Date() }).where(eq(deliveries.id, id));
    return { delivery, url };
  });
  if (!claimed) return;
  let state = "review", safeError: string | null = "Aceptación no confirmada; revisa el proveedor antes de reenviar.", providerMessageId: string | null = null;
  try {
    const message = surveyEmailMessage(claimed.url);
    const result = await send(claimed.delivery.recipient!, message.subject, message.html, `service-survey:${id}`, message.text);
    if (!result.id || result.state !== "accepted") throw new Error("Acceptance unconfirmed");
    state = "accepted"; safeError = null; providerMessageId = result.id;
  } catch (error) {
    if (error instanceof DefinitiveRejection || isBeforeProviderDispatch(error)) {
      state = "failed"; safeError = "No se aceptó el envío. Revisa la disponibilidad y solicita otro intento manual.";
    }
  }
  // If this write fails, sending remains uncertain and is quarantined, never replayed.
  await db.transaction(async tx => {
    await tx.update(deliveries).set({ state, safeError, providerMessageId, updatedAt: new Date() }).where(and(eq(deliveries.id, id), eq(deliveries.state, "sending")));
    await surveyEvent(tx, "system:survey-email", `survey.email_${state}`, claimed.delivery.serviceId, { deliveryId: id });
  });
}
export async function processSurveyEmails() {
  if (migrationModeEnabled() || !await surveySchemaReady()) return;
  // A crashed process can never automatically repeat a provider call.
  await db.update(deliveries).set({ state: "review", safeError: "Envío interrumpido; revisa el proveedor.", updatedAt: new Date() })
    .where(and(eq(deliveries.state, "sending"), sql`${deliveries.updatedAt} < now() - interval '10 minutes'`));
  const pending = await db.select({ id: deliveries.id }).from(deliveries).where(eq(deliveries.state, "pending")).orderBy(deliveries.createdAt).limit(10);
  for (const row of pending) await dispatchSurveyEmail(row.id);
}
let timer: ReturnType<typeof setInterval> | undefined;
let running = false;
export function startSurveyEmailWorker() {
  if (timer || process.env.NODE_ENV === "test" || migrationModeEnabled()) return;
  const run = () => {
    if (running) return;
    running = true;
    void trackWorker(processSurveyEmails).catch(() => {}).finally(() => { running = false; });
  };
  timer = setInterval(run, 30_000); timer.unref(); run();
}
