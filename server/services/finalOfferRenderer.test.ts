import test from "node:test";
import assert from "node:assert/strict";
import { renderFinalOfferPreview } from "./finalOffers";
import { legacyFinalOfferEmail } from "./legacyFinalOfferEmail";
import { quoteTestPayload } from "./finalOfferTests";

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
