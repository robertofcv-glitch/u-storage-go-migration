import { and, eq, sql } from "drizzle-orm";
import PDFDocument from "pdfkit";
import path from "node:path";
import { db } from "../db";
import { quotePriceAdjustments, quoteOfferRevisions, quoteFinanceEvents, quoteActivityLog } from "@shared/schema";
import type { AdjustmentPreview, AdjustmentTerms } from "@shared/quoteAdjustment";
import { financeQuoteLock } from "./quoteFinance";
import { QuoteLifecycleError, setAuditActor } from "./quoteLifecycle";
import { adjustmentLedger } from "./quoteAdjustments";
import { additionalChargeAuthority } from "./quoteAdditionalCharges";
import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { mailboxStatus } from "./supportMailboxControl";
import { emailFrame, EMAIL_LOGO_PATH } from "./emailPresentation";
import { DefinitiveRejection, fingerprint } from "./durableDelivery";
import { inboxPool, sharedMailboxKey } from "./supportInboxStore";
import { inboxEnvironment } from "./supportInboxRepository";
import { finalOfferText } from "./finalOffers";

const fail = (message: string, status = 409): never => { throw new QuoteLifecycleError(message, status); };
const escape = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
async function access(actorId: string, tx?: any) {
  if (!await additionalChargeAuthority(actorId, tx)) fail("Active quote management authority required", 403);
}
const row = (tx: any, quoteId: string, id: string) => tx.query.quotePriceAdjustments.findFirst({
  where: and(eq(quotePriceAdjustments.id, id), eq(quotePriceAdjustments.quoteId, quoteId)),
});
export async function prepareAdjustmentDocument(tx: any, q: any, a: any, preview: AdjustmentPreview, terms: AdjustmentTerms) {
  const original = await tx.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, a.baseOfferRevisionId) });
  const recipient = original?.snapshot?.quote?.contactEmail;
  if (!recipient) fail("The original recipient snapshot is missing");
  const ordinal = (await tx.select({ id: quotePriceAdjustments.id }).from(quotePriceAdjustments).where(and(
    eq(quotePriceAdjustments.quoteId, q.id), sql`${quotePriceAdjustments.createdAt} <= ${a.createdAt}`))).length;
  const reference = `${q.quoteNumber || q.id} · Ajuste ${ordinal} · v${a.version}`;
  const fields = [
    ["Acuerdo original", `${preview.originalTotal} ${a.currency}`],
    ["Acuerdo vigente antes del ajuste", `${preview.agreedTotal} ${a.currency}`],
    ["Total revisado propuesto", `${preview.revisedTotal} ${a.currency}`],
    ["Diferencia", `${preview.difference} ${a.currency}`],
    ["Pagos verificados históricos", `${preview.verifiedPaid} ${a.currency}`],
    ["Reembolsos ejecutados", `${preview.executedRefunds} ${a.currency}`],
    ["Importe adicional a cobrar", `${preview.amountToCollect} ${a.currency}`],
    ["Reembolso propuesto (no ejecutado)", `${preview.amountToReturn} ${a.currency}`],
    ["Cambios solicitados", a.changes], ["Motivo", a.reason],
    ["Alcance propuesto", terms.scope], ["Inventario propuesto", terms.inventory],
    ["Asignación propuesta (sujeta a Operaciones)", terms.allocation],
    ["Fecha solicitada (no es cita)", terms.requestedDate || "Pendiente"],
    ["Horario propuesto", terms.hours], ["Bodega propuesta", terms.storage],
    ["Subtotal", `${terms.subtotal} ${a.currency}`], ["Impuestos", `${terms.taxes} ${a.currency}`], ["Cargos", `${terms.fees} ${a.currency}`],
  ];
  const notice = "La confirmación y el servicio originales se conservan. Esta propuesta no modifica recursos ni horario: cualquier cambio operativo requiere revisión independiente. El reembolso propuesto no acredita devolución. El aumento se paga por separado, únicamente con instrucciones autorizadas; no vuelvas a pagar la oferta original.";
  const subject = `Propuesta de ajuste · ${reference}`;
  const html = emailFrame(`<h1 style="color:#4e2069">Propuesta de ajuste</h1><p>${escape(reference)}</p>${fields.map(([k, v]) =>
    `<p><strong>${escape(k)}:</strong> ${escape(v).replace(/\n/g, "<br>")}</p>`).join("")}<p>${escape(notice)}</p>`);
  const pdf = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", c => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    doc.registerFont("Body", path.resolve("client/public/brand/v1/fonts/montserrat-regular.ttf"));
    doc.font("Body").image(EMAIL_LOGO_PATH, 50, 40, { width: 180 }); doc.y = 110;
    doc.fillColor("#4e2069").fontSize(17).text("Propuesta de ajuste").moveDown();
    doc.fontSize(10).fillColor("#24152e").text(reference).moveDown();
    for (const [k, v] of fields) doc.text(`${k}: ${v}`).moveDown(0.6);
    doc.text(notice); doc.end();
  });
  // Only this frozen payload is previewed and sent; later customer/catalog edits
  // never reconstruct the attachment or recipient.
  return { reference, recipient, subject, html, pdf: pdf.toString("base64"), fields, notice };
}
async function accepted(tx: any, a: any, actorId: string, providerId: string) {
  const now = new Date(), noMoney = a.kind === "none";
  await setAuditActor(tx, actorId, "price_adjustment.email_accepted");
  const [result] = await tx.update(quotePriceAdjustments).set({
    deliveryState: "accepted", providerId, sentChannel: "email", sentEvidence: providerId, sentAt: now, sentBy: actorId,
    status: noMoney ? "settled" : "awaiting_settlement",
    ...(noMoney ? { resolvedAt: now, resolvedBy: actorId, resolution: "no_price_difference" } : {}), updatedAt: now,
  }).where(eq(quotePriceAdjustments.id, a.id)).returning();
  await tx.insert(quoteFinanceEvents).values({ quoteId: a.quoteId, entityId: a.id, type: "price_adjustment.email_accepted",
    actorId, reason: "provider_accepted_not_delivery_or_read", evidenceReference: providerId, data: { version: a.version, reference: a.preparedDocument.reference } });
  await tx.insert(quoteActivityLog).values({ quoteId: a.quoteId, actorId, actorType: "admin", actionType: "price_adjustment.email_accepted",
    description: "Provider accepted exact prepared amendment; delivery/read not established", metadata: { adjustmentId: a.id, version: a.version } });
  return result;
}
export async function sendAdjustment(quoteId: string, id: string, expectedVersion: number, actorId: string,
  transport: typeof sendAutomatedSupportEmail = sendAutomatedSupportEmail) {
  await access(actorId);
  if (transport === sendAutomatedSupportEmail) {
    const mailbox = await mailboxStatus();
    if (!mailbox.sendReady || mailbox.transactionalPolicy !== "allow") fail("Connected customer email is unavailable; no send was attempted");
  }
  const done = await db.transaction(async tx => {
    const q = await financeQuoteLock(tx, quoteId); await access(actorId, tx);
    await setAuditActor(tx, actorId, "price_adjustment.send_claim");
    const a = await row(tx, quoteId, id);
    if (!a || a.version !== expectedVersion) fail("The amendment changed; refresh before sending");
    if (a.deliveryState === "accepted") return true;
    if (a.status !== "proposed" || !a.preparedDocument) fail("Prepare the exact adjusted proposal before sending");
    if (["sending", "review"].includes(a.deliveryState)) fail("Unresolved send: reconcile the connected-email evidence; do not resend");
    await adjustmentLedger(tx, q, a.revisedTotal);
    await tx.update(quotePriceAdjustments).set({ deliveryState: "sending", updatedAt: new Date() }).where(eq(quotePriceAdjustments.id, id));
    return false;
  });
  if (done) return { state: "accepted" };
  try {
    return await db.transaction(async tx => {
      const q = await financeQuoteLock(tx, quoteId); await access(actorId, tx);
      const a = await row(tx, quoteId, id);
      if (!a || a.status !== "proposed" || a.version !== expectedVersion || a.deliveryState !== "sending") fail("The amendment changed before dispatch");
      await adjustmentLedger(tx, q, a.revisedTotal);
      const d: any = a.preparedDocument;
      const evidence = await transport(d.recipient, d.subject, d.html,
        { filename: `Ajuste_v${a.version}.pdf`, mimeType: "application/pdf", data: d.pdf },
        `price-adjustment:${a.id}:v${a.version}`, { policy: "transactional", templateKey: "quote_pdf", quoteId, plainText: finalOfferText(d.html) });
      if (evidence.state !== "accepted" || !evidence.id) fail("Provider acceptance is unconfirmed");
      return accepted(tx, a, actorId, evidence.id);
    });
  } catch (e: any) {
    const safe = e instanceof DefinitiveRejection || ["OUTBOUND_PAUSED", "CONTROLLED_TEST_ONLY", "TRANSACTIONAL_POLICY_PAUSED",
      "MAILBOX_REQUIRED", "HISTORICAL_SOURCE_DENIED", "PRELAUNCH_PAUSED", "SHARED_STORE_REQUIRED"].includes(e.code);
    await db.transaction(async tx => {
      await financeQuoteLock(tx, quoteId);
      await setAuditActor(tx, actorId, "price_adjustment.send_outcome");
      await tx.update(quotePriceAdjustments).set({ deliveryState: safe ? "failed" : "review", updatedAt: new Date() })
        .where(and(eq(quotePriceAdjustments.id, id), eq(quotePriceAdjustments.deliveryState, "sending")));
    });
    throw e;
  }
}
export async function reconcileAdjustmentSend(quoteId: string, id: string, actorId: string) {
  await access(actorId);
  return db.transaction(async tx => {
    const q = await financeQuoteLock(tx, quoteId); await access(actorId, tx);
    const a = await row(tx, quoteId, id);
    if (!a) fail("Adjustment not found", 404);
    if (a.deliveryState === "accepted") return a;
    if (!["review", "sending"].includes(a.deliveryState)) fail("There is no unresolved send");
    await adjustmentLedger(tx, q, a.revisedTotal);
    const d: any = a.preparedDocument;
    const messages = await inboxPool.query(`SELECT m.* FROM support_email_messages m
      JOIN support_tickets t ON t.id=m.ticket_id WHERE m.mailbox_id=$1 AND m.dispatch_environment=$2
      AND m.intent_key LIKE $3 AND t.quote_id=$4 AND m.state IN ('accepted','review','sending')`,
      [sharedMailboxKey, inboxEnvironment(), `%:${fingerprint(`price-adjustment:${a.id}:v${a.version}`)}`, quoteId]);
    const message = messages.rows.find((m: any) => m.to_addresses?.length === 1 &&
      m.to_addresses[0] === d.recipient && m.body === finalOfferText(d.html) &&
      m.attachments?.some((x: any) => x.mimeType === "application/pdf" && x.data === d.pdf));
    if (!message) fail("Exact provider acceptance is unavailable. The send remains unresolved; do not resend");
    let providerId = message.state === "accepted" ? message.provider_id : null;
    if (!providerId) {
      const result = await tx.execute(sql`SELECT provider_id FROM delivery_operations
        WHERE key=${message.intent_key} AND provider='gmail' AND state='accepted'
        AND payload_hash=${fingerprint({ hash: message.payload_hash })}`);
      let provider: any;
      try { provider = JSON.parse((result as any).rows[0]?.provider_id || "null"); } catch {}
      if (!provider?.id || !provider?.threadId) fail("Exact provider acceptance is unavailable. The send remains unresolved; do not resend");
      providerId = provider.id;
    }
    return accepted(tx, a, actorId, providerId);
  });
}
