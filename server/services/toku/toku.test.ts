import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID, createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../../db";
import { users, userRoles, adminPermissions, quotes, quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions,
  quoteOfferPaymentWindows, quotePaymentReceipts, operationalServices, tokuLinks, tokuOperations, tokuEvents, tokuTransactions, tokuRefunds, tokuReconciliation, tokuBillingDocuments } from "@shared/schema";
import { minor, decimal, providerMoney, csvCell, localDateBoundary, createTokuLink } from "@shared/toku";
import { COMMERCIAL_POLICY } from "@shared/quoteFinance";
import { financeCommand } from "../quoteFinance";
import { additionalChargeCommand } from "../quoteAdditionalCharges";
import { issueCfdi } from "./cfdi";
import { finalReviewContext } from "../finalOffers";
import { TokuAdapter, runtimeGate } from "./adapter";
import { bodyHash, verifyTokuSignature } from "./signature";
import { createLink, linkAction, publicLink, approveOperation, hashPayload, checkoutPayload, tokuConfig } from "./links";
import { registerTokuWebhook, tokuSetupStatus } from "./setup";
import { apiRecoveryReady, recoverTransaction } from "./recovery";
import { ingestEvent, processEvents, applyEventFacts, fetchEventFacts } from "./webhooks";
import { deliverOperation } from "./worker";
import { reconcile } from "./reconciliation";
import { requestRefund } from "./refunds";
import { overview, exportCsv } from "./analytics";
import { registerTokuRouter } from "../../tokuRouter";
import { requestSentTokuRecovery, getSentQuoteFollowup } from "../sentQuoteFollowup";

let admin: any, sales: any, client: any;
const syntheticSecret = "synthetic-not-a-provider-secret";
const sign = (id: string, t = Math.floor(Date.now() / 1000)) => `t=${t},s=${createHmac("sha256", syntheticSecret).update(`${t}.${id}`).digest("hex")}`;
const request = (extras: any = {}) => ({ key: randomUUID(), customerName: "Synthetic customer", customerEmail: "synthetic@example.test",
  customerPhone: "+525500000000", amount: "100.00", concept: "Synthetic move", expiresAt: new Date(Date.now() + 3600_000).toISOString(), ...extras });
const envKeys = ["NODE_ENV","MIGRATION_MODE","TOKU_API_KEY","TOKU_WEBHOOK_SECRET","TOKU_OUTBOUND_APPROVED","TOKU_ACTIVATION_EVIDENCE","TOKU_ACCOUNT_ID","TOKU_ORGANIZATION_ID","TOKU_FLOW_NAME","TOKU_ENABLED_METHODS","TOKU_CANONICAL_ORIGIN","TOKU_REDIRECT_ORIGINS","TOKU_HOSTED_ORIGINS","TOKU_SMS_WHATSAPP_ENABLED","TOKU_DELIVERY_CHANNELS","TOKU_EMBEDDED_APPROVED"];
const original = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));
function setup(mode: "missing" | "migration" | "live" = "migration") {
  process.env.TOKU_SMS_WHATSAPP_ENABLED = "false";
  process.env.TOKU_EMBEDDED_APPROVED = "false";
  process.env.MIGRATION_MODE = mode === "migration" ? "true" : "false";
  if (mode === "missing") delete process.env.TOKU_API_KEY; else process.env.TOKU_API_KEY = "synthetic-api-key";
  Object.assign(process.env, { TOKU_WEBHOOK_SECRET: syntheticSecret, TOKU_OUTBOUND_APPROVED: "true", TOKU_ACTIVATION_EVIDENCE: "synthetic-owner-approval",
    TOKU_ACCOUNT_ID: "acc_synthetic", TOKU_ORGANIZATION_ID: "org_synthetic", TOKU_FLOW_NAME: "synthetic-flow",
    TOKU_ENABLED_METHODS: "card,transfer_mx,cash_mx,codi,wallet_mx,account_mx", TOKU_CANONICAL_ORIGIN: "https://payments.example.test",
    TOKU_REDIRECT_ORIGINS: "https://payments.example.test", TOKU_HOSTED_ORIGINS: "https://checkout.example.test" });
}
test.before(async () => {
  for (const f of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql", "0021_toku_payments.sql", "0029_sent_quote_followup.sql", "0086_sent_quote_settlement.sql"])
    await db.execute(sql.raw(await readFile("migrations/" + f, "utf8")));
  [admin, sales, client] = await db.insert(users).values([
    { email: "toku-admin@example.test", userType: "admin" }, { email: "toku-sales@example.test", userType: "admin" }, { email: "toku-client@example.test", userType: "client" },
  ]).returning();
  await db.insert(userRoles).values([{ userId: admin.id, role: "admin" }, { userId: admin.id, role: "super_admin" },
    { userId: sales.id, role: "ventas" }, { userId: client.id, role: "client" }]);
  await db.insert(adminPermissions).values({ userId: admin.id, isSuperAdmin: true });
});
test.after(async () => {
  for (const k of envKeys) if (original[k] === undefined) delete process.env[k]; else process.env[k] = original[k];
  await pool.end();
});
test("decimal money, provider units, SAT shapes, local calendar and formula-safe CSV", () => {
  assert.equal(decimal(minor("0.01")), "0.01");
  assert.equal(providerMoney("123.4500"), "123.45");
  assert.throws(() => providerMoney("1.001"));
  assert.throws(() => minor("1e2"));
  assert.equal(localDateBoundary("2026-10-15").toISOString(), "2026-10-15T06:00:00.000Z");
  assert.equal(localDateBoundary("2026-10-15", true).toISOString(), "2026-10-16T06:00:00.000Z");
  assert.throws(() => localDateBoundary("2026-02-30"));
  assert.equal(csvCell(" \t=HYPERLINK(\"bad\")"), "\"' \t=HYPERLINK(\"\"bad\"\")\"");
  assert.equal(createTokuLink.safeParse(request({ wantsFactura: true })).success, false);
  assert.equal(createTokuLink.safeParse(request({ wantsFactura: true, publicoGeneral: true })).success, true);
});
test("V1 uses optional organization/default flow, exactly three methods, and explicitly gated messaging", async () => {
  setup("live");
  delete process.env.TOKU_ORGANIZATION_ID;
  delete process.env.TOKU_FLOW_NAME;
  assert.equal(runtimeGate(), null);
  process.env.TOKU_DELIVERY_CHANNELS = "email,sms,whatsapp";
  assert.deepEqual(tokuConfig().methods, ["card","transfer_mx","cash_mx"]);
  assert.deepEqual(tokuConfig().deliveryChannels, ["copy","email"]);
  await assert.rejects(createLink(request({methods:["codi"]}),admin.id),/method_not_enabled/);
  await assert.rejects(createLink(request({delivery:"whatsapp"}),admin.id),/delivery_not_enabled/);
  const link = await createLink(request(),admin.id);
  const stored = (await db.query.tokuLinks.findFirst({where:eq(tokuLinks.id,link.id)}))!;
  const payload = checkoutPayload(stored);
  assert.equal("flow_name" in payload, false);
  assert.deepEqual(payload.allowed_payment_options,["card","transfer_mx","cash_mx"]);
  assert.equal(payload.skip_message_trigger,true);
  const email = await createLink(request({delivery:"email"}),admin.id);
  const mailPayload = checkoutPayload((await db.query.tokuLinks.findFirst({where:eq(tokuLinks.id,email.id)}))!);
  assert.equal(mailPayload.communication_channel,"mail");
  assert.equal(mailPayload.skip_message_trigger,false);
  process.env.TOKU_FLOW_NAME = "  ";
  assert.equal("flow_name" in checkoutPayload(stored),false);
  process.env.TOKU_SMS_WHATSAPP_ENABLED = "true";
  assert.ok(tokuConfig().deliveryChannels.includes("whatsapp"));
  process.env.TOKU_SMS_WHATSAPP_ENABLED = "false";
  const api = new TokuAdapter(()=>process.env, (async (_url:any, init:any)=>{
    assert.equal(init.headers["x-api-key"],"synthetic-api-key");
    assert.equal("x-org-id" in init.headers,false);
    assert.equal("x-account-key" in init.headers,false);
    return new Response("{}");
  }) as typeof fetch);
  await api.call("/transactions");
  setup("live");
});
test("setup status is local; registration requires super-admin, publication, approval and a durable single attempt", async () => {
  setup("live");
  const before = await tokuSetupStatus();
  assert.equal(before.prerequisites.webhookRegistered,false);
  assert.equal(before.prerequisites.apiKey,true);
  let calls = 0;
  const api = new TokuAdapter(()=>process.env, (async (_url:any,init:any)=>{
    calls++;
    const payload=JSON.parse(init.body);
    return new Response(JSON.stringify({...payload,id:"whepr_synthetic",secret:"one-time-synthetic-secret"}));
  }) as typeof fetch);
  await assert.rejects(registerTokuWebhook(sales.id,api));
  const prior = process.env.NODE_ENV;
  process.env.NODE_ENV="development";
  await assert.rejects(registerTokuWebhook(admin.id,api),/published_app_required/);
  process.env.NODE_ENV="production";
  process.env.TOKU_OUTBOUND_APPROVED="false";
  await assert.rejects(registerTokuWebhook(admin.id,api),/outbound_blocked/);
  assert.equal(calls,0);
  process.env.TOKU_OUTBOUND_APPROVED="true";
  // Registration must work before a webhook secret exists.
  delete process.env.TOKU_WEBHOOK_SECRET;
  const registered=await registerTokuWebhook(admin.id,api);
  assert.equal(registered.secret,"one-time-synthetic-secret");
  assert.equal((await registerTokuWebhook(admin.id,api)).secret,undefined);
  assert.equal(calls,1);
  const status=await tokuSetupStatus();
  assert.equal(status.prerequisites.webhookRegistered,true);
  assert.equal(status.prerequisites.webhookSecret,false);
  const op=await db.query.tokuOperations.findFirst({where:eq(tokuOperations.providerId,"whepr_synthetic")});
  assert.equal(JSON.stringify([status,op]).includes("one-time-synthetic-secret"),false);
  process.env.TOKU_CANONICAL_ORIGIN="https://other.example.test";
  process.env.TOKU_REDIRECT_ORIGINS="https://other.example.test";
  const failing=new TokuAdapter(()=>process.env,(async()=>{calls++;throw new Error("synthetic timeout");}) as typeof fetch);
  await assert.rejects(registerTokuWebhook(admin.id,failing),/registration_needs_review/);
  await assert.rejects(registerTokuWebhook(admin.id,failing),/registration_needs_review/);
  assert.equal(calls,2);
  if(prior===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prior;
  setup("live");
});
test("signature uses timestamp.dot.event ID, accepts padded provider IDs, rejects malformed/stale/raw-body-style signatures", () => {
  const id = "wheve_fixture_with_padding=";
  assert.ok(verifyTokuSignature(sign(id), id, syntheticSecret));
  assert.ok(verifyTokuSignature(sign(id, Math.floor(Date.now()/1000)-6100), id, syntheticSecret));
  assert.equal(verifyTokuSignature(sign(id, Math.floor(Date.now()/1000)-10801), id, syntheticSecret), null);
  assert.equal(verifyTokuSignature(sign(id, Math.floor(Date.now()/1000)+301), id, syntheticSecret), null);
  assert.equal(verifyTokuSignature(sign(id) + ",s=duplicate", id, syntheticSecret), null);
  assert.equal(verifyTokuSignature(sign(id), "wheve_other", syntheticSecret), null);
  assert.equal(verifyTokuSignature(sign(id).replace("s=", "v1="), id, syntheticSecret), null);
  assert.equal(verifyTokuSignature(sign(id), id, undefined), null);
});
for (const mode of ["missing", "migration"] as const) test(`${mode}: zero transport/messages across create/copy/resend/expire/refund/reconcile/checkout even when approval configured`, async () => {
  setup(mode);
  let outbound = 0;
  const api = new TokuAdapter(() => process.env, (async () => { outbound++; throw new Error("must never run"); }) as typeof fetch);
  for (const [path, method] of [["/transactions","GET"],["/invoices","GET"],["/mx/checkout-sessions","POST"],["/refund/transaction","POST"]] as const)
    await assert.rejects(api.call(path, method), /outbound_blocked/);
  const input = request(), link = await createLink(input, admin.id);
  assert.equal(link.dryRun, true); assert.equal(link.status, "simulation_pending");
  assert.equal(JSON.stringify(link).includes("synthetic-api-key"), false);
  assert.equal((await createLink(input, admin.id)).id, link.id);
  await assert.rejects(createLink({ ...input, amount: "200.00" }, admin.id), /identity_conflict/);
  const copy: any = await linkAction(link.id, "copy", randomUUID(), admin.id);
  const token = copy.path.split("/").at(-1);
  const result = (await publicLink(token)).result;
  assert.equal(result.canPay, false); assert.equal(result.hostedPath, undefined); assert.equal(result.card, undefined);
  assert.equal(JSON.stringify(result).includes("synthetic@example.test"), false);
  const op = (await db.query.tokuOperations.findFirst({ where: eq(tokuOperations.linkId, link.id) }))!;
  assert.equal((await deliverOperation(op.id, api)).state, "blocked");
  assert.equal((await reconcile(api)).state, "blocked");
  assert.equal((await linkAction(link.id, "resend", randomUUID(), admin.id) as any).state, "simulation_not_sent");
  await linkAction(link.id, "expire", randomUUID(), admin.id);
  assert.equal((await publicLink(token)).result.status, "expired");
  // Synthetic preexisting live evidence is created separately, never generated by
  // a dry-run provider response.
  const [liveLink] = await db.insert(tokuLinks).values({ ...request(), key: randomUUID(), payloadHash: "synthetic",
    token: randomUUID(), tokenHash: randomUUID(), currency: "MXN", creatorId: admin.id, accountId: "acc_synthetic", dryRun: false,
    methods: [], delivery: "copy", fiscal: {}, wantsFactura: false, publicoGeneral: false, expiresAt: new Date(Date.now()+3600_000),
    status: "paid" }).returning();
  const [transaction] = await db.insert(tokuTransactions).values({ providerId: "trs_fixture_" + randomUUID(), linkId: liveLink.id, eventId: "fixture",
    customerId: "cus_synthetic", accountId: "acc_synthetic", amount: "100.00", currency: "MXN", method: "card", status: "succeeded", effectiveAt: new Date() }).returning();
  const refund = await requestRefund(transaction.id, { key: randomUUID(), amount: "50.00", reason: "Synthetic refund", confirmed: true }, admin.id);
  assert.equal(refund.status, "simulation_requested"); assert.equal(refund.providerId, null);
  assert.equal(outbound, 0);
});
test("authenticated intake persists before ack, quarantine never auto-releases, invalid IDs cannot poison dedup, changed bodies preserve original", async () => {
  setup("migration");
  const id = "wheve_" + randomUUID();
  const body = Buffer.from(JSON.stringify({ id, event_type: "transaction.success", transaction: { id: "trs_synthetic", amount: 100 } }));
  await assert.rejects(ingestEvent(body, "bad"), /invalid_signature/);
  assert.equal(await db.query.tokuEvents.findFirst({ where: eq(tokuEvents.eventId, id) }), undefined);
  assert.equal((await ingestEvent(body, sign(id))).state, "quarantined");
  assert.equal((await ingestEvent(body, sign(id))).duplicate, true);
  const tampered = Buffer.from(body.toString().replace('"amount":100', '"amount":999'));
  assert.equal((await ingestEvent(tampered, sign(id))).state, "body_conflict_review");
  assert.equal((await db.query.tokuEvents.findFirst({ where: eq(tokuEvents.eventId, id) }))?.rawBody, body.toString());
  setup("live");
  const api = new TokuAdapter(() => process.env, (async () => { throw new Error("quarantine must not read"); }) as typeof fetch);
  assert.equal((await processEvents(api)).processed, 0);
  await assert.rejects(ingestEvent(Buffer.alloc(256*1024+1), sign(id)), /body_limit/);
  const unknownId = "wheve_" + randomUUID();
  assert.equal((await ingestEvent(Buffer.from(JSON.stringify({ id: unknownId, event_type: "future.event" })), sign(unknownId))).state, "unknown");
});
async function liveFixture(amount = "100.00") {
  setup("live");
  const link = await createLink(request({ amount }), admin.id);
  const [stored] = await db.select().from(tokuLinks).where(eq(tokuLinks.id, link.id));
  await db.update(tokuLinks).set({ providerSessionId: "cs_" + randomUUID(), providerCustomerId: "cus_" + randomUUID(), providerInvoiceId: "in_" + randomUUID(), providerUrl: "https://checkout.example.test/checkout", status: "open" }).where(eq(tokuLinks.id, link.id));
  return (await db.query.tokuLinks.findFirst({ where: eq(tokuLinks.id, link.id) }))!;
}
function fact(link: any, id: string, amount = "100.00", extra: any = {}) {
  return { kind: "transaction", data: { customer: { id: link.providerCustomerId }, verifiedFee: "3.00", transaction: {
    id, id_organization: "org_synthetic", id_account: "acc_synthetic", id_checkout_session: link.providerSessionId,
    amount, currency: "MXN", type: "PAYMENT", status: "SUCCESS", toku_product: "card",
    transaction_date: new Date(Date.now()-5000).toISOString(), ...extra,
  } } };
}
test("verified facts ignore signed payload financial tampering, dedup and out-of-order facts never weaken receipts; local analytics exclude simulations", async () => {
  const link = await liveFixture();
  const id = "trs_" + randomUUID(), event = { eventId: "wheve_" + randomUUID() };
  await db.transaction(tx => applyEventFacts(tx, event, fact(link, id)));
  await db.transaction(tx => applyEventFacts(tx, event, fact(link, id)));
  await db.transaction(tx => applyEventFacts(tx, event, fact(link, id, "100.00", { status: "FAILED" })));
  assert.equal((await db.select().from(tokuTransactions).where(eq(tokuTransactions.providerId, id))).length, 1);
  assert.equal((await db.query.tokuTransactions.findFirst({ where: eq(tokuTransactions.providerId, id) }))?.status, "succeeded");
  await assert.rejects(db.transaction(tx => applyEventFacts(tx, event, fact(link, "trs_" + randomUUID(), "100.00", { id_account: "acc_wrong" }))), /provider_scope_mismatch/);
  await assert.rejects(db.update(tokuLinks).set({ amount: "200.00" }).where(eq(tokuLinks.id, link.id)), (e: any) => /Immutable/.test(e.cause?.message));
  const report = await overview({});
  assert.ok(minor(report.gross) >= 10000n);
  assert.equal(report.approvalRate, 1);
  const csv = await exportCsv({});
  assert.ok(csv.includes("Referencia proveedor / Provider reference"));
  assert.equal(csv.includes(link.token), false);
  assert.equal(csv.includes("synthetic-api-key"), false);
});
test("only authenticated provider facts, not signed arbitrary body fields, establish settlement; intake persistence failure rejects acknowledgment", async () => {
  const link = await liveFixture();
  const id = "wheve_" + randomUUID(), transactionId = "trs_" + randomUUID();
  const forged = { id, event_type: "transaction.success", transaction: { id: transactionId, amount: "999999.00", quoteId: "victim" } };
  await ingestEvent(Buffer.from(JSON.stringify(forged)), sign(id));
  const authoritative = fact(link, transactionId).data;
  let lookups = 0;
  const api = new TokuAdapter(() => process.env, (async (url: any) => {
    lookups++;
    const data = String(url).endsWith("/fees") ? { transaction_id: transactionId, transaction_amount: "100.0000", fee_amount: "3", fees: [{ account_id: "acc_synthetic" }] } : authoritative;
    return new Response(JSON.stringify(data), { status: 200 });
  }) as typeof fetch);
  await processEvents(api);
  assert.equal(lookups, 2);
  assert.equal((await db.query.tokuTransactions.findFirst({ where: eq(tokuTransactions.providerId, transactionId) }))?.amount, "100.00");
  await db.execute(sql.raw(`CREATE FUNCTION synthetic_fail_toku_intake() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic persistence unavailable'; END $$;
    CREATE TRIGGER synthetic_fail BEFORE INSERT ON toku_events FOR EACH ROW EXECUTE FUNCTION synthetic_fail_toku_intake()`));
  const failId = "wheve_" + randomUUID();
  try {
    await assert.rejects(ingestEvent(Buffer.from(JSON.stringify({ id: failId, event_type: "invoice.paid" })), sign(failId)));
    assert.equal(await db.query.tokuEvents.findFirst({ where: eq(tokuEvents.eventId, failId) }), undefined);
  } finally { await db.execute(sql.raw("DROP TRIGGER synthetic_fail ON toku_events; DROP FUNCTION synthetic_fail_toku_intake()")); }
});
async function quotedFixture() {
  setup("live");
  let [q] = await db.insert(quotes).values({ userId: client.id, fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
    homeSize: "studio", serviceMode: "general_point_to_point", workflowMode: "dispatch", isPartial: false, contactEmail: client.email,
    moveDate: new Date(Date.now()+10*86400_000) }).returning();
  [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review", priceProposalVersion: 1,
    priceProposalAmount: "100.00", priceProposalCurrency: "MXN" }).where(eq(quotes.id,q.id)).returning();
  const context = await finalReviewContext(db,q), sentAt = new Date(Date.now()-3600_000), deadline = new Date(sentAt.getTime()+48*3600_000), start = new Date(Date.now()+10*86400_000);
  const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId:q.id,version:1,amount:"100.00",currency:"MXN",sentBy:admin.id,deadline,
    snapshot:{ quote:{contactEmail:client.email},fingerprints:context.fingerprints,paymentPolicy:COMMERCIAL_POLICY,agreedServiceStart:start.toISOString(),serviceTimezone:"America/Mexico_City",taxes:"13.79" },
    paymentRequest:{instructions:"Synthetic",amount:"100.00",currency:"MXN"} }).returning();
  await db.insert(quoteFinalOfferStates).values({quoteId:q.id,offerRevisionId:offer.id,acceptedAt:sentAt,deliveryState:"accepted",sendKey:randomUUID(),
    pdfEs:"synthetic",pdfEn:"synthetic",providerEvidence:{offerRevisionId:offer.id,recipient:client.email}});
  await db.insert(quoteCustomerDecisions).values([{quoteId:q.id,offerRevisionId:offer.id,decision:"offer_sent",actorId:admin.id},
    {quoteId:q.id,offerRevisionId:offer.id,decision:"accepted",actorId:client.id}]);
  await db.insert(quoteOfferPaymentWindows).values({quoteId:q.id,offerRevisionId:offer.id,sentAt,expiresAt:deadline,timezone:"America/Mexico_City",serviceStart:start,policy:COMMERCIAL_POLICY});
  await db.update(quotes).set({commercialStage:"sent",workflowStatus:"sent"}).where(eq(quotes.id,q.id));
  const link = await createLink(request({quoteId:q.id,offerRevisionId:offer.id}),admin.id);
  await db.update(tokuLinks).set({providerSessionId:"cs_"+randomUUID(),providerInvoiceId:"in_"+randomUUID(),providerCustomerId:"cus_"+randomUUID(),status:"open",
    providerUrl:"https://checkout.example.test/checkout"}).where(eq(tokuLinks.id,link.id));
  return {q,offer,link:(await db.query.tokuLinks.findFirst({where:eq(tokuLinks.id,link.id)}))!};
}
test("guarded sent recovery authenticates unknown transaction correlation and never settles from the request", async () => {
  const f = await quotedFixture(), foreign = await quotedFixture();
  const transactionId = "trs_" + randomUUID(), eventId = "wheve_" + randomUUID();
  const body = { id: eventId, event_type: "transaction.success", transaction: { id: transactionId } };
  await ingestEvent(Buffer.from(JSON.stringify(body)), sign(eventId));
  await db.update(tokuEvents).set({ state: "review", safeError: "synthetic_provider_timeout" }).where(eq(tokuEvents.eventId, eventId));
  let calls = 0;
  const authenticated = fact(f.link, transactionId).data;
  const api = new TokuAdapter(() => process.env, (async (url: any) => {
    calls++;
    return new Response(JSON.stringify(String(url).endsWith("/fees")
      ? { transaction_id: transactionId, transaction_amount: authenticated.transaction.amount, fee_amount: "3.00",
          fees: [{ account_id: f.link.accountId }] }
      : authenticated));
  }) as typeof fetch);
  await assert.rejects(requestSentTokuRecovery(f.q.id, transactionId, "Not a signed event", admin.id, api), /Stored signed event not found/);
  assert.equal(calls, 0, "manual transaction references never trigger settlement");
  await assert.rejects(requestSentTokuRecovery(foreign.q.id, eventId, "Wrong quote", admin.id, api), /does not belong/);
  const queued = await requestSentTokuRecovery(f.q.id, eventId, "Reviewed signed event after provider timeout", admin.id, api);
  assert.equal(queued.state, "pending");
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, f.q.id))).length, 0);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "sent");
  const unavailable = new TokuAdapter(() => process.env, (async () => { throw new Error("synthetic network failure"); }) as typeof fetch);
  await assert.rejects(requestSentTokuRecovery(f.q.id, eventId, "Provider remains unavailable", admin.id, unavailable), /Provider evidence unavailable/);
  await processEvents(api);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "confirmed");
  const projection = await getSentQuoteFollowup(f.q.id, admin.id);
  assert.equal(projection.toku.events.some(e => e.eventId === eventId && e.state === "processed"), true);
  assert.equal(projection.lastProviderEvidence?.type, "toku.webhook_receipt");
  assert.equal(JSON.stringify(projection.toku).includes("rawBody"), false);
});
test("exact current full quote payment confirms once; partial and superseded facts preserve funds without implicit confirmation", async () => {
  const full = await quotedFixture();
  const id = "trs_"+randomUUID(), event = {eventId:"wheve_"+randomUUID()};
  const persist = async (event: {eventId:string}) => { await ingestEvent(Buffer.from(JSON.stringify({id:event.eventId,event_type:"transaction.success",transaction:{id}})),sign(event.eventId)); };
  await persist(event);
  await db.transaction(tx=>applyEventFacts(tx,event,fact(full.link,id)));
  await db.transaction(tx=>applyEventFacts(tx,event,fact(full.link,id)));
  assert.equal((await db.query.quotes.findFirst({where:eq(quotes.id,full.q.id)}))?.commercialStage,"confirmed");
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId,full.q.id))).length,1);
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId,full.q.id))).length,1);
  const partial = await quotedFixture();
  const partialEvent={eventId:"wheve_"+randomUUID()}; await persist(partialEvent);
  await db.transaction(tx=>applyEventFacts(tx,partialEvent,fact(partial.link,"trs_"+randomUUID(),"50.00")));
  assert.equal((await db.query.quotes.findFirst({where:eq(quotes.id,partial.q.id)}))?.commercialStage,"sent");
  assert.equal((await db.query.tokuLinks.findFirst({where:eq(tokuLinks.id,partial.link.id)}))?.status,"partial");
  const stale = await quotedFixture();
  await db.update(quoteFinalOfferStates).set({supersededAt:new Date()}).where(eq(quoteFinalOfferStates.offerRevisionId,stale.offer.id));
  const staleEvent={eventId:"wheve_"+randomUUID()}; await persist(staleEvent);
  await db.transaction(tx=>applyEventFacts(tx,staleEvent,fact(stale.link,"trs_"+randomUUID())));
  assert.equal((await db.query.quotes.findFirst({where:eq(quotes.id,stale.q.id)}))?.commercialStage,"sent");
  const receipts = await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId,stale.q.id));
  assert.ok(receipts[0].exception);
  assert.equal(receipts[0].status,"reconciliation");
});
test("refund requests are concurrency-safe, permissioned and ambiguous acceptance never retries", async () => {
  const link = await liveFixture();
  const tId = "trs_" + randomUUID();
  await db.transaction(tx => applyEventFacts(tx, { eventId: "wheve_" + randomUUID() }, fact(link, tId)));
  const t = (await db.query.tokuTransactions.findFirst({ where: eq(tokuTransactions.providerId, tId) }))!;
  const body = { key: randomUUID(), amount: "75.00", reason: "Synthetic refund", confirmed: true };
  await assert.rejects(requestRefund(t.id, body, sales.id), /super-admin/);
  const results = await Promise.allSettled([requestRefund(t.id, body, admin.id), requestRefund(t.id, { ...body, key: randomUUID() }, admin.id)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  const refund = (results.find(r => r.status === "fulfilled") as PromiseFulfilledResult<any>).value;
  const op = (await db.query.tokuOperations.findFirst({ where: eq(tokuOperations.refundId, refund.id) }))!;
  await approveOperation(op.id, admin.id, op.payloadHash, "Synthetic outbound approval");
  let calls = 0;
  const api = new TokuAdapter(() => process.env, (async () => { calls++; throw new Error("Synthetic timeout"); }) as typeof fetch);
  assert.equal((await deliverOperation(op.id, api)).state, "review");
  assert.equal((await deliverOperation(op.id, api)).state, "blocked");
  assert.equal(calls, 1);
  assert.equal((await db.query.tokuRefunds.findFirst({ where: eq(tokuRefunds.id, refund.id) }))?.status, "ambiguous");
});
test("approved create uses documented Mexico body/headers once; execution-time migration and changed payload configuration block outbound", async () => {
  setup("live");
  const link=await createLink(request(),admin.id);
  const op=(await db.query.tokuOperations.findFirst({where:eq(tokuOperations.linkId,link.id)}))!;
  await approveOperation(op.id,admin.id,op.payloadHash,"Synthetic exact-payload release");
  let sent:any, calls=0;
  const api=new TokuAdapter(()=>process.env,(async(url:any,init:any)=>{
    calls++;sent=JSON.parse(init.body);
    assert.equal(String(url),"https://api.trytoku.com/mx/checkout-sessions");
    assert.equal(init.headers["x-api-version"],"2026-10-08");
    assert.equal(init.headers["x-api-key"],"synthetic-api-key");
    assert.equal(sent.mode,"PAYMENT");assert.equal(sent.billing_data.amount,100);
    assert.equal(sent.invoice_data.currency_code,"MXN");assert.equal(sent.allow_partial_payment,false);
    assert.equal(sent.skip_message_trigger,true);assert.deepEqual(sent.allowed_payment_options,["card","transfer_mx","cash_mx"]);
    return new Response(JSON.stringify({id_checkout_session:"cs_"+randomUUID(),state:"OPEN",unique_external_id:"ruku:"+link.id,
      url:"https://checkout.example.test/checkout",billing_data:{id_account:"acc_synthetic",id_customer:"cus_"+randomUUID(),ids_invoice:["in_"+randomUUID()]}}));
  }) as typeof fetch);
  process.env.MIGRATION_MODE="true";
  assert.equal((await deliverOperation(op.id,api)).state,"blocked");
  process.env.MIGRATION_MODE="false";
  assert.equal((await deliverOperation(op.id,api)).state,"accepted");
  assert.equal((await deliverOperation(op.id,api)).state,"blocked");
  assert.equal(calls,1);
  const another=await createLink(request(),admin.id), op2=(await db.query.tokuOperations.findFirst({where:eq(tokuOperations.linkId,another.id)}))!;
  await approveOperation(op2.id,admin.id,op2.payloadHash,"Synthetic reviewed request");
  process.env.TOKU_FLOW_NAME="changed-after-approval";
  assert.equal((await deliverOperation(op2.id,api)).state,"review");
  assert.equal(calls,1);
  setup("live");
  assert.throws(()=>issueCfdi(),/cfdi_pending_facturama_setup/);
  await assert.rejects(api.call("/billing-documents","POST",{}),/unsupported_endpoint/);
});
test("reconciliation persists pages and discrepancies without signed events or financial mutations",async()=>{
  setup("live");
  const before=(await db.select().from(tokuTransactions)).length;
  let calls=0;
  const api=new TokuAdapter(()=>process.env,(async(url:any)=>{
    calls++;
    return new Response(JSON.stringify(String(url).includes("/transactions")?
      {items:[{id:"trs_missing_webhook",amount:"45.00",currency:"MXN",status:"SUCCESS",type:"PAYMENT"}],total_results:1}:
      {items:[{id:"in_missing_webhook",general_status:"paid"}],next_cursor:null}));
  }) as typeof fetch);
  assert.equal((await reconcile(api)).discrepancies,2);
  assert.equal(calls,2);
  assert.equal((await db.select().from(tokuTransactions)).length,before);
  assert.ok(await db.query.tokuReconciliation.findFirst({where:eq(tokuReconciliation.key,"missing-webhook:transactions:trs_missing_webhook")}));
});
test("API recovery fails closed before an approved evidence guard exists, without calling Toku or fabricating events",async()=>{
  setup("live");
  assert.equal(await apiRecoveryReady(),false);
  let calls=0;
  const api=new TokuAdapter(()=>process.env,(async()=>{calls++;throw new Error("must not call");}) as typeof fetch);
  const before=(await db.select().from(tokuEvents)).length;
  await assert.rejects(recoverTransaction("trs_unapproved",api),/recovery_setup_required/);
  assert.equal(calls,0);
  assert.equal((await db.select().from(tokuEvents)).length,before);
});
test("approved recovery guard installs atomically and repeatably without replacing existing finance safeguards",async()=>{
  const migration=await readFile("migrations/0089_toku_api_recovery_guard.sql","utf8");
  const before=await db.execute(sql`select pg_get_functiondef('public.guard_quote_receipt()'::regprocedure) as body`);
  const original=String(before.rows[0].body);
  await assert.rejects(db.transaction(async tx=>{
    await tx.execute(sql.raw(original.replace("AND NEW.evidence_reference='toku_event:'||e.event_id)","AND false)")));
    await tx.execute(sql.raw(migration));
  }),/Unrecognized provider receipt guard/);
  assert.equal(await apiRecoveryReady(),false);
  await db.execute(sql.raw(migration));
  assert.equal(await apiRecoveryReady(),true);
  const installed=await db.execute(sql`select pg_get_functiondef('public.guard_quote_receipt()'::regprocedure) as body`);
  assert.match(String(installed.rows[0].body),/quote_historical_payment_terms/);
  assert.match(String(installed.rows[0].body),/Verified receipt is immutable/);
  assert.match(String(installed.rows[0].body),/Finance verification requires separate active authority/);
  assert.match(String(installed.rows[0].body),/toku_event:/);
  await db.execute(sql.raw(migration));
  assert.equal(await apiRecoveryReady(),true);
  await db.execute(sql`alter table public.toku_reconciliation disable trigger toku_api_recovery_immutable`);
  assert.equal(await apiRecoveryReady(),false);
  await db.execute(sql`alter table public.toku_reconciliation enable trigger toku_api_recovery_immutable`);
  await db.execute(sql`alter table public.quote_payment_receipts disable trigger quote_receipt_guard`);
  assert.equal(await apiRecoveryReady(),false);
  await db.execute(sql`alter table public.quote_payment_receipts enable trigger quote_receipt_guard`);
});
function recoveryApi(link:any,providerId:string,options:{transaction?:any;customer?:string;fee?:any}={}) {
  const detail=fact(link,providerId,"100.00",options.transaction).data;
  if(options.customer)detail.customer.id=options.customer;
  const fee={transaction_id:providerId,transaction_amount:detail.transaction.amount,fee_amount:"3.00",
    fees:[{account_id:detail.transaction.id_account}],...options.fee};
  let calls=0;
  const api=new TokuAdapter(()=>process.env,(async(url:any)=>{
    calls++;
    if(String(url).endsWith("/fees"))return new Response(JSON.stringify(fee));
    assert.equal(new URL(String(url)).pathname,"/transactions/"+providerId);
    return new Response(JSON.stringify(detail));
  }) as typeof fetch);
  return {api,get calls(){return calls;}};
}
test("authenticated API recovery confirms one matching quote and preserves truthful, immutable provenance through concurrent retries and a later webhook",async()=>{
  const f=await quotedFixture(),id="trs_"+randomUUID();
  delete process.env.TOKU_ORGANIZATION_ID;
  const transport=recoveryApi(f.link,id);
  const before=(await db.select().from(tokuEvents)).length;
  const results=await Promise.all([recoverTransaction(id,transport.api),recoverTransaction(id,transport.api)]);
  assert.deepEqual(results.map(r=>r.state).sort(),["already_recorded","recovered"]);
  assert.equal((await db.query.quotes.findFirst({where:eq(quotes.id,f.q.id)}))?.commercialStage,"confirmed");
  const receipts=await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId,f.q.id));
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].status,"verified");
  assert.equal(receipts[0].evidenceReference,"toku_api_recovery:"+id);
  assert.equal(receipts[0].transactionFee,"3.00");
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId,f.q.id))).length,1);
  assert.equal((await db.select().from(tokuEvents)).length,before,"API recovery never fabricates webhook evidence");
  const key="api_recovery:"+id;
  const evidence=await db.query.tokuReconciliation.findFirst({where:eq(tokuReconciliation.key,key)});
  assert.equal(evidence?.state,"recovered");
  const rejectedBy=(pattern:RegExp)=>(error:any)=>pattern.test(String(error.cause?.message||error.message));
  await assert.rejects(db.update(tokuReconciliation).set({checkpoint:{amount:"1.00"}}).where(eq(tokuReconciliation.key,key)),rejectedBy(/immutable/));
  await assert.rejects(db.update(tokuReconciliation).set({state:"verifying"}).where(eq(tokuReconciliation.key,key)),rejectedBy(/immutable/));
  await assert.rejects(db.delete(tokuReconciliation).where(eq(tokuReconciliation.key,key)),rejectedBy(/cannot be deleted/));
  const eventId="wheve_"+randomUUID();
  await ingestEvent(Buffer.from(JSON.stringify({id:eventId,event_type:"transaction.success",transaction:{id}})),sign(eventId));
  const webhookFacts=await fetchEventFacts({event_type:"transaction.success",transaction:{id}},transport.api);
  await db.transaction(tx=>applyEventFacts(tx,{eventId},webhookFacts));
  assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId,f.q.id))).length,1);
  assert.equal((await db.query.tokuTransactions.findFirst({where:eq(tokuTransactions.providerId,id)}))?.eventId,key);
  const [{count}]= (await db.execute(sql`select count(*)::int as count from quote_finance_events where quote_id=${f.q.id} and type='toku.api_recovery_receipt'`)).rows;
  assert.equal(count,1);
});
test("API recovery rejects mismatched account, customer, session, currency, transaction identity and fees without recording money",async()=>{
  const cases=[
    {transaction:{id_account:"acc_foreign"}},
    {customer:"cus_foreign"},
    {transaction:{id_checkout_session:"cs_foreign"}},
    {transaction:{currency:"USD"}},
    {transaction:{id:"trs_foreign"}},
    {fee:{transaction_id:"trs_foreign"}},
    {fee:{fees:[{account_id:"acc_foreign"}]}},
    {fee:{transaction_amount:"99.00"}},
    {transaction:{type:"CHARGEBACK"}},
  ];
  for(const options of cases){
    const f=await quotedFixture(),id="trs_"+randomUUID();
    const api=recoveryApi(f.link,id,options).api;
    await assert.rejects(recoverTransaction(id,api));
    assert.equal(await db.query.tokuTransactions.findFirst({where:eq(tokuTransactions.providerId,id)}),undefined);
    assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId,f.q.id))).length,0);
    assert.equal((await db.query.quotes.findFirst({where:eq(quotes.id,f.q.id)}))?.commercialStage,"sent");
  }
});
test("database guard independently rejects fabricated or mismatched API-recovery receipt evidence",async()=>{
  const f=await quotedFixture(),providerId="trs_"+randomUUID(),key="api_recovery:"+providerId;
  const effectiveAt=new Date(Date.now()-5000);
  const checkpoint={providerId,accountId:f.link.accountId,customerId:f.link.providerCustomerId,
    sessionId:f.link.providerSessionId,amount:"100.00",currency:"MXN",fee:"3.00",
    effectiveAt:effectiveAt.toISOString(),fingerprint:"synthetic-evidence"};
  for(const scenario of ["no_context","account","customer","session","fee","time","source"]){
    await assert.rejects(db.transaction(async tx=>{
      await tx.insert(tokuTransactions).values({
        providerId,linkId:f.link.id,eventId:key,customerId:f.link.providerCustomerId!,
        accountId:f.link.accountId!,amount:"100.00",currency:"MXN",method:"card",status:"succeeded",effectiveAt,dryRun:false,
      });
      await tx.insert(tokuReconciliation).values({key,resource:"transaction_recovery",providerId,state:"verifying",
        detail:"Synthetic database rejection test",checkpoint:{...checkpoint,
          ...(scenario==="account"?{accountId:"acc_wrong"}:{}),
          ...(scenario==="customer"?{customerId:"cus_wrong"}:{}),
          ...(scenario==="session"?{sessionId:"cs_wrong"}:{}),
          ...(scenario==="fee"?{fee:"1.00"}:{}),
          ...(scenario==="time"?{effectiveAt:new Date(Date.now()-60_000).toISOString()}:{}),
        }});
      if(scenario!=="no_context")await tx.execute(sql`select set_config('app.toku_verified_event',${key},true)`);
      await tx.insert(quotePaymentReceipts).values({
        key:"toku:"+providerId,quoteId:f.q.id,offerRevisionId:f.offer.id,
        source:scenario==="source"?"bank_transfer":"toku_provider",amount:"100.00",currency:"MXN",
        reference:"toku:"+providerId,evidenceReference:"toku_api_recovery:"+providerId,effectiveAt,
        transactionFee:"3.00",feeEvidence:"toku_authenticated_fees:"+providerId+":"+key,
        actorId:admin.id,status:"verified",verifiedBy:admin.id,verifiedAt:new Date(),fingerprint:"synthetic",
      });
    }),(error:any)=>String(error.cause?.message||error.message).includes("Toku receipts require authenticated"),scenario);
    assert.equal(await db.query.tokuTransactions.findFirst({where:eq(tokuTransactions.providerId,providerId)}),undefined);
  }
});
test("API recovery rechecks activation after provider lookups and records no money if the gate closes",async()=>{
  const f=await quotedFixture(),id="trs_"+randomUUID();
  const api=new TokuAdapter(()=>process.env,(async(url:any)=>{
    if(String(url).endsWith("/fees")){
      process.env.MIGRATION_MODE="true";
      return new Response(JSON.stringify({transaction_id:id,transaction_amount:"100.00",fee_amount:"3.00",
        fees:[{account_id:f.link.accountId}]}));
    }
    return new Response(JSON.stringify(fact(f.link,id).data));
  }) as typeof fetch);
  await assert.rejects(recoverTransaction(id,api),/outbound_blocked/);
  assert.equal(await db.query.tokuTransactions.findFirst({where:eq(tokuTransactions.providerId,id)}),undefined);
  setup("live");
});
test("partial, excess, late and superseded API-recovered funds remain in reconciliation, not verified payments",async()=>{
  for(const scenario of ["partial","excess","late","superseded"]){
    const f=await quotedFixture(),id="trs_"+randomUUID();
    if(scenario==="superseded")await db.update(quoteFinalOfferStates).set({supersededAt:new Date()}).where(eq(quoteFinalOfferStates.offerRevisionId,f.offer.id));
    const transaction=scenario==="partial"?{amount:"50.00"}:scenario==="excess"?{amount:"125.00"}:
      scenario==="late"?{transaction_date:new Date(Date.now()-7200_000).toISOString()}:{};
    assert.equal((await recoverTransaction(id,recoveryApi(f.link,id,{transaction}).api)).state,"recovered");
    const receipt=await db.query.quotePaymentReceipts.findFirst({where:eq(quotePaymentReceipts.quoteId,f.q.id)});
    assert.equal(receipt?.status,"reconciliation",scenario);
    assert.ok(receipt?.exception);
    assert.equal((await db.query.quotes.findFirst({where:eq(quotes.id,f.q.id)}))?.commercialStage,"sent");
  }
});
test("scheduled reconciliation recovers missed payment from detail and fees, never from a paid invoice or tampered list amount",async()=>{
  const f=await quotedFixture(),id="trs_"+randomUUID();
  const api=new TokuAdapter(()=>process.env,(async(url:any,init:any)=>{
    const path=new URL(String(url)).pathname;
    if(path==="/transactions")return new Response(JSON.stringify({
      items:[{id,status:"SUCCESS",type:"PAYMENT",amount:"1.00",currency:"MXN"}],total_results:1}));
    if(path==="/invoices")return new Response(JSON.stringify({items:[{id:"in_list_only",is_paid:true}],next_cursor:null}));
    // Independently authenticated lookup response, not values from the list.
    if(path==="/transactions/"+id)return new Response(JSON.stringify(fact(f.link,id).data));
    if(path==="/transactions/"+id+"/fees")return new Response(JSON.stringify({transaction_id:id,transaction_amount:"100.00",fee_amount:"3.00",fees:[{account_id:f.link.accountId}]}));
    return new Response("{}",{status:404});
  }) as typeof fetch);
  const result=await reconcile(api);
  assert.equal(result.recovered,1);
  assert.equal((await db.query.quotes.findFirst({where:eq(quotes.id,f.q.id)}))?.commercialStage,"confirmed");
  assert.equal((await db.query.quotePaymentReceipts.findFirst({where:eq(quotePaymentReceipts.quoteId,f.q.id)}))?.amount,"100.00");
  assert.equal((await db.query.tokuReconciliation.findFirst({where:eq(tokuReconciliation.key,"missing-webhook:invoices:in_list_only")}))?.state,"provider_replay_required");
  assert.equal(await db.query.tokuTransactions.findFirst({where:eq(tokuTransactions.providerId,"in_list_only")}),undefined);
});
test("linked Toku refund reserves upstream policy budget and only verified reversal settles both ledgers",async()=>{
  const f=await quotedFixture(),id="trs_"+randomUUID(),event={eventId:"wheve_"+randomUUID()};
  await ingestEvent(Buffer.from(JSON.stringify({id:event.eventId,event_type:"transaction.success",transaction:{id}})),sign(event.eventId));
  await db.transaction(tx=>applyEventFacts(tx,event,fact(f.link,id)));
  const cancellation:any=await financeCommand(f.q.id,{action:"cancel",reasonCode:"customer_requested",reason:"Synthetic cancellation",initiator:"customer",evidenceReference:"synthetic-request"},admin.id);
  await financeCommand(f.q.id,{action:"approve_cancel",cancellationId:cancellation.id,reason:"Synthetic policy approval"},admin.id);
  const transaction=(await db.query.tokuTransactions.findFirst({where:eq(tokuTransactions.providerId,id)}))!;
  const refund=await requestRefund(transaction.id,{key:randomUUID(),amount:"50.00",reason:"Synthetic partial policy refund",confirmed:true,policyApprovalId:cancellation.id},admin.id);
  await assert.rejects(financeCommand(f.q.id,{action:"refund",key:randomUUID(),cancellationId:cancellation.id,amount:"50.00"},admin.id));
  const op=(await db.query.tokuOperations.findFirst({where:eq(tokuOperations.refundId,refund.id)}))!;
  await approveOperation(op.id,admin.id,op.payloadHash,"Synthetic refund outbound authorization");
  const reversalId="trs_"+randomUUID();
  const api=new TokuAdapter(()=>process.env,(async()=>new Response(JSON.stringify({id:reversalId,success:true,error:null}))) as typeof fetch);
  assert.equal((await deliverOperation(op.id,api)).state,"accepted");
  assert.equal((await db.query.tokuRefunds.findFirst({where:eq(tokuRefunds.id,refund.id)}))?.status,"pending");
  const reversedEvent={eventId:"wheve_"+randomUUID()};
  await ingestEvent(Buffer.from(JSON.stringify({id:reversedEvent.eventId,event_type:"transaction.refund",transaction:{id:reversalId}})),sign(reversedEvent.eventId));
  await db.transaction(tx=>applyEventFacts(tx,reversedEvent,fact(f.link,reversalId,"50.00",{type:"REVERSED",additional_data:{transaction:{id}}})));
  assert.equal((await db.query.tokuRefunds.findFirst({where:eq(tokuRefunds.id,refund.id)}))?.status,"successful");
  const projected=await db.execute(sql`select status from quote_refunds where key=${"toku:"+refund.id}`);
  assert.equal(projected.rows[0].status,"succeeded");
});
test("late additional funds block Toku refund requests, approvals and last-moment dispatch without losing receipts", async () => {
  const f=await quotedFixture(), id="trs_"+randomUUID(), eventId="wheve_"+randomUUID();
  await ingestEvent(Buffer.from(JSON.stringify({id:eventId,event_type:"transaction.success",transaction:{id}})),sign(eventId));
  await db.transaction(tx=>applyEventFacts(tx,{eventId},fact(f.link,id)));
  const charge:any=await additionalChargeCommand(f.q.id,{action:"create",key:randomUUID(),offerRevisionId:f.link.offerRevisionId,
    amount:"10.00",currency:"MXN",concept:"Synthetic supplemental packing",paymentInstructions:"Synthetic bank instructions",
    expiresAt:new Date(Date.now()+86400_000).toISOString()},admin.id);
  const c:any=await financeCommand(f.q.id,{action:"cancel",reasonCode:"customer_requested",reason:"Synthetic request",
    initiator:"customer",evidenceReference:"Synthetic customer evidence"},admin.id);
  await financeCommand(f.q.id,{action:"approve_cancel",cancellationId:c.id,reason:"Synthetic approval"},admin.id);
  const original=(await db.query.tokuTransactions.findFirst({where:eq(tokuTransactions.providerId,id)}))!;
  const request=()=>requestRefund(original.id,{key:randomUUID(),amount:"10.00",reason:"Synthetic partial refund",confirmed:true,policyApprovalId:c.id},admin.id);
  const [first,second]=await Promise.all([request(),request()]);
  const op1=(await db.query.tokuOperations.findFirst({where:eq(tokuOperations.refundId,first.id)}))!;
  const op2=(await db.query.tokuOperations.findFirst({where:eq(tokuOperations.refundId,second.id)}))!;
  await approveOperation(op1.id,admin.id,op1.payloadHash,"Synthetic outbound approval");
  const receipt:any=await additionalChargeCommand(f.q.id,{action:"receipt",key:randomUUID(),chargeId:charge.id,amount:"10.00",currency:"MXN",
    reference:randomUUID(),evidenceReference:"Synthetic late incoming evidence",effectiveAt:new Date().toISOString()},admin.id);
  assert.equal(receipt.status,"awaiting_validation");
  await assert.rejects(request(),/additional_funds_require_finance_review/);
  await assert.rejects(approveOperation(op2.id,admin.id,op2.payloadHash,"Synthetic approval"),/additional_funds_require_finance_review/);
  let outbound=0;
  const api=new TokuAdapter(()=>process.env,(async()=>{outbound++;throw new Error("must never send");}) as typeof fetch);
  assert.equal((await deliverOperation(op1.id,api)).state,"review");
  assert.equal(outbound,0);
  assert.equal((await db.query.tokuRefunds.findFirst({where:eq(tokuRefunds.id,first.id)}))?.status,"requested");
});

test("access/completed/void events never establish paid; actual receipts survive expiry and document snapshots cannot be rewritten",async()=>{
  const link=await liveFixture(),event={eventId:"wheve_"+randomUUID()};
  const session={id_checkout_session:link.providerSessionId,external_id:link.id,billing_data:{id_account:link.accountId,id_customer:link.providerCustomerId},state:"COMPLETED"};
  await db.transaction(tx=>applyEventFacts(tx,event,{kind:"session",data:session}));
  assert.equal((await db.query.tokuLinks.findFirst({where:eq(tokuLinks.id,link.id)}))?.status,"completed");
  const before=(await db.select().from(tokuTransactions)).length;
  const invoice={id:link.providerInvoiceId,account:link.accountId,customer:link.providerCustomerId,invoice_external_id:"ruku:"+link.id,is_paid:true,is_void:false};
  await db.transaction(tx=>applyEventFacts(tx,event,{kind:"invoice",data:invoice}));
  assert.equal((await db.select().from(tokuTransactions)).length,before);
  await db.transaction(tx=>applyEventFacts(tx,event,fact(link,"trs_"+randomUUID())));
  await db.transaction(tx=>applyEventFacts(tx,event,{kind:"session",data:{...session,state:"EXPIRED"}}));
  await db.transaction(tx=>applyEventFacts(tx,event,{kind:"invoice",data:{...invoice,is_void:true}}));
  assert.equal((await db.query.tokuLinks.findFirst({where:eq(tokuLinks.id,link.id)}))?.status,"paid");
  const document={id_billing_document:"bill_"+randomUUID(),id_account:link.accountId,id_customer:link.providerCustomerId,id_invoice:link.providerInvoiceId,
    type:"INVOICE",status:"ISSUED",tax_id:"XAXX010101000",tax_regime:"616",tax_zip_code:"06000",pdf_url:"https://evil.example/document.pdf",xml_url:"javascript:bad()"};
  await db.transaction(tx=>applyEventFacts(tx,event,{kind:"document",data:document}));
  const doc=(await db.query.tokuBillingDocuments.findFirst({where:eq(tokuBillingDocuments.providerId,document.id_billing_document)}))!;
  assert.equal(doc.pdfUrl,null);assert.equal(doc.xmlUrl,null);assert.equal((doc.fiscalSnapshot as any).rfc,"XAXX010101000");
  await assert.rejects(db.update(tokuBillingDocuments).set({fiscalSnapshot:{}}).where(eq(tokuBillingDocuments.id,doc.id)));
});
test("chargebacks and restorations remain separate money and reduce refundable balance without deleting gross receipts",async()=>{
  const link=await liveFixture(),id="trs_"+randomUUID();
  await db.transaction(tx=>applyEventFacts(tx,{eventId:"wheve_"+randomUUID()},fact(link,id)));
  const cbId="trs_"+randomUUID();
  await db.transaction(tx=>applyEventFacts(tx,{eventId:"wheve_"+randomUUID()},fact(link,cbId,"100.00",{type:"CHARGEBACK",additional_data:{transaction:{id}}})));
  const t=(await db.query.tokuTransactions.findFirst({where:eq(tokuTransactions.providerId,id)}))!;
  await assert.rejects(requestRefund(t.id,{key:randomUUID(),amount:"1.00",reason:"Should be blocked",confirmed:true},admin.id),/refund_limit/);
  await db.transaction(tx=>applyEventFacts(tx,{eventId:"wheve_"+randomUUID()},fact(link,"trs_"+randomUUID(),"100.00",{type:"CHARGEBACK_REVERSAL",additional_data:{transaction:{id:cbId}}})));
  assert.equal((await db.query.tokuTransactions.findFirst({where:eq(tokuTransactions.providerId,id)}))?.status,"succeeded");
  const report=await overview({});
  assert.ok(minor(report.chargebacks)>=10000n);
  assert.ok(minor(report.chargebackReversals)>=10000n);
});
test("expiration cannot hide settled/completed links, including payment-versus-expiration races and delayed provider expiry",async()=>{
  const paid=await liveFixture(),event={eventId:"wheve_"+randomUUID()};
  await db.transaction(tx=>applyEventFacts(tx,event,fact(paid,"trs_"+randomUUID())));
  const before=await overview({});
  await assert.rejects(linkAction(paid.id,"expire",randomUUID(),admin.id),/link_not_expirable/);
  assert.equal((await publicLink(paid.token)).result.status,"paid");
  assert.equal((await overview({})).paidLinks,before.paidLinks);
  assert.equal((await db.select().from(tokuOperations).where(and(eq(tokuOperations.linkId,paid.id),eq(tokuOperations.kind,"expire")))).length,0);
  await assert.rejects(db.update(tokuLinks).set({status:"expired"}).where(eq(tokuLinks.id,paid.id)));
  const completed=await liveFixture();
  await db.update(tokuLinks).set({status:"completed"}).where(eq(tokuLinks.id,completed.id));
  await assert.rejects(linkAction(completed.id,"expire",randomUUID(),admin.id),/link_not_expirable/);
  const partial=await liveFixture();
  await db.transaction(tx=>applyEventFacts(tx,event,fact(partial,"trs_"+randomUUID(),"50.00")));
  await assert.rejects(linkAction(partial.id,"expire",randomUUID(),admin.id),/link_not_expirable/);
  for(let i=0;i<4;i++){
    const link=await liveFixture();
    const outcomes=await Promise.allSettled([
      linkAction(link.id,"expire",randomUUID(),admin.id),
      db.transaction(tx=>applyEventFacts(tx,{eventId:"wheve_"+randomUUID()},fact(link,"trs_"+randomUUID()))),
    ]);
    assert.equal(outcomes[1].status,"fulfilled");
    assert.equal((await db.query.tokuLinks.findFirst({where:eq(tokuLinks.id,link.id)}))?.status,"paid");
    assert.equal((await publicLink(link.token)).result.status,"paid");
  }
  // The remote expiry response arrives after receipt verification: it must not
  // overwrite the now-paid local link.
  const delayed=await liveFixture();
  await linkAction(delayed.id,"expire",randomUUID(),admin.id);
  const op=(await db.query.tokuOperations.findFirst({where:and(eq(tokuOperations.linkId,delayed.id),eq(tokuOperations.kind,"expire"))}))!;
  await approveOperation(op.id,admin.id,op.payloadHash,"Synthetic expire authorization");
  const api=new TokuAdapter(()=>process.env,(async()=>{
    await db.transaction(tx=>applyEventFacts(tx,{eventId:"wheve_"+randomUUID()},fact(delayed,"trs_"+randomUUID())));
    return new Response(null,{status:204});
  }) as typeof fetch);
  assert.equal((await deliverOperation(op.id,api)).state,"accepted");
  assert.equal((await publicLink(delayed.token)).result.status,"paid");
});
test("payment module authorization is independent of quote ownership, mutations enforce CSRF, public DTOs never expose secrets", async () => {
  setup("migration");
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-synthetic-user"); next(); });
  app.use("/api", registerTokuRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + (server.address() as any).port;
  try {
    assert.equal((await fetch(base + "/api/admin/toku/config")).status, 401);
    for (const actor of [client, sales]) assert.equal((await fetch(base + "/api/admin/toku/config", { headers: { "x-synthetic-user": actor.id } })).status, 403);
    assert.equal((await fetch(base + "/api/admin/toku/config", { headers: { "x-synthetic-user": admin.id } })).status, 200);
    assert.equal((await fetch(base + "/api/admin/toku/links", { method: "POST", headers: { "x-synthetic-user": admin.id, "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify(request()) })).status, 403);
    const created = await fetch(base + "/api/admin/toku/links", { method: "POST", headers: { "x-synthetic-user": admin.id, "content-type": "application/json", origin: base }, body: JSON.stringify(request()) });
    assert.equal(created.status, 201);
    const data = await created.json();
    assert.equal("token" in data, false); assert.equal("fiscal" in data, false);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
