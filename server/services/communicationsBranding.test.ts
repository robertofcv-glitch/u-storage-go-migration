import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { simpleParser } from "mailparser";
import { pool } from "../db";
import { composeCatalogEmail, syntheticTemplateValues } from "./catalogEmail";
import { communicationPreviews } from "./communicationPreviews";
import { confirmationMessage } from "./paidServiceConfirmation";
import { finalOfferMessage, renderFinalOfferPreview } from "./finalOffers";
import { buildMime } from "./supportInboxMime";
import { assertFrozenSpanish } from "./communicationLanguage";
import { EMAIL_LOGO } from "./emailPresentation";
import { renderPreQuoteReceipt } from "./preQuoteNotifications";
import { companyInvitationTransport, deliverCompanyInvitation } from "./companyInvitationDelivery";
import { platformInvitationMessage } from "./platformInvitationMessage";

after(() => pool.end());
const template = {
  templateKey: "custom", subjectEs: "Hola {{userName}}", subjectEn: "Hello {{userName}}",
  bodyHtmlEs: "<p>Solicitud de {{userName}} · {{userEmail}}</p>", bodyHtmlEn: "<p>Request from {{userName}}</p>",
  bodyTextEs: "Solicitud de {{userName}}", bodyTextEn: "Request from {{userName}}",
  senderId: "do-not-change", triggerId: "do-not-change", isActive: false,
};
test("catalog delivery ignores English preferences; missing Spanish fails closed without mutating stored content", () => {
  const original = JSON.stringify(template);
  for (const preference of ["es", "en", "en-US", undefined]) {
    const result = composeCatalogEmail(template, { userName: "Nombre <script>x</script> {{userEmail}}\r\n", userEmail: "ejemplo@example.test" }, preference);
    assert.equal(result.language, "es");
    assert.match(result.subject, /^Hola/);
    assert.doesNotMatch(result.subject, /[\r\n]/);
    assert.match(result.body, /Nombre &lt;script&gt;x&lt;\/script&gt; \{\{userEmail\}\}/);
    assert.doesNotMatch(result.body, /<script>/);
    assert.match(result.text!, /^Solicitud de Nombre/);
  }
  for (const field of ["subjectEs", "bodyHtmlEs"]) {
    assert.throws(() => composeCatalogEmail({ ...template, [field]: " " }, {}, "en"), /Falta contenido en español/);
  }
  assert.equal(JSON.stringify(template), original);
  const future = composeCatalogEmail(template, syntheticTemplateValues, "en", true);
  assert.equal(future.language, "en");
  assert.match(future.subject, /^Hello Cliente de ejemplo/);
  assert.equal(composeCatalogEmail(template, syntheticTemplateValues, "en").language, "es");
});
test("full/minimal system previews are synthetic, branded, Spanish by default and share the outgoing renderers", () => {
  assert.equal(communicationPreviews().language, "es");
  for (const language of ["es", "en"] as const) {
    for (const content of ["full", "minimal"] as const) {
      const response = communicationPreviews(language, content);
      assert.equal(response.synthetic, true);
      assert.equal(response.deliveryLanguage, "es");
      assert.equal(response.previews.length, 3);
      for (const preview of response.previews) {
        assert.ok(preview.subject);
        assert.ok(preview.text);
        assert.match(preview.html, /alt="U-Storage Go"/);
        assert.match(preview.html, /data:image\/png;base64,/);
        for (const color of ["#4E2069", "#FF6C00", "#24152E"]) assert.ok(preview.html.includes(color));
        assert.doesNotMatch(preview.html, /undefined|<script|\{\{/);
      }
      const receipt = response.previews[0];
      assert.match(receipt.text, language === "es" ? /no es una cotización final/ : /not a final quote/);
      if (content === "full") for (const expected of ["× 3", "× 4", "2035-02-01", "cliente@example.test"])
        assert.ok(receipt.text.includes(expected), expected);
      else assert.doesNotMatch(receipt.text, /Inventario|Requested inventory|Notas|Customer notes/);
      assert.match(response.previews[2].text, language === "es" ? /no garantiza vehículo o cuadrilla/ : /does not guarantee an assigned vehicle or crew/);
    }
  }
  const receipt = renderPreQuoteReceipt({ id: "SYNTH", contactName: "Original English name", contactEmail: "test@example.test",
    fromAddress: "Original English address", toAddress: "Destino", preferredMoveDates: [], clientNotes: "Original English note" } as any, "email", "en");
  assert.equal(receipt.language, "es");
  for (const value of ["Original English name", "Original English address", "Original English note"]) assert.ok(receipt.text.includes(value));
});
test("paid confirmation has no mixed-language labels or assignment promises and preserves customer text", () => {
  const payload = { quoteNumber: "DEMO\r\nBcc: no", serviceId: "SYNTH", offerRevisionId: "SYNTH-REV", offerVersion: 3,
    amount: "1160.00", currency: "MXN", serviceStart: "2035-02-01T15:00:00Z", timezone: "America/Mexico_City",
    origin: '<img src=x onerror="x">', destination: "Original destination", clientNotes: "Keep original notes" };
  const unchanged = JSON.stringify(payload);
  for (const status of ["confirmed", "pending"]) {
    const message = confirmationMessage(payload, { status } as any);
    assert.doesNotMatch(message.subject, /[\r\n]|Service confirmed/);
    assert.doesNotMatch(message.text, /Verified payment|Origin:|Destination:|Support:|Service confirmation/);
    assert.match(message.text, /Pago verificado: 1160.00 MXN/);
    assert.match(message.text, /no garantiza vehículo o cuadrilla/);
    assert.match(message.html, /&lt;img src=x/);
    assert.match(message.text, /Keep original notes/);
    assert.equal(message.text.includes("Se validó una reserva"), status === "confirmed");
  }
  assert.equal(JSON.stringify(payload), unchanged);
  assert.throws(() => confirmationMessage({ ...payload, services: [{ name: "English only" }] }, { status: "pending" } as any), /Falta contenido en español/);
  assert.throws(() => renderPreQuoteReceipt({ id: "SYNTH" } as any, "email", "es", { services: [{ name: "English only" }] }), /Falta contenido en español/);
  assert.throws(() => assertFrozenSpanish("en"), /nueva revisión autorizada/);
  assert.throws(() => assertFrozenSpanish(undefined), /nueva revisión autorizada/);
  assert.doesNotThrow(() => assertFrozenSpanish("es"));
});
test("final quote presentation ties exact amount, route, local timing, terms and PDF to one branded revision", () => {
  const offer = { quoteId: "SYNTH", version: 7, amount: "1160.01", currency: "MXN", deadline: "2035-01-30T18:00:00Z",
    snapshot: { quote: { quoteNumber: "SYNTH", fromAddress: "Origen <script>alert(1)</script>", toAddress: "Destino acordado" },
      agreedServiceStart: "2035-02-01T15:00:00Z", serviceTimezone: "America/Mexico_City",
      terms: "Términos exactos <script>x</script>", exclusions: "Exclusiones exactas" },
    paymentRequest: { instructions: "Instrucciones exactas", hostedUrl: "https://example.test/pago" } };
  const html = finalOfferMessage(offer, "en");
  assert.match(html, /Tu cotización final/);
  assert.match(html, /1160\.01 MXN/);
  assert.match(html, /Referencia<\/span>|Referencia/);
  assert.match(html, /SYNTH/);
  assert.match(html, /revisión v7/);
  assert.match(html, /Origen &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Destino acordado/);
  assert.match(html, /Servicio · hora local del origen/);
  assert.match(html, /Vigencia · hora local del origen/);
  assert.match(html, /Términos exactos &lt;script&gt;/);
  assert.match(html, /Exclusiones exactas/);
  assert.match(html, /background:#FF6C00;color:#24152E/);
  assert.match(html, /aceptación no sustituye el pago verificado/);
  assert.match(html, /PDF adjunto corresponde a la referencia SYNTH, revisión v7/);
  assert.match(html, /800 966 0000/);
  assert.match(html, /data:image\/png;base64,/);
  assert.doesNotMatch(html, /<script>/);
  assert.throws(() => finalOfferMessage({ ...offer, paymentRequest: { ...offer.paymentRequest, hostedUrl: "javascript:alert(1)" } }, "es"), /HTTPS/);
  assert.throws(() => finalOfferMessage({ ...offer, snapshot: { ...offer.snapshot, terms: "" } }, "en"), /Falta contenido en español/);
  assert.throws(() => finalOfferMessage({ ...offer, paymentRequest: { ...offer.paymentRequest, hostedUrl: "https://example.test/a b" } }, "es"), /HTTPS/);
  assert.throws(() => finalOfferMessage({ ...offer, paymentRequest: { ...offer.paymentRequest, hostedUrl: "https://example.test/\" onclick=\"x" } }, "es"), /HTTPS/);
  const futureEnglish = renderFinalOfferPreview({ ...offer, snapshot: { ...offer.snapshot, terms: "Approved terms", exclusions: "Not included" },
    paymentRequest: { instructions: "Authorized payment instructions" } }, "en");
  assert.match(futureEnglish, /Your final quote/);
  assert.match(futureEnglish, /Agreed route and service/);
  assert.match(futureEnglish, /The attached PDF is for reference SYNTH, revision v7/);
  assert.doesNotMatch(futureEnglish, /Tu cotización final|Términos aprobados/);
});
test("MIME contains official PNG inline via CID, usable plain text and the same PDF bytes", async () => {
  const preview = communicationPreviews().previews[1];
  const data = Buffer.from("%PDF-1.4\nsynthetic immutable PDF");
  const raw = await buildMime({ to: ["customer@example.test"], cc: [], subject: preview.subject,
    body: preview.text, html: preview.html, messageId: "<synthetic-brand@example.test>", references: [],
    attachments: [{ id: "synthetic-pdf", filename: "Cotizacion_final_v2.pdf", mimeType: "application/pdf",
      size: data.length, downloadable: true, data: data.toString("base64") }] });
  const parsed = await simpleParser(Buffer.from(raw, "base64url"), { skipImageLinks: true });
  assert.deepEqual(parsed.from?.value.map(({ address, name }) => ({ address, name })),
    [{ address: "hola-go@u-storagelogistics.com", name: "U-Storage Go" }]);
  assert.deepEqual(parsed.replyTo?.value.map(({ address }) => address),
    ["hola-go@u-storagelogistics.com"]);
  assert.equal(parsed.subject, preview.subject);
  assert.equal(parsed.text?.trim(), preview.text.trim());
  assert.match(String(parsed.html), /src="cid:/);
  assert.doesNotMatch(String(parsed.html), /data:image/);
  const logo = parsed.attachments.find(a => a.contentType === "image/png")!;
  assert.ok(logo.cid);
  assert.equal(logo.contentDisposition, "inline");
  assert.equal(logo.content.toString("base64"), EMAIL_LOGO.split(",")[1]);
  assert.deepEqual(parsed.attachments.find(a => a.contentType === "application/pdf")!.content, data);
});
test("new company and administrator invitation compositions are Spanish despite English preferences and preserve their identity", async () => {
  const originalOrigin = process.env.APP_URL;
  process.env.APP_URL = "https://example.test";
  const calls: any[][] = [];
  const send = mock.method(companyInvitationTransport, "send", async (...args: any[]) => {
    calls.push(args);
    return { state: "accepted", id: "synthetic-invitation" } as any;
  });
  try {
    assert.equal((await deliverCompanyInvitation({ requested: true, membershipId: "synthetic-member",
      email: "synthetic@example.test", invitationPath: "/company/invitation#synthetic", language: "en" } as any)).status, "accepted");
    assert.equal(calls.length, 1);
    const [_to, subject, html, , identity] = calls[0];
    assert.equal(subject, "U-Storage Go · Invitación a tu empresa");
    assert.equal(identity, "company-invitation:synthetic-member");
    assert.match(html, /alt="U-Storage Go"/);
    assert.doesNotMatch(html, /Company invitation|Sign in with|Review invitation|Expires in/);
    const administrator = platformInvitationMessage({ fullName: "Original English name <script>x</script>", roleSlug: "custom-role" },
      "https://example.test/admin-invitation#synthetic");
    assert.equal(administrator.subject, "U-Storage Go · Invitación de administrador");
    assert.doesNotMatch(administrator.html + administrator.text, /Administrator invitation|Preapproved role|Sign in with|Review invitation|Expires in/);
    assert.match(administrator.html, /Original English name &lt;script&gt;/);
    assert.match(administrator.text, /custom-role/);
    assert.match(administrator.text, /se activará automáticamente/);
    assert.doesNotMatch(administrator.text, /acepta en la aplicación/);
  } finally {
    send.mock.restore();
    if (originalOrigin === undefined) delete process.env.APP_URL; else process.env.APP_URL = originalOrigin;
  }
});
test("preview route requires communications authority and seed paths do not overwrite stored templates", async () => {
  const routes = await readFile("server/routes.ts", "utf8");
  const workspaceRoutes = await readFile("server/communicationWorkspaceRouter.ts", "utf8");
  assert.match(workspaceRoutes, /router\.use\(\["\/admin\/communication-workspace", "\/admin\/communication-editorial", "\/admin\/communication-previews"\],[\s\n]*requireAdmin, requireCommunicationAccess\("content"\)/);
  assert.match(routes, /composeCatalogEmail\(template,[\s\S]*?req\.body\.language/);
  const seed = await readFile("server/seed.ts", "utf8");
  assert.doesNotMatch(seed, /updateEmailTemplate\(tpl\.id/);
  const productionSeed = await readFile("server/productionSeed.ts", "utf8");
  assert.doesNotMatch(productionSeed, /update\(emailTemplates\)/);
});
