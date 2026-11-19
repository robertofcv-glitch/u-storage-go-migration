import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db";
import { tokuLinks, tokuOperations, activityLogs, quotes, quoteOfferRevisions, quoteOfferPaymentWindows, quoteCancellations, quoteFinalOfferStates } from "@shared/schema";
import { createTokuLink, decimal, minor, TOKU_METHODS } from "@shared/toku";
import { canonical } from "@shared/finalOffer";
import { bodyHash } from "./signature";
import { runtimeGate, TokuError, trustedCheckoutUrl, canonicalOrigin, tokuAdapter } from "./adapter";
import { assertFinalOfferCurrent } from "../finalOffers";
import { requireFinanceAuthority } from "../quoteFinance";

export const hashPayload = (payload: unknown) => bodyHash(canonical(payload));
const V1_METHODS = ["card", "transfer_mx", "cash_mx"];
export function tokuConfig() {
  const configured = (process.env.TOKU_ENABLED_METHODS || "").split(",").map(m => m.trim()).filter(Boolean);
  const invalid = configured.some(m => !(TOKU_METHODS as readonly string[]).includes(m)) ||
    !configured.some(m => V1_METHODS.includes(m));
  const blockedReason = runtimeGate() || (invalid ? "invalid_methods" : null);
  const deliveryChannels = ["copy", "email",
    ...(process.env.TOKU_SMS_WHATSAPP_ENABLED === "true" ? ["sms", "whatsapp"].filter(m =>
      (process.env.TOKU_DELIVERY_CHANNELS || "").split(",").map(v => v.trim()).includes(m)) : [])];
  return { dryRun: !!blockedReason, blockedReason,
    methods: invalid ? [] : configured.filter(m => V1_METHODS.includes(m)), deliveryChannels, cfdiEnabled: false };
}
export function safeLink(link: typeof tokuLinks.$inferSelect) {
  const { token, tokenHash, providerUrl, fiscal, payloadHash, ...safe } = link;
  return safe;
}
export async function audit(tx: any, actorId: string, action: string, entityId?: string) {
  await tx.insert(activityLogs).values({ userId: actorId, actorRole: "admin", action: "toku." + action, entityType: "toku", entityId, details: {} });
}
export async function assertLinkOffer(tx: any, link: any) {
  if (!link.quoteId) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + link.quoteId},0))`);
  const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, link.quoteId) });
  if (!quote || !["under_review", "sent"].includes(quote.commercialStage || "")) throw new TokuError("quote_not_payable");
  const offer = await assertFinalOfferCurrent(tx, quote, link.offerRevisionId);
  const revision = await tx.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, link.offerRevisionId) });
  if (!revision || revision.currency !== "MXN" || minor(revision.amount) !== minor(link.amount)) throw new TokuError("quote_amount_mismatch");
  const window = await tx.query.quoteOfferPaymentWindows.findFirst({ where: eq(quoteOfferPaymentWindows.offerRevisionId, link.offerRevisionId) });
  if (window && (new Date() >= window.expiresAt || new Date(link.expiresAt) > window.expiresAt)) throw new TokuError("offer_window_expired");
  if (await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, link.quoteId) })) throw new TokuError("quote_cancelled");
  return offer;
}
export async function createLink(input: unknown, actorId: string, transaction?: any) {
  const b = createTokuLink.parse(input);
  if (new Date(b.expiresAt).getTime() <= Date.now()) throw new TokuError("expiration_required", 400);
  const config = tokuConfig();
  if (!config.deliveryChannels.includes(b.delivery)) throw new TokuError("delivery_not_enabled", 422);
  if (b.methods.some(m => !config.methods.includes(m))) throw new TokuError("method_not_enabled", 422);
  const payloadHash = hashPayload(b);
  const create = async (tx: any) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"toku-create:" + b.key},0))`);
    const old = await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.key, b.key) });
    if (old) {
      if (old.payloadHash !== payloadHash || old.creatorId !== actorId) throw new TokuError("identity_conflict");
      return safeLink(old);
    }
    await assertLinkOffer(tx, b);
    // One active debt per exact offer. Do not create a second debt on double clicks.
    if (b.offerRevisionId) {
      const existing = await tx.select().from(tokuLinks).where(eq(tokuLinks.offerRevisionId, b.offerRevisionId));
      if (existing.some((l: typeof tokuLinks.$inferSelect) => !["expired","superseded"].includes(l.status) ||
        !l.dryRun && l.expiresAt>new Date() && l.providerState!=="EXPIRED")) throw new TokuError("offer_link_exists");
    }
    const token = randomBytes(32).toString("base64url");
    const { key, fiscal, methods, ...fields } = b;
    const [link] = await tx.insert(tokuLinks).values({ ...fields, key, fiscal, methods,
      amount: decimal(minor(b.amount)), expiresAt: new Date(b.expiresAt), creatorId: actorId,
      token, tokenHash: bodyHash(token), payloadHash, dryRun: config.dryRun,
      accountId: process.env.TOKU_ACCOUNT_ID || null,
      status: config.dryRun ? "simulation_pending" : "approval_required",
      deliveryStatus: b.delivery === "copy" ? "suppressed" : config.dryRun ? "simulation_not_sent" : "pending",
    }).returning();
    // Exact payload is durable BEFORE any effect. No secrets, hosted URLs or fiscal
    // data in operation previews. Contact stays in the permissioned parent record.
    const intent = { linkId: link.id, requestHash: payloadHash,
      ...(!config.dryRun ? { providerRequestHash: hashPayload(checkoutPayload(link)) } : {}) };
    await tx.insert(tokuOperations).values({
      key: "create:" + link.id, linkId: link.id, kind: "create",
      payload: intent, payloadHash: hashPayload(intent),
      state: config.dryRun ? "simulation_pending" : "approval_required", dryRun: config.dryRun, actorId,
    });
    await audit(tx, actorId, "link_created", link.id);
    return safeLink(link);
  };
  return transaction ? create(transaction) : db.transaction(create);
}
export async function linkAction(linkId: string, action: "copy" | "expire" | "resend", key: string, actorId: string) {
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"toku-link:" + linkId},0))`);
    // Lock the row, not just an admin-action advisory identity. Settlement
    // writers acquire the same PostgreSQL row lock when publishing their state.
    const [link] = await tx.select().from(tokuLinks).where(eq(tokuLinks.id, linkId)).for("update");
    if (!link) throw new TokuError("not_found", 404);
    if (action === "copy") {
      await audit(tx, actorId, "link_copied", linkId);
      return { path: "/pay/toku/" + link.token, dryRun: link.dryRun || !!runtimeGate() };
    }
    const payload = { linkId, action };
    const old = await tx.query.tokuOperations.findFirst({ where: eq(tokuOperations.key, key) });
    if (old) {
      if (old.payloadHash !== hashPayload(payload) || old.actorId !== actorId) throw new TokuError("identity_conflict");
      return { state: old.state };
    }
    if (action === "expire" && ["paid","partial","completed"].includes(link.status)) throw new TokuError("link_not_expirable");
    const dryRun = link.dryRun || !!runtimeGate();
    // There is no documented standalone resend mechanism in the pinned session
    // contract. Recreating an idempotent session does NOT resend.
    const state = action === "resend" ? dryRun ? "simulation_not_sent" : "unavailable" : dryRun ? "simulation_pending" : "approval_required";
    await tx.insert(tokuOperations).values({ key, linkId, kind: action, payload, payloadHash: hashPayload(payload), state, dryRun, actorId });
    if (action === "expire") await tx.update(tokuLinks).set({ status: "expired" })
      .where(and(eq(tokuLinks.id, linkId),sql`${tokuLinks.status} not in ('paid','partial','completed')`));
    await audit(tx, actorId, action + "_requested", linkId);
    return { state, code: action === "resend" ? "resend_unavailable" : undefined };
  });
}
export async function approveOperation(id: string, actorId: string, payloadHash: string, evidence: string) {
  await requireFinanceAuthority(actorId, "approve");
  if (runtimeGate()) throw new TokuError("outbound_blocked", 423);
  return db.transaction(async tx => {
    const [op] = await tx.select().from(tokuOperations).where(eq(tokuOperations.id, id)).for("update");
    if (!op || op.dryRun || op.state !== "approval_required" || op.payloadHash !== payloadHash || !["create", "expire", "refund"].includes(op.kind)) throw new TokuError("operation_not_releasable");
    if (op.kind === "refund" && op.linkId) {
      const link = await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.id, op.linkId) });
      if (link?.quoteId) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + link.quoteId},0))`);
        const { hasAdditionalFundsForReview } = await import("../quoteFinance");
        if (await hasAdditionalFundsForReview(tx, link.quoteId)) throw new TokuError("additional_funds_require_finance_review", 409);
      }
    }
    await tx.update(tokuOperations).set({ approvedBy: actorId, approvedHash: payloadHash, approvedAt: new Date(), approvalEvidence: evidence, state: "pending", nextAttemptAt: new Date() }).where(eq(tokuOperations.id, id));
    await audit(tx, actorId, "operation_approved", id);
    return { state: "pending" };
  });
}
export function checkoutPayload(link: typeof tokuLinks.$inferSelect) {
  const amount = Number(decimal(minor(link.amount))); // bounded 8-digit MXN pesos, NOT cents
  const origin = canonicalOrigin();
  const redirect = origin + "/pay/toku/" + link.token;
  // An empty selection means all *approved V1* methods, not all options that
  // might later be enabled in the provider's default flow.
  const config = tokuConfig();
  const methods = link.methods.length ? link.methods : config.methods;
  if (!methods.length) throw new TokuError("method_not_enabled");
  if (methods.some(m => !tokuConfig().methods.includes(m))) throw new TokuError("method_not_enabled");
  if (!config.deliveryChannels.includes(link.delivery)) throw new TokuError("delivery_not_enabled");
  const flow = process.env.TOKU_FLOW_NAME?.trim();
  const channel: Record<string, string> = { email: "mail", sms: "sms", whatsapp: "wsp" };
  return {
    mode: "PAYMENT", ...(flow ? { flow_name: flow } : {}),
    unique_external_id: "ruku:" + link.id, external_id: link.id,
    billing_data: { id_account: link.accountId, amount, currency: "MXN" },
    customer_data: { external_id: "ruku:" + link.id, name: link.customerName, mail: link.customerEmail, phone_number: link.customerPhone || undefined },
    invoice_data: { product_id: "ruku:" + (link.offerRevisionId || link.id), invoice_external_id: "ruku:" + link.id,
      amount, currency_code: "MXN", disable_automatic_payment: true, due_date: link.expiresAt.toISOString().slice(0, 10),
      will_expire: true, expiration_date: link.expiresAt.toISOString(), expiration_action: "VOID" },
    allowed_payment_options: methods, allow_partial_payment: false,
    expiration_datetime: link.expiresAt.toISOString(),
    skip_message_trigger: link.delivery === "copy",
    ...(link.delivery === "copy" ? {} : { communication_channel: channel[link.delivery] }),
    redirection_data: { success_url: redirect + "?result=pending", failure_url: redirect + "?result=failed" },
  };
}
export async function executeOperation(id: string) {
  // Row claim and execution gate share a transaction/lock, including target
  // revalidation; ambiguous acceptance can never be automatically sent again.
  return db.transaction(async tx => {
    const [op] = await tx.select().from(tokuOperations).where(eq(tokuOperations.id, id)).for("update");
    if (!op || op.dryRun || runtimeGate() || !op.approvedAt || !op.approvedBy || !op.approvalEvidence ||
      op.approvedHash !== op.payloadHash || op.state !== "pending" || op.attempts >= 8 ||
      (op.nextAttemptAt && op.nextAttemptAt > new Date())) return { state: "blocked" };
    const link = op.linkId ? await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.id, op.linkId) }) : null;
    if (!link || link.dryRun || link.accountId !== process.env.TOKU_ACCOUNT_ID) throw new TokuError("scope_mismatch");
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"toku-link:" + link.id},0))`);
    if (op.kind === "create") {
      if (link.status !== "approval_required" || link.expiresAt <= new Date()) throw new TokuError("link_not_payable");
      await assertLinkOffer(tx, link);
    }
    if (op.kind === "refund" && link.quoteId) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + link.quoteId},0))`);
      const { hasAdditionalFundsForReview } = await import("../quoteFinance");
      if (await hasAdditionalFundsForReview(tx, link.quoteId)) throw new TokuError("additional_funds_require_finance_review", 409);
    }
    // A committed sending intent must survive provider-accepted/local-commit
    // failures. Use a separate durable claim before sending (see worker module).
    return { state: "eligible", op, link };
  });
}
export async function publicLink(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new TokuError("not_found", 404);
  const link = await db.query.tokuLinks.findFirst({ where: eq(tokuLinks.tokenHash, bodyHash(token)) });
  if (!link) throw new TokuError("not_found", 404);
  let status = link.expiresAt <= new Date() && !["paid", "completed"].includes(link.status) ? "expired" : link.status;
  if (link.quoteId) {
    try { await db.transaction(tx => assertLinkOffer(tx, link)); }
    catch { if (status !== "paid") status = "superseded"; }
    const revision = await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, link.offerRevisionId!) });
    if (revision?.paymentRequest?.method === "toku_pending") {
      const state = await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, revision.id) });
      if (!state?.acceptedAt || state.paymentBinding?.linkId !== link.id || state.deactivationEvidence)
        if (status !== "paid") status = "not_sent";
      if (state && !(await (await import("../finalOfferPayments")).paymentReadiness(db, revision, state)).ready)
        if (status !== "paid") status = "unavailable";
    }
  }
  const dryRun = link.dryRun || !!runtimeGate();
  const canPay = !dryRun && status === "open" && !!link.providerSessionId && !!link.providerUrl;
  return { link, result: {
    concept: link.concept, amount: link.amount, currency: link.currency, status, dryRun, canPay,
    ...(canPay ? { hostedPath: "/api/public/toku/" + token + "/hosted" } : {}),
  } };
}
export function providerHostedUrl(link: typeof tokuLinks.$inferSelect) {
  return trustedCheckoutUrl(link.providerUrl!);
}
