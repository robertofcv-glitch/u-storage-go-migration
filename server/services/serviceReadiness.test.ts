import assert from "node:assert/strict";
import test from "node:test";
import { serviceReadiness } from "../../shared/serviceReadiness";
import { audioConfigured, getServiceReadiness } from "./serviceReadiness";
import { db } from "../db";
import { emailConfig } from "@shared/schema";
import { isMigrationBlockedAction } from "../migrationSafety";

test("credentials, unverified live proof, disabled state and migration are independent", () => {
  const paused = serviceReadiness("present", "synthetic", true);
  assert.equal(paused.credentials, "present");
  assert.equal(paused.liveProof, "unverified");
  assert.equal(paused.available, false);
  assert.equal(paused.reason, "migration_paused");
  assert.equal(serviceReadiness("present", "synthetic", false).reason, "approval_required");
  assert.equal(serviceReadiness("missing", "synthetic", false).reason, "not_configured");
  assert.equal(serviceReadiness("unknown", "synthetic", false).reason, "configuration_unknown");
  assert.equal(serviceReadiness("present", "synthetic", false, false).reason, "disabled");
});

test("Claude or incomplete managed OpenAI configuration never enables audio", () => {
  assert.equal(audioConfigured({ ANTHROPIC_API_KEY: "synthetic" }), false);
  assert.equal(audioConfigured({ AI_INTEGRATIONS_OPENAI_API_KEY: "synthetic" }), false);
  assert.equal(audioConfigured({ AI_INTEGRATIONS_OPENAI_BASE_URL: "https://synthetic.invalid" }), false);
  assert.equal(audioConfigured({ AI_INTEGRATIONS_OPENAI_API_KEY: "synthetic", AI_INTEGRATIONS_OPENAI_BASE_URL: "https://synthetic.invalid" }), true);
});

test("readiness never creates missing email configuration or returns secret fields", async () => {
  const before = await db.select().from(emailConfig);
  const result = await getServiceReadiness();
  const after = await db.select().from(emailConfig);
  assert.deepEqual(after, before);
  assert.equal(result.migrationBlocked, true);
  for (const state of Object.values(result.services)) {
    assert.deepEqual(Object.keys(state).sort(), [
      "available", "credentialSource", "credentials", "enabled", "liveProof", "migrationBlocked", "reason",
    ].sort());
    assert.equal(state.liveProof, "unverified");
  }
});

test("migration rejects repeated send, charge, CRM retry and callback operations before work", () => {
  for (const path of [
    "/api/admin/stripe/status", "/api/admin/stripe/test-connection",
    "/api/admin/email-templates/send-manual", "/api/admin/whatsapp/send",
    "/api/admin/whatsapp/conversations/synthetic/reply",
    "/api/admin/crm/outbox/process", "/api/admin/crm/outbox/synthetic/retry",
    "/api/webhooks/whatsapp/inbound", "/api/webhooks/whatsapp/status",
    "/api/auth/forgot-password",
  ]) {
    for (let duplicate = 0; duplicate < 2; duplicate++) {
      assert.equal(isMigrationBlockedAction(path.endsWith("/status") && path.includes("stripe") ? "GET" : "POST", path), true, path);
    }
  }
  assert.equal(isMigrationBlockedAction("GET", "/api/features"), false);
  assert.equal(isMigrationBlockedAction("GET", "/api/admin/service-readiness"), false);
  assert.equal(isMigrationBlockedAction("PUT", "/api/admin/email-templates/synthetic"), false);
});
