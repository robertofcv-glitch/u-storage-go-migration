import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { PDFParse } from "pdf-parse";
import { emailDeliveryInventory, EMAIL_DELIVERY_PATHS, EMAIL_CATALOG_DEFAULT_KEYS } from "@shared/emailDeliveryInventory";
import { emailDeliveryReadiness } from "@shared/emailDeliveryReadiness";
import type { MailboxStatus } from "@shared/emailInbox";
import { getEmailDeliveryInventory } from "./emailDeliveryInventory";
import { spanishLegacyPdfScope } from "./legacyPdfLanguage";
import { generateQuotePdf } from "../pdfService";
import { db, pool } from "../db";
import { renderPreQuoteReceipt } from "./preQuoteNotifications";
import { preQuoteTemplates } from "@shared/preQuoteCommunications";

after(() => pool.end());

test("stable path identities distinguish executable paths, blocked legacy helpers and provider authentication", async () => {
  assert.equal(new Set(EMAIL_DELIVERY_PATHS.map(p => p.id)).size, EMAIL_DELIVERY_PATHS.length);
  for (const path of EMAIL_DELIVERY_PATHS) {
    for (const field of ["purpose", "audience", "action", "identity", "sender", "contentSource",
      "editability", "reachability", "language", "evidenceSource"] as const) assert.ok(path[field], `${path.id}.${field}`);
    for (const file of path.sourceRefs) {
      assert.ok((await readFile(file, "utf8")).length);
    }
  }
  const byId = Object.fromEntries(EMAIL_DELIVERY_PATHS.map(p => [p.id, p]));
  assert.equal(byId["legacy.welcome"].reachability, "guarded-legacy");
  assert.equal(byId["legacy.bid-invitation"].reachability, "guarded-legacy");
  assert.equal(byId["legacy.admin-denied"].reachability, "no-caller");
  assert.equal(byId["auth.clerk.sign-in-code"].language, "provider-owned");
  assert.equal(byId["auth.clerk.password-recovery"].dispatcher, null);
  assert.equal(byId["inbox.human"].language, "human-verbatim");
  assert.equal(byId["admin.invitation-only"].sender, "invitation-only-binding");
  assert.equal(byId["quote.payment-followup"].dispatcher, "dispatchSentReminder");
  // Tie the audit to actual reachability guards rather than import names.
  const auth = await readFile("server/clerkAuth.ts", "utf8");
  assert.match(auth, /app\.all\(path,[\s\S]*?status\(410\)/);
  const routes = await readFile("server/routes.ts", "utf8");
  assert.match(routes, /Historical bidding is read-only/);
  assert.match(routes, /email-delivery-inventory", requireAdmin, requirePlatformPermission\("module:communications"\)/);
});

test("custom definitions and enabled triggers never imply executable automation or change stored records", () => {
  const templates = [{ id: "custom-id", templateKey: "owner-custom", isActive: true, sendMode: "automated",
    triggerId: "trigger-id", channel: "email", spanishReady: false }];
  const triggers = [{ id: "trigger-id", eventKey: "payment.received", templateId: "custom-id", isEnabled: true,
    channel: "email", delayMinutes: 60 }];
  const before = JSON.stringify([templates, triggers]);
  const result = emailDeliveryInventory(templates, triggers);
  assert.equal(result.catalog[0].id, "catalog:custom-id");
  assert.equal(result.catalog[0].deliveryPathId, "catalog.manual");
  assert.equal(result.catalog[0].automaticDispatcher, null);
  assert.equal(result.catalog[0].spanishReady, false);
  assert.equal(result.triggers[0].executable, false);
  assert.equal(result.triggers[0].dispatcher, null);
  assert.ok(result.defaults.every(d => !d.stored));
  assert.equal(emailDeliveryInventory([{ ...templates[0], channel: "whatsapp" }], []).catalog[0].deliveryPathId, null);
  assert.equal(JSON.stringify([templates, triggers]), before);
});

const mailbox = {
  storeReady: true, sendReady: true, readReady: true, identityVerified: true,
  configured: true, generalReleaseApproved: true, controlledRecipient: null, roundTripVerified: true,
  transactionalPolicy: "allow", reason: "configured_unverified_delivery",
  connectionId: "PRIVATE-CONNECTION", labelId: "PRIVATE-LABEL",
} as MailboxStatus;
const readiness = (m: MailboxStatus | undefined, environment = "development", migrationBlocked = false) =>
  emailDeliveryReadiness({ mailbox: m, environment, migrationBlocked, providerActivationAllowed: true,
    binding: environment === "production" ? "production-local" : "development-local", invitationOnlyConfigured: true });

test("readiness cannot infer production, binding health, worker eligibility, receipt or rendering from local controls", () => {
  const preview = readiness(mailbox);
  assert.equal(preview.gates.storage.state, "configured");
  assert.equal(preview.gates.transactionalRelease.state, "configured");
  assert.equal(preview.production.state, "unknown");
  for (const key of ["binding", "workerEligibility", "providerAcceptance", "externalReceipt", "visualRendering"] as const)
    assert.equal(preview.gates[key].state, "unknown");
  assert.equal(readiness(mailbox, "production").production.state, "observed_here");
  assert.equal(readiness(mailbox, "production", true).gates.transactionalRelease.state, "blocked");
  assert.equal(readiness({ ...mailbox, controlledRecipient: "PRIVATE-RECIPIENT" }).gates.transactionalRelease.state, "blocked");
  assert.equal(readiness({ ...mailbox, transactionalPolicy: "pause" }).gates.transactionalRelease.state, "blocked");
  assert.equal(readiness(undefined).gates.sendAuthorization.state, "unknown");
  const outage = readiness({ ...mailbox, storeReady: false, reason: "shared_store_unavailable" });
  assert.equal(outage.gates.storage.state, "unknown");
  assert.equal(outage.gates.mailboxIdentity.state, "unknown");
  assert.equal(outage.controlledTestOnly, null);
  const serialized = JSON.stringify(preview);
  assert.doesNotMatch(serialized, /PRIVATE-CONNECTION|PRIVATE-LABEL/);
});

test("metadata service uses no provider transport or mutations and preserves pending and protected records", async () => {
  await db.execute(sql`INSERT INTO email_templates(id,template_key,category,channel,send_mode,subject_es,subject_en,body_html_es,body_html_en)
    VALUES('inventory-custom','inventory-custom','transactional','email','automated',' ','English subject',' ','PRIVATE BODY')`);
  await db.execute(sql`INSERT INTO email_triggers(id,event_key,event_name_en,event_name_es,template_id,is_enabled)
    VALUES('inventory-trigger','payment.received','Payment','Pago','inventory-custom',true)`);
  await db.execute(sql`INSERT INTO quotes(id,from_address,to_address,home_size,service_mode) VALUES('inventory-quote','Original origin','Original destination','studio','general_move')`);
  for (const state of ["held", "expired", "review", "sending", "pending"]) {
    await db.execute(sql`INSERT INTO pre_quote_notifications(id,quote_id,channel,state,payload,expires_at)
      VALUES(${`inventory-${state}`},'inventory-quote',${`synthetic-${state}`},${state},${JSON.stringify({ private: "BODY NOT FOR DIAGNOSTICS" })}::jsonb,now())`);
  }
  const snapshot = async () => (await db.execute(sql`SELECT id,state,payload,updated_at FROM pre_quote_notifications ORDER BY id`)).rows;
  const before = await snapshot();
  let fetchCalls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (() => { fetchCalls++; throw new Error("Outbound prohibited"); }) as typeof fetch;
  try {
    const response = await getEmailDeliveryInventory();
    const custom = response.catalog.find(c => c.recordId === "inventory-custom")!;
    assert.equal(custom.spanishReady, false);
    assert.equal(response.triggers.find(t => t.id === "inventory-trigger")?.executable, false);
    assert.equal(response.readiness.production.state, "unknown");
    assert.doesNotMatch(JSON.stringify(response), /PRIVATE BODY|BODY NOT FOR DIAGNOSTICS|Original origin/);
    assert.equal(fetchCalls, 0);
    assert.deepEqual(await snapshot(), before);
    // These production-store diagnostics must remain observational too.
    const source = await readFile("server/services/emailDeliveryInventory.ts", "utf8");
    assert.doesNotMatch(source, /\.insert\(|\.update\(|\.delete\(|processPreQuoteNotifications|gmailProvider|invitationOnlyReadiness/);
  } finally { globalThis.fetch = original; }
});

test("defaults match maintained seed definitions, not a claim that records are installed", async () => {
  const seed = await readFile("server/seed.ts", "utf8");
  const definitions = seed.slice(seed.indexOf("const RAW_EMAIL_TEMPLATES"), seed.indexOf("const applySeededEmailBrand"));
  assert.deepEqual([...new Set([...definitions.matchAll(/templateKey: '([^']+)'/g)].map(m => m[1]))].sort(), [...EMAIL_CATALOG_DEFAULT_KEYS].sort());
});

test("real legacy PDF generation is Spanish under English requests, and original missing Spanish labels block before attachment generation", async () => {
  await db.execute(sql`INSERT INTO quotes(id,quote_number,from_address,to_address,home_size,service_mode,client_notes)
    VALUES('inventory-pdf','SYNTH-PDF','Original English address','Destino','studio','general_move','Keep original customer note')`);
  const pdf = await generateQuotePdf("inventory-pdf", "en");
  const parser = new PDFParse({ data: pdf });
  try {
    const { text } = await parser.getText();
    assert.match(text, /COTIZACIÓN DE MUDANZA/);
    assert.doesNotMatch(text, /MOVING QUOTE|Client Information/);
    assert.match(text, /Original English address/);
  } finally { await parser.destroy(); }
  assert.throws(() => spanishLegacyPdfScope({}, [{ name: "English only" }], []), /Falta contenido en español/);
  assert.throws(() => spanishLegacyPdfScope({ addOnIds: ["custom"] }, [], [{ id: "custom", name: "English only" }]), /Falta contenido en español/);
  const source = { addOnIds: ["custom"], finalReview: { ancillarySelections: [
    { id: "custom", name: "English only", nameEs: "", items: [] },
  ] } };
  assert.throws(() => spanishLegacyPdfScope(source, [], []), /Falta contenido en español/);
  assert.equal(source.finalReview.ancillarySelections[0].nameEs, "");
  assert.throws(() => spanishLegacyPdfScope({ addOnIds: ["custom"], finalReview: { ancillarySelections: [
    { id: "custom", nameEs: "Adicional", itemQuantities: { missing: 1 }, items: [] },
  ] } }, [], []), /Falta contenido en español/);
});

test("actual intake composer fails closed on missing Spanish system copy even with English requested", () => {
  const template = preQuoteTemplates.find(t => t.channel === "email")!;
  const before = template.subjectEs;
  try {
    template.subjectEs = "";
    assert.throws(() => renderPreQuoteReceipt({ id: "synthetic" } as any, "email", "en"), /Falta contenido en español/);
  } finally { template.subjectEs = before; }
});
