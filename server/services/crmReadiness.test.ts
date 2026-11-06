import assert from "node:assert/strict";
import test from "node:test";
import { createCrmOutboxProcessor, deliverLead, type SalesforceCredentials, type SalesforceLeadPayload } from "./salesforceService";

const creds: SalesforceCredentials = { instanceUrl: "https://synthetic.invalid", accessToken: "synthetic", source: "env_secrets" };
const payload = { FirstName: "Synthetic", LastName: "Fixture", Company: "Fixture", Description: "No customer data", Email: null, Phone: null, LeadSource: "Fixture" } as SalesforceLeadPayload;

test("CRM synthetic HTTP acceptance, mapping failure, retry and malformed response", async () => {
  const transport = (status: number, data: unknown) => (async (_url: any, init: any) => {
    assert.equal(init.method, "PATCH");
    assert.match(String(_url), /Lead\/Quote_Identity__c\/ustorage-go%3Asynthetic-quote$/);
    assert.equal(JSON.parse(init.body).LastName, "Fixture");
    return new Response(JSON.stringify(data), { status });
  }) as typeof fetch;
  const send = (t: typeof fetch) => deliverLead(payload, creds, t, "synthetic-quote", "Quote_Identity__c");
  assert.equal((await send(transport(201, { id: "synthetic-lead" }))).success, true);
  assert.equal((await send(transport(400, [{ errorCode: "INVALID_FIELD", message: "synthetic" }]))).retryable, false);
  assert.equal((await send(transport(429, []))).retryable, true);
  assert.equal((await send(transport(201, {}))).success, false);
  assert.equal((await send((async () => { throw new Error("synthetic network failure"); }) as typeof fetch)).retryable, true);
  assert.equal((await deliverLead(payload, creds, transport(201, {}))).success, false, "mapping cannot be invented");
});

function fixture(options: { blocked?: boolean; configured?: boolean; failure?: boolean } = {}) {
  const entries: any[] = [{
    id: "synthetic-outbox", quoteId: "synthetic-quote", eventType: "lead.created",
    status: "pending", attempts: 0, payload,
  }];
  let deliveries = 0, updates = 0, reads = 0;
  const process = createCrmOutboxProcessor({
    blocked: () => !!options.blocked,
    credentials: async () => options.configured === false ? null : creds,
    repository: {
      getDeliverableCrmOutboxEntries: async () => { reads++; return entries.filter(e => e.status === "pending" && !e.nextAttemptAt); },
      getCrmOutboxByQuote: async () => entries,
      claimCrmOutboxEntry: async ({ id }) => { const entry = entries.find(e => e.id === id); entry.attempts++; return entry; },
      updateCrmOutboxEntry: async (id, changes) => { updates++; const entry = entries.find(e => e.id === id); Object.assign(entry, changes); return entry; },
    },
    deliver: async () => {
      deliveries++;
      return options.failure ? { success: false, retryable: true, error: "synthetic" }
        : { success: true, retryable: false, externalId: "synthetic-lead" };
    },
    update: async () => { throw new Error("unexpected update in synthetic fixture"); },
  });
  return { process, entries, counts: () => ({ deliveries, updates, reads }) };
}

test("CRM migration block does not read or mutate even restored/synthetic queues", async () => {
  const f = fixture({ blocked: true });
  await assert.rejects(f.process(), /disabled/);
  await assert.rejects(f.process(), /disabled/);
  assert.deepEqual(f.counts(), { deliveries: 0, updates: 0, reads: 0 });
});

test("CRM successful repeat processing and simultaneous calls do not redeliver a sent fixture", async () => {
  const f = fixture();
  await Promise.all([f.process(), f.process()]);
  await f.process();
  assert.equal(f.entries[0].status, "sent");
  assert.equal(f.counts().deliveries, 1);
});

test("CRM failure schedules retry; unconfigured dry run never proves live readiness", async () => {
  const failed = fixture({ failure: true });
  assert.equal((await failed.process()).sent, 0);
  assert.equal(failed.entries[0].attempts, 1);
  assert.ok(failed.entries[0].nextAttemptAt instanceof Date);
  const dry = fixture({ configured: false });
  assert.equal((await dry.process()).dryRun, 1);
  assert.equal(dry.entries[0].status, "dry_run");
  assert.equal(dry.counts().deliveries, 0);
});
