import test from "node:test";
import assert from "node:assert/strict";
import { db, pool } from "../db";
import { quotes, preQuoteNotifications } from "@shared/schema";
import { saveEditorial, allEditorial, loadEditorial, defaultEditorial, editorialSchema } from "./communicationEditorial";
import { catalogWrite, validateCatalogContent } from "./catalogTemplateValidation";
import { composeCatalogEmail } from "./catalogEmail";
import { communicationPreviews } from "./communicationPreviews";
import { enqueuePreQuoteReceipts } from "./preQuoteNotifications";
import { initializePreQuoteNotifications } from "./preQuoteNotificationSchema";
import { queueServiceConfirmation, confirmationMessage } from "./paidServiceConfirmation";
import { renderFinalOfferPreview } from "./finalOffers";
import { applyUStorageGoEmailBrand } from "../emailService";
import { EMAIL_LOGO } from "./emailPresentation";

test("Spanish-first safe catalog writes retain stable identity and supported variables", () => {
  const value = { templateKey: "custom.hello", nameEs: "Saludo", subjectEs: "Hola {{userName}}",
    subjectEn: "", bodyHtmlEs: "<p>Hola {{userName}}</p>", bodyHtmlEn: "" };
  const created = catalogWrite({ ...value, isActive: true, sendMode: "automated", triggerId: "fake" });
  assert.equal(created.isActive, false);
  assert.equal(created.sendMode, "manual");
  assert.equal(created.triggerId, null);
  assert.throws(() => catalogWrite({ ...value, subjectEs: "" }), /español/);
  assert.throws(() => catalogWrite({ ...value, templateKey: "changed" }, value), /estable/);
  assert.throws(() => catalogWrite({ ...value, bodyHtmlEs: "<p>Sin nombre</p>" }, value), /variables requeridas/);
  for (const unsafe of ['<script>alert(1)</script>', '<p onclick="bad()">Hola</p>',
    '<a href="javascript:alert(1)">Hola</a>', '<iframe src="https://example.test">Hola</iframe>',
    '<a href="&#106;avascript:alert(1)">Hola</a>']) {
    assert.throws(() => validateCatalogContent({ ...value, bodyHtmlEs: unsafe }));
  }
  assert.throws(() => catalogWrite({ ...value, subjectEs: "{{madeUp}}" }), /Variable/);
  const update = catalogWrite({ ...value, senderId: "changed", triggerId: "fake", isActive: true }, value);
  assert.equal("senderId" in update, false);
  assert.equal("triggerId" in update, false);
  const branded = { ...value, bodyHtmlEs: applyUStorageGoEmailBrand(value.bodyHtmlEs) };
  assert.equal(catalogWrite({ subjectEs: "Cambio {{userName}}" }, branded).bodyHtmlEs, branded.bodyHtmlEs);
  assert.equal(validateCatalogContent(branded).bodyHtmlEs, branded.bodyHtmlEs);
  for (const bodyHtmlEs of [
    branded.bodyHtmlEs.replace(EMAIL_LOGO, "data:image/png;base64,arbitrary"),
    branded.bodyHtmlEs.replace(EMAIL_LOGO, EMAIL_LOGO + "A"),
    branded.bodyHtmlEs.replace('<meta charset="utf-8">', '<meta http-equiv="refresh" content="0;url=https://example.test">'),
  ]) assert.throws(() => validateCatalogContent({ ...value, bodyHtmlEs }));
  assert.throws(() => composeCatalogEmail(value, {}, "en"), /valor requerido/);
  assert.match(composeCatalogEmail(value, { userName: "Ejemplo" }, "en").subject, /Hola Ejemplo/);
  assert.throws(() => composeCatalogEmail({ ...value, templateKey: "system_editorial.reviewed_final_quote" }, {}), /editorial/);
});

test("bounded editorial revisions use real renderers and do not alter frozen compositions", async () => {
  try {
    await initializePreQuoteNotifications();
    const before = { ...defaultEditorial, introEs: "Introducción anterior", closingEs: "Cierre anterior" };
    const after = { ...defaultEditorial, introEs: "Introducción propuesta", closingEs: "Cierre propuesto" };
    assert.throws(() => editorialSchema.parse({ ...before, amount: "1" }));
    for (const introEs of ["", "<b>hola</b>", "{{amount}}", "https://example.test", "x".repeat(1201)])
      assert.throws(() => editorialSchema.parse({ ...before, introEs }));
    for (const key of ["quote.pre_quote_received", "reviewed_final_quote", "paid_service_confirmation"] as const)
      await saveEditorial(key, before);
    const [q] = await db.insert(quotes).values({
      quoteNumber: "EDITORIAL-DEMO", fromAddress: "Origen", toAddress: "Destino", homeSize: "medium",
      contactName: "Ejemplo", contactEmail: "editorial@example.test", isPartial: false, serviceMode: "general_move",
    }).returning();
    await db.transaction(tx => enqueuePreQuoteReceipts(tx, q, "en", { state: "ready", reason: "synthetic" }));
    const rowsBefore = await db.select().from(preQuoteNotifications);
    assert.match((rowsBefore.find(row => row.channel === "email")!.payload as any).text, /Introducción anterior/);
    const frozenOffer = { quoteId: q.id, amount: "1160.00", currency: "MXN", version: 1, deadline: "2035-01-30T18:00:00Z",
      snapshot: { quote: q, editorial: await loadEditorial("reviewed_final_quote"), terms: "Términos protegidos",
        exclusions: "Exclusiones protegidas", agreedServiceStart: "2035-02-01T15:00:00Z", serviceTimezone: "America/Mexico_City" },
      paymentRequest: { instructions: "Instrucciones protegidas", hostedUrl: "https://example.test/pago" } };
    const frozenHTML = renderFinalOfferPreview(frozenOffer, "es");
    // Exercise the real paid composer capture, without a database service fixture
    // or provider. The insert adapter captures exactly the values being persisted.
    let confirmation: any;
    const tx: any = { select: db.select.bind(db), insert: () => ({ values: (value: any) => {
      confirmation = value; return { onConflictDoNothing: () => ({ returning: async () => [value] }) };
    } }) };
    await queueServiceConfirmation(tx, q, { id: "synthetic-service", snapshot: {} }, { ...frozenOffer, id: "synthetic-offer" },
      { status: "pending" } as any, { ready: false });
    const paidBefore = confirmationMessage(confirmation.payload, confirmation.reservation);
    for (const key of ["quote.pre_quote_received", "reviewed_final_quote", "paid_service_confirmation"] as const)
      await saveEditorial(key, after);
    assert.deepEqual(await db.select().from(preQuoteNotifications), rowsBefore);
    assert.equal(renderFinalOfferPreview(frozenOffer, "es"), frozenHTML);
    assert.deepEqual(confirmationMessage(confirmation.payload, confirmation.reservation), paidBefore);
    const current = await allEditorial();
    for (const detail of ["full", "minimal"] as const) {
      const response = communicationPreviews("es", detail, current);
      for (const preview of response.previews) {
        assert.match(preview.text, /Introducción propuesta/);
        assert.match(preview.text, /Cierre propuesto/);
      }
      assert.match(response.previews[0].text, /no es una cotización final/);
      assert.match(response.previews[1].html, /1160.00/);
      assert.match(response.previews[1].html, /https:\/\/example.test\/pago|instrucciones autorizadas/);
      assert.match(response.previews[2].text, /no garantiza vehículo o cuadrilla/);
    }
    assert.match(paidBefore.text, /Introducción anterior/);
    assert.equal(confirmation.status, "suppressed");
    assert.equal((await loadEditorial("reviewed_final_quote")).introEs, after.introEs);
  } finally { await pool.end(); }
});
