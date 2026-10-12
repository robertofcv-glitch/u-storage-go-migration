import assert from "node:assert/strict";
import test from "node:test";
import { deliverGmailRaw, deliverTwilioMessage, probeStripeProducts } from "./providerTransports";

test("synthetic Gmail acceptance, rejection and missing acceptance ID", async () => {
  assert.equal(await deliverGmailRaw({ users: { messages: { send: async input => {
    assert.equal(input.userId, "me");
    return { data: { id: "synthetic-email-id" } };
  } } } }, "synthetic-message"), "synthetic-email-id");
  await assert.rejects(deliverGmailRaw({ users: { messages: { send: async () => { throw new Error("synthetic rejection"); } } } }, "synthetic"));
  await assert.rejects(deliverGmailRaw({ users: { messages: { send: async () => ({ data: {} }) } } }, "synthetic"));
});

test("synthetic WhatsApp acceptance and provider failures are not delivery proof", async () => {
  const input = { from: "whatsapp:+15005550006", to: "whatsapp:+15005550007", body: "Synthetic" };
  assert.equal((await deliverTwilioMessage({ messages: { create: async () => ({ sid: "synthetic-sid", status: "queued" }) } }, input)).status, "queued");
  for (const status of ["failed", "undelivered", "canceled"]) {
    await assert.rejects(deliverTwilioMessage({ messages: { create: async () => ({ sid: "synthetic-sid", status }) } }, input));
  }
  await assert.rejects(deliverTwilioMessage({ messages: { create: async () => { throw new Error("synthetic unavailable"); } } }, input));
});

test("raw transports intentionally have no identity; application callers must use the durable boundary", async () => {
  let emails = 0, messages = 0;
  const gmail = { users: { messages: { send: async () => ({ data: { id: `synthetic-${++emails}` } }) } } };
  const twilio = { messages: { create: async () => ({ sid: `synthetic-${++messages}`, status: "queued" }) } };
  for (let duplicate = 0; duplicate < 2; duplicate++) {
    await deliverGmailRaw(gmail, "same-synthetic-message");
    await deliverTwilioMessage(twilio, { from: "synthetic", to: "synthetic", body: "same" });
  }
  assert.equal(emails, 2);
  assert.equal(messages, 2);
});

test("Stripe synthetic read-only success, failure, malformed response and repeated probes never charge", async () => {
  let reads = 0;
  const client = { products: { list: async (input: { limit: number }) => {
    assert.equal(input.limit, 1); reads++; return { data: [] };
  } } };
  await probeStripeProducts(client);
  await probeStripeProducts(client);
  assert.equal(reads, 2);
  await assert.rejects(probeStripeProducts({ products: { list: async () => { throw new Error("synthetic invalid authorization"); } } }));
  await assert.rejects(probeStripeProducts({ products: { list: async () => ({ data: null as any }) } }));
  // This contract intentionally contains no charge API. There is no payment
  // webhook/idempotency implementation here to certify as live-ready.
});
