import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, pool } from "../db";
import { users, quoteOfferRevisions, quoteFinalOfferStates } from "@shared/schema";
import { pastServiceDate } from "@shared/historicalQuotation";
import { hasPlatformManagement, hasPlatformPermission } from "@shared/platformAdmin";
import { getPlatformAdminAccess } from "../authMiddleware";
import { FinalOfferError, assertFinalOfferCurrent, assertFinalOfferContact, lockFinalQuote, finalOfferMessage, finalOfferSubject, finalOfferText } from "./finalOffers";
import { outgoingOffer, outgoingPdf, paymentReadiness } from "./finalOfferPayments";
import { mailboxStatus } from "./supportMailboxControl";
import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { fingerprint, DefinitiveRejection } from "./durableDelivery";
import { inboxEnvironment } from "./supportInboxRepository";
import { inboxPool, sharedMailboxKey } from "./supportInboxStore";

export type TestActor = { id: string; verifiedEmail?: string; role?: string | null };
export const quoteTestInput = z.object({
  intent: z.string().min(8).max(200),
  payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const provider = "quote-email-test";
const actorPrefix = (actor: TestActor) => `quote-test:${inboxEnvironment()}:${fingerprint(actor.id)}:`;
const prefixFor = (actor: TestActor, offerId: string) => `${actorPrefix(actor)}${fingerprint(offerId)}:`;
const blockedCodes = new Set(["OUTBOUND_PAUSED", "CONTROLLED_TEST_ONLY", "TRANSACTIONAL_POLICY_PAUSED",
  "MAILBOX_REQUIRED", "MAILBOX_NOT_CONFIGURED", "HISTORICAL_SOURCE_DENIED", "PRELAUNCH_PAUSED", "SHARED_STORE_REQUIRED",
  "PRODUCTION_ONLY_PAUSED", "OLD_INTENT_DENIED", "CONNECTION_CHANGED", "WRONG_MAILBOX", "PROVIDER_PERMISSION"]);

async function recipientFor(tx: any, actor: TestActor) {
  const access = await getPlatformAdminAccess(actor.id, actor.role);
  if (!hasPlatformPermission(access.effectivePermissions, "module:quotes") ||
      !hasPlatformManagement(access.effectivePermissions, "action:quotes:manage"))
    throw new FinalOfferError("No tienes autorización para administrar cotizaciones.", 403);
  const [account] = await tx.select().from(users).where(eq(users.id, actor.id)).for("share");
  const email = account?.email?.trim().toLowerCase();
  // This evidence comes only from the authenticated Clerk middleware, never the body/session profile.
  if (!account?.isActive || !email || email !== actor.verifiedEmail?.trim().toLowerCase() ||
      !z.email().safeParse(email).success)
    throw new FinalOfferError("Verifica el correo de tu cuenta e inicia sesión de nuevo para enviarte una prueba.", 403);
  return { email, name: account.fullName || [account.firstName, account.lastName].filter(Boolean).join(" ") || "Administrador sin nombre registrado" };
}

export function quoteTestPayload(o: any, s: any, recipient: string) {
  const outgoing = outgoingOffer(o, s);
  const html = finalOfferMessage(outgoing, "es");
  return { recipient, subject: `[PRUEBA] ${finalOfferSubject(outgoing)}`, html,
    attachment: { filename: `Cotizacion_final_v${o.version}.pdf`, mimeType: "application/pdf", data: outgoingPdf(s, "es") },
    context: { policy: "transactional" as const, templateKey: "quote_pdf_test", sourceQuoteId: o.quoteId, plainText: finalOfferText(html) } };
}
export function quoteTestPreviewHash(o: any, s: any, actorId: string, recipient: string) {
  return fingerprint([actorId, o.id, quoteTestPayload(o, s, recipient)]);
}

async function reviewed(tx: any, quoteId: string, offerId: string, actor: TestActor) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote-test-actor:" + actor.id}, 0))`);
  const recipient = await recipientFor(tx, actor);
  const q = await lockFinalQuote(tx, quoteId);
  const stored = await tx.query.quoteOfferRevisions.findFirst({ where: and(
    eq(quoteOfferRevisions.id, offerId), eq(quoteOfferRevisions.quoteId, quoteId)) });
  const historical = !!stored?.snapshot?.historicalService || pastServiceDate(stored?.snapshot?.agreedServiceStart);
  // Historical preview/testing is not customer dispatch. Keep the exact frozen
  // document, authenticated recipient and version protections, not date/payment
  // readiness gates that would incorrectly require a new charge or customer send.
  const current = historical ? { offer: stored, state: await tx.query.quoteFinalOfferStates.findFirst({
    where: eq(quoteFinalOfferStates.offerRevisionId, offerId),
  }) } : await assertFinalOfferCurrent(tx, q, offerId);
  const { offer, state } = current;
  if (!offer?.snapshot || !state || state.supersededAt || offer.version !== q.priceProposalVersion)
    throw new FinalOfferError("Esta revisión fue reemplazada o no tiene preparación. Abre la revisión que quieres conservar.");
  assertFinalOfferContact(q, offer);
  if (!historical && (state.acceptedAt || state.deliveryState !== "prepared" && state.deliveryState !== "failed" ||
      state.deactivationEvidence))
    throw new FinalOfferError("Revisa el estado del envío al cliente; usa una revisión preparada y vigente para la prueba.");
  if (!historical && !(await paymentReadiness(tx, offer, state)).dispatchReady)
    throw new FinalOfferError("Resuelve el bloqueo del enlace existente y vuelve a revisar el correo antes de probar.");
  const { revalidateQuoteCoverage } = await import("./serviceCoverage");
  if (!historical) await revalidateQuoteCoverage(q, tx);
  const payload = quoteTestPayload(offer, state, recipient.email);
  if (!payload.attachment.data) throw new FinalOfferError("Falta el PDF de esta revisión. Prepara y revisa una nueva versión.");
  return { payload, recipientName: recipient.name, payloadHash: quoteTestPreviewHash(offer, state, actor.id, recipient.email) };
}

function outcome(row: any) {
  if (!row) return null;
  const state = row.state === "sending"
    ? new Date(row.lease_until).getTime() > Date.now() ? "pending" : "review"
    : row.state;
  return { state, ...(row.state === "blocked" ? { reason: row.provider_id } : {}) };
}
async function retainedOutcome(row: any, payload: ReturnType<typeof quoteTestPayload>) {
  const current = outcome(row);
  if (!current || !["pending", "review"].includes(current.state)) return current;
  // Inbox reconciliation can prove acceptance after our final local write was lost.
  // Read exact stored evidence only; never call Gmail, replay or infer inbox receipt.
  try {
    const { rows } = await inboxPool.query(`SELECT * FROM support_email_messages
      WHERE mailbox_id=$1 AND dispatch_environment=$2 AND intent_key LIKE $3
      AND template_key='quote_pdf_test' AND state='accepted'`,
      [sharedMailboxKey, inboxEnvironment(), `%:${fingerprint(row.key)}`]);
    const exact = rows.some(m => JSON.stringify(m.to_addresses) === JSON.stringify([payload.recipient]) &&
      !m.cc_addresses?.length && m.subject === payload.subject && m.body === payload.context.plainText &&
      m.attachments?.some((a: any) => a.mimeType === "application/pdf" && a.data === payload.attachment.data));
    return exact ? { state: "accepted" } : current;
  } catch { return current; } // Missing inbox evidence never unlocks a duplicate.
}
async function latest(actor: TestActor, offerId: string) {
  return (await pool.query(`SELECT * FROM delivery_operations WHERE provider=$1 AND key LIKE $2
    ORDER BY (split_part(key,':',5))::int DESC LIMIT 1`, [provider, `${prefixFor(actor, offerId)}%`])).rows[0];
}
async function policy(recipient: string) {
  const mailbox = await mailboxStatus();
  if (!mailbox.sendReady) return "El correo está pausado o requiere configuración. Revisa Comunicación.";
  if (mailbox.transactionalPolicy !== "allow") return "Los correos transaccionales están pausados en Comunicación.";
  if (mailbox.controlledRecipient && mailbox.controlledRecipient !== recipient)
    return "El buzón solo permite el destinatario de prueba autorizado; tu cuenta no coincide.";
  return "";
}

export async function finalOfferTestReadiness(quoteId: string, offerId: string, actor: TestActor) {
  // Reads never create a send intent or touch customer evidence.
  try {
    return await db.transaction(async tx => {
      const prepared = await reviewed(tx, quoteId, offerId, actor);
      const row = await latest(actor, offerId);
      const previous = await retainedOutcome(row, prepared.payload);
      const unresolved = previous && ["pending", "review"].includes(previous.state);
      const sequence = row ? Number(row.key.split(":").at(-1)) + (unresolved ? 0 : 1) : 1;
      const reason = await policy(prepared.payload.recipient);
      return { ready: !reason && !unresolved, recipient: prepared.payload.recipient, recipientName: prepared.recipientName, reason,
        intent: `${prefixFor(actor, offerId)}${sequence}`, payloadHash: prepared.payloadHash, outcome: previous };
    });
  } catch (error) {
    if (!(error instanceof FinalOfferError)) throw error;
    return { ready: false, recipient: null, reason: `${error.message} Recarga y revisa la cotización.`, outcome: null };
  }
}

export async function sendFinalOfferTest(quoteId: string, offerId: string, actor: TestActor, input: unknown,
  transport: typeof sendAutomatedSupportEmail = sendAutomatedSupportEmail) {
  const body = quoteTestInput.parse(input);
  return db.transaction(async tx => {
    const prepared = await reviewed(tx, quoteId, offerId, actor);
    if (body.payloadHash !== prepared.payloadHash)
      throw new FinalOfferError("El correo o PDF revisado cambió. Abre la vista previa actual antes de probar.");
    const prefix = prefixFor(actor, offerId);
    if (!body.intent.startsWith(prefix) || !/^[1-9]\d{0,5}$/.test(body.intent.slice(prefix.length)))
      throw new FinalOfferError("La intención de prueba no corresponde a tu cuenta y revisión.", 400);
    const existing = (await pool.query("SELECT * FROM delivery_operations WHERE key=$1 AND provider=$2", [body.intent, provider])).rows[0];
    if (existing) {
      if (existing.payload_hash !== body.payloadHash) throw new FinalOfferError("La prueba corresponde a otro contenido; no se reenviará.");
      return (await retainedOutcome(existing, prepared.payload))!; // Evidence only; never redispatch.
    }
    const last = await latest(actor, offerId);
    if (last && ["pending", "review"].includes((await retainedOutcome(last, prepared.payload))!.state))
      throw new FinalOfferError("Hay una prueba pendiente o incierta. Revisa la evidencia del buzón; no la repitas.");
    const sequence = last ? Number(last.key.split(":").at(-1)) + 1 : 1;
    if (body.intent !== `${prefix}${sequence}`)
      throw new FinalOfferError("Actualiza el estado antes de solicitar otra prueba.");
    const count = await pool.query(`SELECT count(*)::int n FROM delivery_operations
      WHERE provider=$1 AND key LIKE $2 AND updated_at>now()-interval '1 hour'`, [provider, `${actorPrefix(actor)}%`]);
    if (count.rows[0].n >= 5) throw new FinalOfferError("Límite de cinco pruebas por hora. Espera antes de repetir.", 429);
    const reason = await policy(prepared.payload.recipient);
    if (reason) return { state: "blocked", reason };
    // A separate durable record survives transaction failure, reloads and mailbox-generation changes.
    // No quote-linked support ticket: these messages are not customer activity or delivery evidence.
    const inserted = await pool.query(`INSERT INTO delivery_operations(key,provider,payload_hash,state,attempts,lease_until)
      VALUES($1,$2,$3,'sending',1,now()+interval '2 minutes') ON CONFLICT DO NOTHING RETURNING key`,
      [body.intent, provider, body.payloadHash]);
    if (!inserted.rowCount) return { state: "pending" };
    const p = prepared.payload;
    try {
      const evidence = await transport(p.recipient, p.subject, p.html, p.attachment, body.intent, p.context);
      if (evidence.state !== "accepted" || !evidence.id) throw new Error("Acceptance unconfirmed");
      await pool.query("UPDATE delivery_operations SET state='accepted',provider_id=$2,updated_at=now() WHERE key=$1",
        [body.intent, evidence.id]);
      return { state: "accepted" };
    } catch (error: any) {
      const state = blockedCodes.has(error.code) ? "blocked" : error instanceof DefinitiveRejection ? "failed" : "review";
      await pool.query("UPDATE delivery_operations SET state=$2,provider_id=$3,updated_at=now() WHERE key=$1",
        [body.intent, state, state === "blocked" ? error.code : null]);
      return { state, ...(state === "blocked" ? { reason: "El buzón bloqueó la prueba. Revisa Comunicación antes de repetir." } : {}) };
    }
  });
}
