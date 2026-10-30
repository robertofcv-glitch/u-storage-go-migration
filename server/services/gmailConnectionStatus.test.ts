import test from "node:test";
import assert from "node:assert/strict";
import { inspectGmailConnection } from "./gmailConnectionStatus";
import { InboxError, type GmailProvider } from "./supportGmailProvider";
import { SUPPORT_MAILBOX } from "@shared/emailInbox";
import { inboxReadinessExplanation } from "@shared/emailInboxReadiness";

const provider = (overrides: Partial<GmailProvider> = {}): GmailProvider => ({
  connections: async () => [{ id: "fixture-gmail", name: "Gmail" }],
  profile: async () => ({ emailAddress: SUPPORT_MAILBOX, historyId: "synthetic" }),
  list: async () => { throw Error("No mailbox reads permitted"); },
  history: async () => { throw Error("No mailbox reads permitted"); },
  get: async () => { throw Error("No mailbox reads permitted"); },
  send: async () => { throw Error("No sending permitted"); },
  ...overrides,
});
const ready = () => Promise.resolve({ connectionId: "fixture-gmail", identityVerified: true,
  sendReady: true, readReady: true, reason: null });
test("storage and approval explanations are distinct in both UI languages", () => {
  for (const es of [true, false]) {
    const missing = inboxReadinessExplanation("shared_store_mismatch", es);
    const permission = inboxReadinessExplanation("shared_store_permission_required", es);
    const intake = inboxReadinessExplanation("intake_approval_required", es);
    const send = inboxReadinessExplanation("sending_approval_required", es);
    assert.equal(new Set([missing, permission, intake, send]).size, 4);
    assert.ok(!inboxReadinessExplanation("private SQL detail", es).includes("private SQL"));
  }
});

test("Gmail health does not depend on installed or enabled application mailbox storage", async () => {
  const missing = await inspectGmailConnection(provider(), async () => { throw Error("private database detail"); });
  assert.equal(missing.isConnected, true);
  assert.equal(missing.primaryEmail, SUPPORT_MAILBOX);
  assert.equal(missing.sendReady, false);
  assert.equal(missing.error, "SHARED_STORE_UNAVAILABLE");
  const paused = await inspectGmailConnection(provider(), async () => ({
    ...(await ready()), sendReady: false, readReady: false, reason: "prelaunch_paused",
  }));
  assert.equal(paused.isConnected, true);
  assert.equal(paused.sendReady, false);
  assert.equal(paused.error, "prelaunch_paused");
});
test("storage failures remain actionable without claiming Gmail disconnected", async () => {
  for (const [code, expected] of [["42P01", "SHARED_STORE_SCHEMA_REQUIRED"],
    ["42703", "SHARED_STORE_SCHEMA_REQUIRED"], ["42501", "SHARED_STORE_PERMISSION_REQUIRED"],
    ["25006", "SHARED_STORE_PERMISSION_REQUIRED"]]) {
    const status = await inspectGmailConnection(provider(), async () => { throw { code, message: "private SQL detail" }; });
    assert.equal(status.isConnected, true);
    assert.equal(status.error, expected);
    assert.equal(status.readReady, false);
    assert.equal(status.sendReady, false);
    assert.ok(!JSON.stringify(status).includes("private SQL"));
  }
});
test("current provider identity and binding override stale saved verification", async () => {
  const changed = await inspectGmailConnection(provider(), async () => ({ ...(await ready()), connectionId: "old-binding" }));
  assert.equal(changed.isConnected, true);
  assert.equal(changed.mailboxReady, false);
  assert.equal(changed.sendReady, false);
  assert.equal(changed.error, "CONNECTION_CHANGED");
  const wrong = await inspectGmailConnection(provider({ profile: async () => ({ emailAddress: "private@example.test", historyId: "synthetic" }) }), ready);
  assert.equal(wrong.isConnected, false);
  assert.equal(wrong.primaryEmail, null);
  assert.equal(wrong.error, "WRONG_MAILBOX");
  const revoked = await inspectGmailConnection(provider({ profile: async () => { throw new InboxError("PROVIDER_PERMISSION", "private", 401); } }), ready);
  assert.equal(revoked.isConnected, false);
  assert.equal(revoked.error, "PROVIDER_PERMISSION");
});
test("missing or ambiguous attachments cannot report a connected authorized mailbox", async () => {
  for (const connections of [[], [{ id: "a", name: "A" }, { id: "b", name: "B" }]]) {
    const status = await inspectGmailConnection(provider({ connections: async () => connections,
      profile: async () => { throw Error("Must not select arbitrary account"); } }), ready);
    assert.equal(status.isConnected, false);
    assert.equal(status.sendReady, false);
  }
  const status = await inspectGmailConnection(provider(), ready);
  assert.equal(status.isConnected, true);
  assert.equal(status.sendReady, true);
  assert.equal(status.error, undefined);
});
