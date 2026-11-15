import assert from "node:assert/strict";
import test from "node:test";
import { finalOfferShare, whatsappRecipient } from "./finalOfferDelivery";

test("manual WhatsApp requires explicit international destination and shares only safe public recovery links", () => {
  for (const raw of ["+52 (55) 1234-5678", "0052 55 1234 5678"])
    assert.equal(whatsappRecipient(raw), "525512345678");
  assert.equal(whatsappRecipient("+1 (202) 555-0100"), "12025550100");
  for (const raw of ["55 1234 5678", "525512345678", "+5215512345678", "whatsapp:+525512345678", "123", "5551234567 ext 2", "+52<script>", "+00012345678"])
    assert.equal(whatsappRecipient(raw), null);
  const o = { quoteId: "quote-id", version: 7, amount: "123.45", currency: "MXN", deadline: "2027-01-01T00:00:00Z",
    snapshot: { quote: { quoteNumber: "Q-123", contactName: "María", contactPhone: "+525512345678" }, terms: "Scope & terms" },
    paymentRequest: { hostedUrl: "https://payments.example.test/pay/toku/exact", instructions: "Full payment" } };
  const result = finalOfferShare(o, "https://payments.example.test", "es");
  assert.equal(result.sentByApplication, false);
  assert.equal(result.state, "manual_handoff");
  assert.ok(result.message.includes("Q-123 · v7"));
  assert.ok(!result.message.includes(o.paymentRequest.hostedUrl));
  assert.ok(result.message.includes("/quote-access?reference=Q-123"));
  assert.equal(result.displayPhone, "+525512345678");
  assert.equal(new URL(result.waUrl!).pathname, "/525512345678");
  assert.doesNotMatch(result.message, /quote-id|5512345678|email|token|Origin|Destination/);
  assert.equal(new URL(result.waUrl!).searchParams.get("text"), result.message);
  assert.equal(finalOfferShare({ ...o, snapshot: { ...o.snapshot, quote: { ...o.snapshot.quote, contactPhone: "bad" } } }, "https://payments.example.test", "en").waUrl, null);
  const noLink = finalOfferShare({ ...o, paymentRequest: { method: "no_link" } }, "https://payments.example.test", "es");
  assert.match(noLink.message, /Hola María/);
  assert.doesNotMatch(noLink.message, /Pago:|undefined|confirmed|pagada/);
  assert.equal(noLink.sentByApplication, false);
});
