import test from "node:test";
import assert from "node:assert/strict";
import { renderFinalOfferPreview } from "./finalOffers";
import { legacyFinalOfferEmail } from "./legacyFinalOfferEmail";
import { quoteTestPayload } from "./finalOfferTests";
import { finalOfferPresentation, frozenFinalOfferPresentation, publicFinalOfferSnapshot } from "@shared/finalOfferPresentation";
import { buildMime } from "./supportInboxMime";
import { simpleParser } from "mailparser";
import { finalOfferText, assertFinalOfferContact } from "./finalOffers";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { quoteTestPreviewHash } from "./finalOfferTests";

const offer = (paymentRequest: Record<string, unknown> = {}) => ({
  quoteId: "Q-4821",
  version: 4,
  amount: "8475.35",
  currency: "MXN",
  deadline: "2035-03-04T18:00:00Z",
  paymentRequest,
  snapshot: {
    communicationVersion: 4,
    customerDashboardUrl: "https://example.test/dashboard/quotes/Q-4821",
    quote: {
      quoteNumber: "UG-4821",
      contactName: "María",
      contactEmail: "maria@example.test",
      contactPhone: "+525500000000",
      fromAddress: "Calle Uno 12 <script>alert(1)</script>",
      toAddress: "Avenida Dos 45",
      storageBranchName: "Sucursal Centro",
      storageSizeLabel: "Mediana",
    },
    inventory: [{ itemName: "Caja de libros", quantity: 8 }, { itemName: "Sillón", quantity: 1 }],
    services: [{ nameEs: "Empaque" }],
    addOns: [],
    agreedServiceStart: "2035-03-06T15:00:00Z",
    serviceTimezone: "America/Mexico_City",
    appointmentContext: { pickup: { timezone: "America/Mexico_City" } },
    taxInclusiveTotal: true,
    terms: "Términos guardados de esta revisión.",
    exclusions: "No incluye instalación.",
    details: { specialRequirements: "Proteger el librero." },
    calculationSummary: { truckCount: 1, loaders: 2, hours: 4, volumeM3: 12, weightKg: 300 },
  },
});

test("frozen route PNG is identical in presentation, test and CID MIME; image mutations change test identity", async () => {
  const png = await sharp({ create: { width: 1024, height: 512, channels: 3, background: "#4E2069" } }).png().toBuffer();
  const hash = createHash("sha256").update(png).digest("hex");
  const o: any = offer();
  o.snapshot.communicationVersion = 5;
  o.snapshot.routeImage = { state: "ready", dataUrl: `data:image/png;base64,${png.toString("base64")}`,
    sha256: hash, attribution: "© OpenStreetMap contributors · Powered by Geoapify" };
  o.snapshot.presentation = finalOfferPresentation(o);
  const html = renderFinalOfferPreview(o, "es");
  assert.match(html, new RegExp(hash));
  assert.match(html, /OpenStreetMap contributors/);
  assert.doesNotMatch(html, /Imagen de ruta no disponible/);
  const state = { pdfEs: "ZXhhY3QtcGRm" };
  const payload = quoteTestPayload(o, state, "admin@example.test");
  assert.equal(payload.html, html); assert.equal(payload.attachment.data, state.pdfEs);
  const mime = await buildMime({ to: ["customer@example.test"], cc: [], subject: "Test",
    body: finalOfferText(html), html, messageId: "<route-test@example.test>", references: [], attachments: [] });
  const parsed = await simpleParser(Buffer.from(mime, "base64url"), { skipImageLinks: true });
  const attachment = parsed.attachments.find(a => a.cid === `route-${hash}@u-storage-go`);
  assert.ok(attachment); assert.deepEqual(attachment.content, png);
  assert.doesNotMatch(String(parsed.html), /data:image/);
  const before = quoteTestPreviewHash(o, state, "actor", "admin@example.test");
  o.snapshot.presentation.routeImage = o.snapshot.presentation.routeImage.replace("base64,", "base64,AAAA");
  assert.notEqual(quoteTestPreviewHash(o, state, "actor", "admin@example.test"), before);
  await assert.rejects(buildMime({ to: ["customer@example.test"], cc: [], subject: "Test",
    body: "Text", html: renderFinalOfferPreview(o, "es"), messageId: "<invalid-route@example.test>",
    references: [], attachments: [] }), /Invalid frozen route image/);
});

test("new visual revision freezes the shared public summary and keeps secure recovery usable in plain text", async () => {
  const o: any = offer();
  o.snapshot.communicationVersion = 5;
  o.snapshot.contractMode = "common_policy";
  o.snapshot.customerDashboardUrl = "https://application.example.test/quote-access?reference=UG-4821";
  o.snapshot.pricingAgreement = { reason: "PRIVATE PRICE EXPLANATION" };
  o.snapshot.presentation = finalOfferPresentation(o);
  const summary = structuredClone(o.snapshot.presentation);
  assert.equal(summary.routeImage, null, "no invented/licensing-unapproved image");
  const html = renderFinalOfferPreview(o, "es");
  assert.match(html, /Hola María/);
  assert.match(html, /8,475.35 MXN/);
  assert.match(html, /Folio UG-4821 · Revisión 4/);
  assert.match(html, /Imagen de ruta no disponible/);
  assert.doesNotMatch(html, /PRIVATE PRICE|<script|iframe|maps.googleapis|googleapis.com/);
  assert.match(finalOfferText(html), /https:\/\/application.example.test\/quote-access\?reference=UG-4821/);
  const payload = quoteTestPayload(o, { pdfEs: "JVBERi0xLjQ=" }, "qa@example.test");
  assert.equal(payload.html, html);
  assert.equal(payload.context.plainText, finalOfferText(html));
  const mime = await buildMime({ to: ["qa@example.test"], cc: [], subject: payload.subject,
    body: payload.context.plainText, html, messageId: "<visual-fixture@example.test>", references: [], attachments: [] });
  const parsed = await simpleParser(Buffer.from(mime, "base64url"), { skipImageLinks: true });
  assert.match(String(parsed.html), /cid:official-logo@u-storage-go/);
  assert.doesNotMatch(String(parsed.html), /data:image/);
  assert.equal(parsed.attachments.filter(a => a.contentType === "image/png").length, 1);
  assert.match(parsed.text!, /quote-access\?reference=UG-4821/);
  o.snapshot.quote.fromAddress = "MUTABLE OUTSIDE CONTENT";
  assert.deepEqual(frozenFinalOfferPresentation(o), summary);
  assert.equal(renderFinalOfferPreview(o, "es"), html);
});

test("customer projection excludes internal pricing, review history and staff identifiers", () => {
  const o: any = offer();
  Object.assign(o.snapshot, { communicationVersion: 5, contractMode: "common_policy",
    calculationSummary: { internal: "PRIVATE" }, estimateEvidence: { history: "PRIVATE" },
    guidedAgreementId: "PRIVATE", sourcingCommitmentId: "PRIVATE", fingerprints: { internal: "PRIVATE" },
    pricingAgreement: { reason: "PRIVATE" }, editorial: { internal: "PRIVATE" } });
  o.snapshot.quote.userId = "PRIVATE";
  o.snapshot.presentation = finalOfferPresentation(o);
  const projected = publicFinalOfferSnapshot(o.snapshot);
  assert.doesNotMatch(JSON.stringify(projected), /PRIVATE/);
  assert.deepEqual(projected.presentation, o.snapshot.presentation);
  assert.equal(projected.quote.fromAddress, o.snapshot.quote.fromAddress);
});

test("recipient binding never silently replaces any frozen contact field", () => {
  const o = offer();
  assert.doesNotThrow(() => assertFinalOfferContact(o.snapshot.quote, o));
  for (const key of ["contactName", "contactEmail", "contactPhone"])
    assert.throws(() => assertFinalOfferContact({ ...o.snapshot.quote, [key]: "changed" }, o), /contacto cambió/);
  assert.throws(() => assertFinalOfferContact(o.snapshot.quote, o,
    { name: "another admin", email: o.snapshot.quote.contactEmail, phone: o.snapshot.quote.contactPhone }), /contacto cambió/);
});

test("final quotation renderer presents frozen revision, route, scope and terms without implying a booking", () => {
  const html = renderFinalOfferPreview(offer(), "es");
  for (const text of [
    "Tu cotización final", "8475.35 MXN", "UG-4821", "revisión", "Calle Uno 12",
    "Avenida Dos 45", "Servicio · hora local del origen", "Vigencia · hora local del origen",
    "Caja de libros", "8 unidades", "Sillón", "Empaque", "Términos guardados de esta revisión.",
    "No incluye instalación.", "Proteger el librero.", "Abrir mi cotización",
    "El enlace de pago se proporcionará por separado", "800 966 0000",
  ]) assert.ok(html.includes(text), `Expected final quote email to include: ${text}`);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>|undefined|Se reservó|reserva confirmada/);
  assert.match(html, /background:#FF6C00;color:#24152E/);
  assert.match(html, /border-left:4px solid #FF6C00/);
});

test("payment CTA and instructions appear only when the frozen offer has an authorized hosted link", () => {
  const withoutLink = renderFinalOfferPreview(offer({ instructions: "Solo instrucciones no autorizan pago." }), "es");
  assert.match(withoutLink, /El enlace de pago se proporcionará por separado/);
  assert.doesNotMatch(withoutLink, /Abrir enlace de pago|Solo instrucciones no autorizan pago/);

  const withLink = renderFinalOfferPreview(offer({
    instructions: "Sigue las instrucciones de pago guardadas.",
    hostedUrl: "https://payments.example.test/session/4821",
  }), "es");
  assert.match(withLink, /Sigue las instrucciones de pago guardadas/);
  assert.match(withLink, /Abrir enlace de pago/);
  assert.doesNotMatch(withLink, /El enlace de pago se proporcionará por separado/);
});

test("existing immutable communication versions keep their original renderer and retry payload", () => {
  for (const version of [1, 2, 3]) {
    const historical = offer();
    historical.snapshot.communicationVersion = version;
    assert.equal(renderFinalOfferPreview(historical, "es"), legacyFinalOfferEmail(historical, "es"));
    assert.doesNotMatch(renderFinalOfferPreview(historical, "es"), /8 unidades<\/span>/);
  }
});

test("self-test keeps versioned Spanish content, customer links and exact outgoing PDF, changing only subject and envelope", () => {
  for (const version of [1, 2, 3, 4]) {
    const frozen = offer({ hostedUrl: "https://payments.example.test/real-customer-link" });
    frozen.snapshot.communicationVersion = version;
    const state = { pdfEs: "c3RvcmVkLW9yaWdpbmFs", paymentBinding: {
      paymentRequest: { hostedUrl: "https://payments.example.test/exact-bound-link" },
      pdfEs: "c3RvcmVkLWJvdW5k",
    } };
    const payload = quoteTestPayload(frozen, state, "administrator@example.test");
    assert.equal(payload.html, renderFinalOfferPreview({ ...frozen, paymentRequest: state.paymentBinding.paymentRequest }, "es"));
    if (version >= 3) assert.match(payload.html, /María/);
    assert.match(payload.html, /https:\/\/payments.example.test\/exact-bound-link/);
    if (version >= 3) assert.match(payload.html, /https:\/\/example.test\/dashboard\/quotes\/Q-4821/);
    assert.doesNotMatch(payload.html, /administrator@example.test/);
    assert.equal(payload.attachment.data, state.paymentBinding.pdfEs);
    assert.equal(payload.recipient, "administrator@example.test");
    assert.match(payload.subject, /^\[PRUEBA\] Cotización final/);
  }
});
