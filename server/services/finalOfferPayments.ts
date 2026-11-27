import { and, eq } from "drizzle-orm";
import { migrationModeEnabled } from "../migrationSafety";
import { db, pool } from "../db";
import { quoteFinalOfferStates, tokuLinks, tokuOperations } from "@shared/schema";
import { minor } from "@shared/toku";
import { FinalOfferError, assertFinalOfferCurrent, lockFinalQuote } from "./finalOffers";
import { commercialEvidence, setAuditActor } from "./quoteLifecycle";
import { createLink, hashPayload, providerHostedUrl, tokuConfig } from "./toku/links";
import { canonicalOrigin, runtimeGate } from "./toku/adapter";
import { finalOfferPdf } from "../finalOfferPdf";
import { quoteActivityLog } from "@shared/schema";
import { recordDossierEntry } from "./dossier";

export function verifyBindingTerms(o: any, link: any) {
  const c = o.snapshot.quote;
  if (link.quoteId !== o.quoteId || link.offerRevisionId !== o.id || o.currency !== "MXN" ||
    link.currency !== o.currency || minor(link.amount) !== minor(o.amount) ||
    new Date(link.expiresAt).getTime() !== new Date(o.deadline).getTime() ||
    link.customerName !== c.contactName || link.customerEmail !== c.contactEmail ||
    link.customerPhone !== c.contactPhone || link.delivery !== "copy")
    throw new FinalOfferError("Payment link does not match the exact revision, customer and deadline");
}

/** All quote-scoped commands use quote management permission, never grant Finance approval. */
export async function offerPayment(quoteId: string, offerId: string, actorId: string,
  expectedVersion: number, command: "request" | "bind" | "recover") {
  return db.transaction(async tx => {
    const q = await lockFinalQuote(tx, quoteId);
    const { offer: o, state: s } = await assertFinalOfferCurrent(tx, q, offerId);
    if (o.version !== expectedVersion || o.paymentRequest?.method !== "toku_pending")
      throw new FinalOfferError("Reload the managed payment revision before continuing");
    if (s.paymentBinding) return { state: "bound" };
    if (s.deliveryState !== "prepared" || s.acceptedAt || s.deliveryLanguage || s.deactivationEvidence)
      throw new FinalOfferError("Binding is closed after a send intent or deactivation");
    const e = await commercialEvidence(tx, q);
    if (e.hasFundsOrUncertainty || e.service) throw new FinalOfferError("Reconcile financial or service obligations first");
    let link = await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.offerRevisionId, o.id) });
    if (!link && command === "request") {
      const c = o.snapshot!.quote;
      await createLink({ key: o.paymentRequest!.id, quoteId, offerRevisionId: o.id,
        customerName: c.contactName, customerEmail: c.contactEmail, customerPhone: c.contactPhone,
        amount: o.amount, concept: `${c.quoteNumber || quoteId} / v${o.version}`,
        expiresAt: o.deadline!.toISOString(), delivery: "copy", methods: tokuConfig().methods,
      }, actorId, tx);
      link = await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.offerRevisionId, o.id) });
    }
    if (!link) throw new FinalOfferError("Request the payment link first");
    verifyBindingTerms(o, link);
    let op = await tx.query.tokuOperations.findFirst({ where: and(eq(tokuOperations.linkId, link.id), eq(tokuOperations.kind, "create")) });
    if (command === "request") return { state: op?.state || link.status };
    if (command === "recover") {
      if (!op || runtimeGate() || link.dryRun || !link.providerSessionId || !link.providerUrl || link.status !== "open")
        throw new FinalOfferError("No locally persisted provider session to recover; Finance reconciliation required");
      const { rows: [evidence] } = await pool.query(
        "SELECT * FROM delivery_operations WHERE key=$1 AND provider='toku' AND state='accepted'", [op.key]);
      if (!evidence || evidence.provider_id !== link.providerSessionId ||
        evidence.payload_hash !== (await import("./durableDelivery")).fingerprint({ hash: op.payloadHash }))
        throw new FinalOfferError("No exact durable provider acceptance; do not recreate the debt");
      await tx.update(tokuOperations).set({ state: "accepted", updatedAt: new Date() }).where(eq(tokuOperations.id, op.id));
      await tx.insert(quoteActivityLog).values({ quoteId, actorId, actorType: "admin", actionType: "quote.payment_recovered",
        description: "Recovered existing durable provider acceptance without calling the provider",
        metadata: { offerRevisionId: o.id, operationId: op.id, linkId: link.id } });
      return { state: "accepted" };
    }
    if (runtimeGate() || link.dryRun || link.accountId !== process.env.TOKU_ACCOUNT_ID || link.status !== "open" || !link.providerSessionId ||
      !link.providerUrl || !op?.approvedAt || !op.approvedBy || !op.approvalEvidence ||
      op.approvedHash !== op.payloadHash || op.state !== "accepted")
      throw new FinalOfferError("Payment link awaits provider readiness / Finance approval; simulation cannot be sent");
    providerHostedUrl(link); // validate persisted provider target without exposing it
    const paymentRequest = { ...o.paymentRequest, method: "toku_bound",
      hostedUrl: canonicalOrigin() + "/pay/toku/" + link.token, linkId: link.id };
    const [es, en] = await Promise.all(["es", "en"].map(language =>
      finalOfferPdf({ ...o, paymentRequest }, language as "es" | "en")));
    const manifest = { linkId: link.id, operationId: op.id, operationHash: op.payloadHash,
      offerVersion: o.version, snapshotHash: hashPayload(o.snapshot), paymentRequest,
      pdfEs: es.toString("base64"), pdfEn: en.toString("base64"),
      pdfEsHash: hashPayload(es.toString("base64")), pdfEnHash: hashPayload(en.toString("base64")),
      actorId, boundAt: new Date().toISOString() };
    await setAuditActor(tx, actorId, "quote.payment_bound");
    await tx.update(quoteFinalOfferStates).set({ paymentBinding: manifest, updatedAt: new Date() })
      .where(eq(quoteFinalOfferStates.offerRevisionId, o.id));
    await recordDossierEntry(tx, { quote: q, source: "final_offer_bound", sourceId: o.id,
      actorId, section: "preview", operation: "generation", system: true,
      binary: { bytes: es, mimeType: "application/pdf" },
      variants: { es: { bytes: es, mimeType: "application/pdf" }, en: { bytes: en, mimeType: "application/pdf" } } });
    await tx.insert(quoteActivityLog).values({ quoteId, actorId, actorType: "admin",
      actionType: "quote.payment_bound", description: "One-time managed payment binding before dispatch",
      metadata: { linkId: link.id, operationId: op.id, offerRevisionId: o.id, snapshotHash: manifest.snapshotHash,
        pdfEsHash: manifest.pdfEsHash, pdfEnHash: manifest.pdfEnHash } });
    return { state: "bound" };
  });
}

export async function paymentReadiness(tx: any, o: any, s: any) {
  if (!["toku_pending", "toku_bound"].includes(o.paymentRequest?.method)) {
    const held = !!s.deactivationEvidence || !!o.paymentRequest?.hostedUrl && migrationModeEnabled();
    return { state: held ? "simulation_blocked" : !o.paymentRequest?.hostedUrl ? "no_link" : "existing",
      ready: !held && o.paymentRequest?.method !== "no_link", dispatchReady: !held };
  }
  const link = await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.offerRevisionId, o.id) });
  const op = link && await tx.query.tokuOperations.findFirst({ where: and(eq(tokuOperations.linkId, link.id), eq(tokuOperations.kind, "create")) });
  let targetValid = false;
  if (link?.providerUrl) {
    try { providerHostedUrl(link); targetValid = s.paymentBinding?.paymentRequest?.hostedUrl === canonicalOrigin() + "/pay/toku/" + link.token; }
    catch { /* A changed provider/origin allowlist closes access; never repair frozen URLs. */ }
  }
  let bindingValid = false;
  if (link && s.paymentBinding) {
    try {
      verifyBindingTerms(o, link);
      bindingValid = s.paymentBinding.offerVersion === o.version &&
        s.paymentBinding.snapshotHash === hashPayload(o.snapshot);
    } catch { /* Exact revision/customer/amount drift is a collection hold. */ }
  }
  const ready = bindingValid && !s.deactivationEvidence && !!s.paymentBinding && !!link && !link.dryRun && !runtimeGate() &&
    link.accountId === process.env.TOKU_ACCOUNT_ID && s.paymentBinding.linkId === link.id &&
    s.paymentBinding.operationId === op?.id && s.paymentBinding.operationHash === op?.payloadHash &&
    op?.state === "accepted" && !!op.approvedAt && !!op.approvedBy && !!op.approvalEvidence && op?.approvedHash === op?.payloadHash &&
    link.status === "open" && link.expiresAt > new Date() && !!link.providerSessionId && targetValid;
  return { state: runtimeGate() || link?.dryRun ? "simulation_blocked" :
    ready ? "bound" : s.paymentBinding ? "unavailable" : op?.state === "accepted" ? "ready_to_bind" : op?.state || "awaiting_request",
    ready, dispatchReady: !s.deactivationEvidence && (ready ||
      !s.paymentBinding && o.paymentRequest?.method !== "toku_bound" && !o.paymentRequest?.hostedUrl &&
      (!link || link.delivery === "copy" && ["simulation_pending", "approval_required", "open"].includes(link.status)) &&
      !["review", "sending"].includes(op?.state)),
    linkId: link?.id, operationId: op?.id, safeError: op?.safeError };
}

export function outgoingOffer(o: any, s: any) {
  return { ...o, paymentRequest: s.paymentBinding?.paymentRequest || o.paymentRequest };
}
export function outgoingPdf(s: any, language: "es" | "en") {
  return language === "en" ? s.paymentBinding?.pdfEn || s.pdfEn : s.paymentBinding?.pdfEs || s.pdfEs;
}
