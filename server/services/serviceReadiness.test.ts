import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { SERVICE_IDS, serviceEntry, serviceReasonText, serviceStateLabel } from "../../shared/serviceReadiness";
import type { MailboxStatus } from "../../shared/emailInbox";
import {
  audioConfigured, crmService, emailService, getServiceReadiness, notificationsService, serviceRefusal, tokuService,
} from "./serviceReadiness";
import { checkStripeReadiness, resetStripeReadinessCache, stripeKeyProblem } from "./stripeReadiness";
import { db } from "../db";
import { emailConfig, stripeProfiles } from "@shared/schema";
import { assertOutboundAllowed, isMigrationBlockedAction, migrationModeEnabled } from "../migrationSafety";

/** Runs with outgoing services live (migration mode off), restoring the harness value. */
async function withOutboundLive<T>(work: () => Promise<T>): Promise<T> {
  const prior = process.env.MIGRATION_MODE;
  process.env.MIGRATION_MODE = "false";
  try { return await work(); } finally { process.env.MIGRATION_MODE = prior; }
}

const mailbox = (overrides: Partial<MailboxStatus> = {}) => ({
  configured: true, identityVerified: true, storeReady: true, sendEnabled: true, sendReady: true,
  controlledRecipient: null, generalReleaseApproved: true, transactionalPolicy: "allow", reason: "ready",
  ...overrides,
}) as unknown as MailboxStatus;

test("every state has a label and every reported reason has plain Spanish and English text", () => {
  for (const state of ["ready", "needs_setup", "turned_off"] as const) {
    assert.ok(serviceStateLabel(state, true)); assert.ok(serviceStateLabel(state, false));
  }
  assert.equal(serviceEntry("ready", "email_ready", "present", "x").available, true);
  assert.equal(serviceEntry("turned_off", "outbound_paused", "present", "x").available, false);
  for (const reason of ["outbound_paused", "twilio_not_configured", "salesforce_not_connected", "toku_not_configured",
    "stripe_keys_invalid", "stripe_mode_mismatch", "stripe_test_mode", "notifications_release_required"]) {
    assert.notEqual(serviceReasonText(reason, false), serviceReasonText("unknown_code", false), reason);
    assert.notEqual(serviceReasonText(reason, true), serviceReasonText("unknown_code", true), reason);
  }
});

test("email and automatic notifications report ready, needs setup or turned off from the mailbox", () => {
  assert.equal(emailService(undefined, "present").state, "needs_setup");
  assert.deepEqual([emailService(mailbox(), "present").state, emailService(mailbox(), "present").reason], ["ready", "email_ready"]);
  const test = emailService(mailbox({ controlledRecipient: "owner@example.test" } as any), "present");
  assert.deepEqual([test.state, test.reason], ["ready", "email_controlled_recipient"]);
  const off = emailService(mailbox({ sendReady: false, sendEnabled: false, reason: "configured_unverified_delivery" } as any), "present");
  assert.deepEqual([off.state, off.reason], ["turned_off", "sending_approval_required"]);
  const preview = emailService(mailbox({ sendReady: false, storeReady: false, reason: "production_only_paused" } as any), "present");
  assert.equal(preview.state, "turned_off");
  const unverified = emailService(mailbox({ sendReady: false, identityVerified: false, reason: "identity_verification_required" } as any), "missing");
  assert.deepEqual([unverified.state, unverified.reason], ["needs_setup", "identity_verification_required"]);

  const ready = emailService(mailbox(), "present");
  assert.equal(notificationsService(ready, mailbox()).state, "ready");
  assert.equal(notificationsService(unverified, mailbox()).reason, "notifications_email_not_ready");
  assert.equal(notificationsService(ready, mailbox({ generalReleaseApproved: false } as any)).reason, "notifications_release_required");
  assert.equal(notificationsService(ready, mailbox({ transactionalPolicy: "pause" } as any)).state, "turned_off");
});

test("Toku and Salesforce without their own settings show needs setup, never ready", () => {
  assert.deepEqual([tokuService({}).state, tokuService({}).reason], ["needs_setup", "toku_not_configured"]);
  assert.equal(tokuService({ TOKU_API_KEY: "synthetic" }).reason, "toku_approval_required");
  assert.equal(tokuService({ TOKU_API_KEY: "synthetic", TOKU_OUTBOUND_APPROVED: "true", TOKU_ACTIVATION_EVIDENCE: "x" }).reason, "toku_account_setup");
  assert.equal(tokuService({ TOKU_API_KEY: "s", TOKU_OUTBOUND_APPROVED: "true", TOKU_ACTIVATION_EVIDENCE: "x",
    TOKU_ACCOUNT_ID: "a", TOKU_ORGANIZATION_ID: "o", TOKU_FLOW_NAME: "f", TOKU_ENABLED_METHODS: "card" }).state, "ready");
  assert.equal(tokuService({ TOKU_API_KEY: "s", TOKU_OUTBOUND_APPROVED: "true", TOKU_ACTIVATION_EVIDENCE: "x",
    TOKU_ACCOUNT_ID: "a", TOKU_ENABLED_METHODS: "card,transfer_mx,cash_mx" }).state, "ready");
  assert.equal(crmService("missing", "replit_salesforce", {}).reason, "salesforce_not_connected");
  assert.equal(crmService("unknown", "replit_salesforce", {}).reason, "salesforce_connection_unknown");
  assert.equal(crmService("present", "env_secrets", {}).reason, "crm_approval_required");
  assert.equal(crmService("present", "env_secrets", { CRM_WORKER_APPROVED: "true", CRM_MAPPING_APPROVED: "true",
    SALESFORCE_EXTERNAL_ID_FIELD: "Quote_Id__c" }).state, "ready");
});

test("Claude or incomplete managed OpenAI configuration never enables audio", () => {
  assert.equal(audioConfigured({ ANTHROPIC_API_KEY: "synthetic" }), false);
  assert.equal(audioConfigured({ AI_INTEGRATIONS_OPENAI_API_KEY: "synthetic" }), false);
  assert.equal(audioConfigured({ AI_INTEGRATIONS_OPENAI_BASE_URL: "https://synthetic.invalid" }), false);
  assert.equal(audioConfigured({ AI_INTEGRATIONS_OPENAI_API_KEY: "synthetic", AI_INTEGRATIONS_OPENAI_BASE_URL: "https://synthetic.invalid" }), true);
});

test("Stripe key shape and mode are checked before any network call; test keys are not live-ready in production", () => {
  const keys = (secretKey: string | null, publishableKey: string | null, mode: "live" | "sandbox") =>
    ({ secretKey, publishableKey, mode, source: "profile" as const });
  assert.equal(stripeKeyProblem(keys(null, null, "live"), true), "stripe_not_configured");
  assert.equal(stripeKeyProblem(keys("sk_live_x", null, "live"), true), "stripe_keys_incomplete");
  assert.equal(stripeKeyProblem(keys("sk_test_x", "pk_test_x", "live"), true), "stripe_mode_mismatch");
  assert.equal(stripeKeyProblem(keys("sk_live_x", "pk_test_x", "live"), true), "stripe_mode_mismatch");
  assert.equal(stripeKeyProblem(keys("sk_test_x", "pk_test_x", "sandbox"), true), "stripe_test_mode");
  assert.equal(stripeKeyProblem(keys("sk_test_x", "pk_test_x", "sandbox"), false), null);
  assert.equal(stripeKeyProblem(keys("rk_live_x", "pk_live_x", "live"), true), null);
});

test("Stripe readiness uses only a read-only probe, caches results and reports rejected keys as needs setup", async () => {
  // Disposable fixture database: use environment keys, not a restored profile.
  await db.update(stripeProfiles).set({ isActive: false }).where(eq(stripeProfiles.isActive, true));
  resetStripeReadinessCache();
  let clock = 0, calls = 0;
  const now = () => clock;
  const env = { STRIPE_SECRET_KEY: "sk_live_synthetic", STRIPE_PUBLISHABLE_KEY: "pk_live_synthetic" } as NodeJS.ProcessEnv;
  const ok = async () => { calls++; };
  const [a, b] = await Promise.all([checkStripeReadiness({ env, probe: ok, now, production: true }),
    checkStripeReadiness({ env, probe: ok, now, production: true })]);
  assert.deepEqual([a.state, a.reason, b.reason, calls], ["ready", "stripe_ready_live", "stripe_ready_live", 1]);
  clock += 60_000;
  await checkStripeReadiness({ env, probe: ok, now, production: true });
  assert.equal(calls, 1, "a recent success is cached");

  const rejected = { STRIPE_SECRET_KEY: "sk_live_rejected", STRIPE_PUBLISHABLE_KEY: "pk_live_rejected" } as NodeJS.ProcessEnv;
  const invalid = await checkStripeReadiness({ env: rejected, now, production: true,
    probe: async () => { throw Object.assign(new Error("synthetic"), { type: "StripeAuthenticationError", statusCode: 401 }); } });
  assert.deepEqual([invalid.state, invalid.reason], ["needs_setup", "stripe_keys_invalid"]);
  const unreachable = await checkStripeReadiness({ env: { STRIPE_SECRET_KEY: "sk_live_down", STRIPE_PUBLISHABLE_KEY: "pk_live_down" },
    now, production: true, probe: async () => { throw new Error("synthetic network failure"); } });
  assert.equal(unreachable.reason, "stripe_check_failed");
  const mismatch = await checkStripeReadiness({ env: { STRIPE_SECRET_KEY: "sk_test_x", STRIPE_PUBLISHABLE_KEY: "pk_live_x" },
    now, production: true, probe: async () => { throw new Error("must not probe malformed keys"); } });
  assert.equal(mismatch.reason, "stripe_mode_mismatch");
  resetStripeReadinessCache();
});

test("the test harness pauses outgoing services: every outbound service reports turned off and Stripe is not probed", async () => {
  assert.equal(migrationModeEnabled(), true);
  const before = await db.select().from(emailConfig);
  const result = await getServiceReadiness({ stripeProbe: async () => { throw new Error("paused must not probe Stripe"); } });
  assert.deepEqual(await db.select().from(emailConfig), before);
  assert.equal(result.outboundPaused, true);
  assert.deepEqual(Object.keys(result.services).sort(), [...SERVICE_IDS].sort());
  for (const [id, state] of Object.entries(result.services)) {
    assert.deepEqual(Object.keys(state).sort(), ["available", "credentialSource", "credentials", "reason", "state"]);
    if (id !== "audio") assert.deepEqual([state.state, state.reason], ["turned_off", "outbound_paused"], id);
  }
  assert.throws(() => assertOutboundAllowed("Email"), /paused/);
});

test("with migration mode off, outgoing actions are no longer blocked and unconfigured services refuse clearly", async () => {
  await withOutboundLive(async () => {
    assert.equal(migrationModeEnabled(), false);
    assert.doesNotThrow(() => assertOutboundAllowed("Email"));
    const priorEnv = { ...process.env };
    for (const key of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "TOKU_API_KEY", "SALESFORCE_INSTANCE_URL"]) delete process.env[key];
    try {
      await db.update(stripeProfiles).set({ isActive: false }).where(eq(stripeProfiles.isActive, true));
      resetStripeReadinessCache();
      const readiness = await getServiceReadiness({ stripeProbe: async () => { throw new Error("no keys, no probe"); } });
      assert.equal(readiness.outboundPaused, false);
      for (const state of Object.values(readiness.services)) assert.notEqual(state.reason, "outbound_paused");
      assert.deepEqual([readiness.services.payments.state, readiness.services.payments.reason], ["needs_setup", "stripe_not_configured"]);
      assert.deepEqual([readiness.services.toku.state, readiness.services.toku.reason], ["needs_setup", "toku_not_configured"]);
      assert.equal(readiness.services.crm.state, "needs_setup");
      assert.deepEqual([readiness.services.whatsapp.state, readiness.services.whatsapp.reason], ["needs_setup", "twilio_not_configured"]);

      const whatsapp = await serviceRefusal("whatsapp", readiness);
      assert.equal(whatsapp?.status, 423);
      assert.equal(whatsapp?.body.code, "SERVICE_NEEDS_SETUP");
      assert.match(whatsapp!.body.message, /Twilio credentials are missing\. Nothing was sent\./);
      const crm = await serviceRefusal("crm", readiness);
      assert.match(crm!.body.message, /^CRM \(Salesforce\) needs setup: .*Salesforce/);
      assert.equal((await serviceRefusal("toku", readiness))?.body.reason, "toku_not_configured");
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in priorEnv)) delete process.env[key];
      Object.assign(process.env, priorEnv);
      resetStripeReadinessCache();
    }
  });
});

test("the emergency pause list still covers send, charge, CRM retry and callback routes, never reads", () => {
  for (const path of [
    "/api/admin/stripe/status", "/api/admin/stripe/test-connection",
    "/api/admin/email-templates/send-manual", "/api/admin/whatsapp/send",
    "/api/admin/whatsapp/conversations/synthetic/reply",
    "/api/admin/crm/outbox/process", "/api/admin/crm/outbox/synthetic/retry",
    "/api/webhooks/whatsapp/inbound", "/api/webhooks/whatsapp/status",
    "/api/auth/forgot-password",
  ]) {
    assert.equal(isMigrationBlockedAction(path.endsWith("/status") && path.includes("stripe") ? "GET" : "POST", path), true, path);
  }
  assert.equal(isMigrationBlockedAction("GET", "/api/features"), false);
  assert.equal(isMigrationBlockedAction("GET", "/api/admin/service-readiness"), false);
  assert.equal(isMigrationBlockedAction("PUT", "/api/admin/email-templates/synthetic"), false);
});

test("go-live retirement is a fail-closed startup prerequisite: outbound stays held and workers wait until it commits", async () => {
  const { retirePreSwitchOutboundOnStartup } = await import("./outboundRetirement");
  const { goLiveHoldState, outboundPausedMessage, whenOutboundReleased, GO_LIVE_HOLD_MESSAGE } = await import("../migrationSafety");
  const { runtimeGate } = await import("./toku/adapter");
  await withOutboundLive(async () => {
    let attempts = 0;
    let workersStarted = 0;
    let observedDuringRetire: boolean | undefined;
    const retire = async () => {
      attempts += 1;
      observedDuringRetire = migrationModeEnabled();
      if (attempts === 1) throw new Error("synthetic retirement failure");
    };
    const first = await retirePreSwitchOutboundOnStartup({ force: true, retire, retryMs: 20 });
    assert.equal(first, false);
    assert.equal(observedDuringRetire, true, "outbound is held while retirement runs");
    assert.equal(goLiveHoldState(), "failed");
    assert.equal(migrationModeEnabled(), true, "a failed retirement keeps every outbound path paused");
    assert.throws(() => assertOutboundAllowed("Email"), /paused/);
    assert.equal(runtimeGate(), "migration", "Toku requests stay blocked while held");
    assert.equal(outboundPausedMessage(), GO_LIVE_HOLD_MESSAGE);
    whenOutboundReleased(() => { workersStarted += 1; });
    assert.equal(workersStarted, 0, "workers do not start while held");
    const readiness = await getServiceReadiness({ stripeProbe: async () => { throw new Error("held must not probe Stripe"); } });
    for (const id of ["email", "notifications", "whatsapp", "payments", "toku", "crm"] as const)
      assert.deepEqual([readiness.services[id].state, readiness.services[id].reason], ["turned_off", "go_live_retirement_pending"], id);
    assert.match(serviceReasonText("go_live_retirement_pending", false), /retired/);

    const deadline = Date.now() + 5_000;
    while (goLiveHoldState() !== "none" && Date.now() < deadline) await new Promise(r => setTimeout(r, 10));
    assert.equal(goLiveHoldState(), "none", "the automatic retry lifts the hold after a successful retirement");
    assert.equal(attempts, 2);
    assert.equal(workersStarted, 1, "waiting workers start exactly once after release");
    assert.equal(migrationModeEnabled(), false);
    assert.doesNotThrow(() => assertOutboundAllowed("Email"));
    whenOutboundReleased(() => { workersStarted += 1; });
    assert.equal(workersStarted, 2, "after release, workers start immediately");
  });
});
