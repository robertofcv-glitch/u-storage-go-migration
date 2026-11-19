import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { type AddressInfo } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { readFile } from "node:fs/promises";
import express from "express";
import { clerkClient } from "@clerk/express";
import Twilio from "twilio";
import { eq } from "drizzle-orm";
import {
  conversations, deliveryOperations, freshLaunchState, platformRoleModules, platformRoles, userRoles,
  whatsappConfig, whatsappConversations, whatsappMessages, whatsappStatusReceipts,
} from "@shared/schema";
import { WHATSAPP_CLOUD_SETTINGS as settings, WHATSAPP_CLOUD_TARGET as target, WHATSAPP_CLOUD_WEBHOOK as webhook } from "@shared/whatsappCloud";
import { db, pool } from "./db";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { registerRoutes } from "./routes";
import { registerWhatsappCloudWebhook } from "./whatsappCloudWebhook";
import { requestLogging, installPrivateConsole } from "./privateLogging";
import { cloudWindowOpen, CLOUD_WINDOW_MS } from "./services/whatsappCloudInbox";
import { sendTemplateMessage, sendTextMessage, setTwilioCredentials } from "./services/whatsappService";
import { storage } from "./storage";

const from = "5215550000100";
const appSecret = "synthetic-app-secret-not-a-real-credential";
const accessToken = "synthetic-api-token-not-a-real-credential";
const verifyToken = "synthetic-verify-token-not-a-real-credential";
const body = "Synthetic inbound – ñ";
const adminInbox = "/api/admin/whatsapp/conversations";
const selection = { provider: "meta_cloud", metaAppId: target.metaAppId, metaWabaId: target.metaWabaId,
  metaPhoneId: target.metaPhoneId, metaGraphVersion: null };
const inbound = (id: string, at = Date.now(), phone = from) => ({
  id: `wamid.${id}`, from: phone, type: "text", timestamp: String(Math.floor(at / 1000)), text: { body },
});
function packet(data: object, phoneId = target.metaPhoneId, wabaId = target.metaWabaId) {
  return { object: "whatsapp_business_account", entry: [{ id: wabaId, changes: [{
    field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: phoneId }, ...data },
  }] }] };
}

test("the Meta customer window uses provider time and excludes the exact boundary and future times", () => {
  const now = 1_800_000_000_000;
  assert.equal(cloudWindowOpen(new Date(now - CLOUD_WINDOW_MS + 1), now), true);
  assert.equal(cloudWindowOpen(new Date(now - CLOUD_WINDOW_MS), now), false);
  assert.equal(cloudWindowOpen(new Date(now - CLOUD_WINDOW_MS - 1), now), false);
  assert.equal(cloudWindowOpen(new Date(now + 1), now), false);
  assert.equal(cloudWindowOpen(null, now), false);
});

test("isolated WhatsApp Cloud settings, signed inbound and manual reply round trip preserve Twilio", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_whatsapp_cloud_test_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async (actor: string) => ({ status: "active", userId: actor }));
  mock.method(clerkClient.users, "getUser", async (actor: string) => ({ id: actor, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: actor === "root" ? INITIAL_ADMIN_EMAIL : `fixture-${actor}@u-storagelogistics.com`, verification: { status: "verified" } }] }));

  const app = express();
  app.use(requestLogging);
  registerWhatsappCloudWebhook(app);
  app.use(express.json());
  app.use((req, _res, next) => {
    const actor = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: actor || null, sessionId: actor || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createHttpServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const nativeFetch = globalThis.fetch;
  const prefs: Record<string, string> = {};
  async function request(path: string, method = "GET", payload?: object, actor = "root", headers?: Record<string, string>) {
    const response = await nativeFetch(base + path, { method, headers: {
      "Content-Type": "application/json", Cookie: `fixture_provider=${actor}; ${prefs[actor] || ""}`, ...headers,
    }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) prefs[actor] = cookie.split(";")[0];
    return response;
  }
  const callback = async (data: object, opts: { phone?: string; waba?: string; tampered?: boolean } = {}) => {
    const raw = JSON.stringify(packet(data, opts.phone, opts.waba), null, 1);
    return nativeFetch(base + webhook, { method: "POST", body: raw + (opts.tampered ? " " : ""),
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": `sha256=${createHmac("sha256", appSecret).update(raw).digest("hex")}` } });
  };
  let reads = 0, sends = 0;
  let twilioSends = 0;
  mock.method(Twilio.RequestClient.prototype, "request", async (options: { method: string; uri: string }) => {
    twilioSends++;
    assert.equal(options.method, "post");
    assert.match(options.uri, /^https:\/\/api\.twilio\.com\/.*\/Messages\.json$/);
    return { statusCode: 201, body: { sid: `SM${"c".repeat(32)}`, status: "queued" } };
  });
  let sendMode: "early" | "accept" | "ambiguous" = "early";
  let nextRead: Record<string, unknown> = { id: target.metaPhoneId, display_phone_number: target.displayPhoneNumber,
    verified_name: "Synthetic test number" };
  let nowOffset = 0;
  const realNow = Date.now;
  mock.method(Date, "now", () => realNow() + nowOffset);
  mock.method(globalThis, "fetch", async (input: URL | string, options: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://graph.facebook.com");
    assert.equal(new Headers(options.headers).get("authorization"), `Bearer ${accessToken}`);
    assert.equal(url.pathname.startsWith(`/v27.0/${target.metaPhoneId}`), true);
    if (options.method === "GET") {
      reads++;
      assert.equal(url.searchParams.get("fields"), "id,display_phone_number,verified_name,status");
      return Response.json(nextRead);
    }
    sends++;
    assert.equal(url.pathname, `/v27.0/${target.metaPhoneId}/messages`);
    assert.deepEqual(JSON.parse(String(options.body)), { messaging_product: "whatsapp", recipient_type: "individual",
      to: from, type: "text", text: { body: "Synthetic reply", preview_url: false } });
    if (sendMode === "ambiguous") throw new Error(`Synthetic timeout: ${accessToken}`);
    if (sendMode === "early") assert.equal((await callback({ statuses: [{ id: "wamid.reply1", status: "read" }] })).status, 200);
    return Response.json({ messages: [{ id: `wamid.reply${sends}` }] });
  });
  const logs: string[] = [];
  const restoreLogs = installPrivateConsole(line => logs.push(line));
  const reply = (id: string, key = randomUUID(), fields: object = { body: "Synthetic reply" }, actor = "root") =>
    request(`${adminInbox}/${id}/reply`, "POST", fields, actor, { "Idempotency-Key": key });
  try {
    assert.equal((await request("/api/impersonate/current")).status, 200);
    for (const [actor, permissions] of Object.entries({
      reader: ["module:communication_settings"], inbox: ["module:whatsapp"], other: ["module:settings"],
    })) {
      const identity = await (await request("/api/impersonate/current", "GET", undefined, actor)).json();
      const [role] = await db.insert(platformRoles).values({ slug: `cloud_test_${actor}`, name: actor }).returning();
      await db.insert(platformRoleModules).values(permissions.map(moduleKey => ({ roleId: role.id, moduleKey })));
      await db.insert(userRoles).values(["admin", role.slug].map(role => ({ userId: identity.user.id, role })));
      assert.equal((await request("/api/admin/active-platform-role", "POST", { role: role.slug }, actor)).status, 200);
    }
    assert.equal((await request(settings, "GET", undefined, "other")).status, 403);
    assert.equal((await request(settings, "GET", undefined, "reader")).status, 200);
    assert.equal((await request(settings, "PUT", selection, "reader")).status, 403);
    assert.equal((await request(`${settings}/check`, "POST", undefined, "inbox")).status, 403);
    assert.equal((await request(`${settings}/outbound`, "PUT", { enabled: true, identity: "null" }, "reader")).status, 403);

    // Exercise the approved SQL as an additive change against the previous
    // schema, in this disposable fixture only; legacy routes work before it.
    await pool.query(`alter table whatsapp_messages drop column meta_phone_id, drop column meta_message_id, drop column provider_timestamp;
      alter table whatsapp_config drop column provider, drop column meta_app_id, drop column meta_waba_id, drop column meta_phone_id,
        drop column meta_graph_version, drop column meta_outbound_enabled`);
    assert.equal((await (await request(settings)).json()).schemaReady, false);
    assert.equal((await request(settings, "PUT", selection)).status, 409);
    const [legacy] = await db.insert(whatsappConversations).values({ contactPhone: from, contactName: "Synthetic Twilio thread" }).returning();
    const twilioSid = `SM${"a".repeat(32)}`;
    await storage.upsertWhatsappConfig({ whatsappNumber: "+15550000100", isActive: true });
    await setTwilioCredentials(`AC${"0".repeat(32)}`, "synthetic-twilio-auth-token");
    await storage.createWhatsappMessage({ conversationId: legacy.id, direction: "outbound", body: "Prior Twilio", twilioSid, status: "queued" });
    assert.equal((await storage.getWhatsappMessages(legacy.id))[0].twilioSid, twilioSid);
    await pool.query(await readFile("migrations/0088_whatsapp_cloud.sql", "utf8"));
    const initial = await (await request(settings)).json();
    assert.equal(initial.provider, "twilio");
    assert.equal(initial.schemaReady, true);
    assert.equal(initial.cloud.outboundEnabled, false);
    assert.equal((await request(settings, "PUT", { ...selection, metaOutboundEnabled: true })).status, 400);
    const saved = await (await request(settings, "PUT", selection)).json();
    assert.equal(saved.cloud.connectionReason, "wa_cloud_access_token_required");
    assert.equal(saved.cloud.receivingReason, "wa_cloud_app_secret_required");
    assert.equal((await callback({ messages: [inbound("not_written")] })).status, 503);
    assert.equal((await (await request(`${settings}/check`, "POST")).json()).cloud.connectionReason, "wa_cloud_access_token_required");
    assert.equal(reads, 0);

    process.env.WHATSAPP_CLOUD_APP_SECRET = appSecret;
    process.env.WHATSAPP_CLOUD_VERIFY_TOKEN = verifyToken;
    const handshake = (token: string) => nativeFetch(`${base}${webhook}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=12345`);
    assert.equal((await handshake("wrong")).status, 403);
    assert.equal(await (await handshake(verifyToken)).text(), "12345");
    const oversize = await nativeFetch(base + webhook, { method: "POST", headers: { "Content-Type": "application/json" }, body: "q".repeat(257_000 + 6000) });
    assert.equal(oversize.status, 413);
    for (const opts of [{ tampered: true }, { phone: "999999" }, { waba: "999999" }])
      assert.equal((await callback({ messages: [inbound("wrong")] }, opts)).status, opts.tampered ? 403 : 200);
    assert.equal((await callback({ messages: [{ type: "image", id: "wamid.unsupported" }] })).status, 200);
    assert.equal((await db.select().from(whatsappConversations)).length, 1);

    const incoming = inbound("text1");
    const callbacks = await Promise.all([...Array.from({ length: 8 }, () => callback({ messages: [incoming] })),
      callback({ messages: [inbound("text2", Date.now() - CLOUD_WINDOW_MS - 1000)] })]);
    assert.ok(callbacks.every(response => response.status === 200));
    const list = await (await request(adminInbox, "GET", undefined, "inbox")).json();
    assert.equal(list.length, 2);
    const meta = list.find((thread: any) => thread.metadata?.metaPhoneId === target.metaPhoneId);
    assert.equal(meta.unreadCount, 2);
    const detail = await (await request(`${adminInbox}/${meta.id}`)).json();
    assert.deepEqual(detail.messages.map((message: any) => message.body), [body, body]);
    assert.ok(detail.messages.every((message: any) => message.twilioSid === null && message.providerTimestamp));
    assert.equal((await db.select().from(conversations)).length, 0);
    assert.equal((await reply(meta.id)).status, 503); // preview gate

    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = accessToken;
    const beforeCheck = await db.select().from(whatsappConfig);
    const probed = await Promise.all(Array.from({ length: 4 }, () => request(`${settings}/check`, "POST").then(r => r.json())));
    assert.equal(reads, 1);
    assert.ok(probed.every(p => p.cloud.lastSuccessfulCheck.numberStatus === null && !p.cloud.outboundEnabled));
    const check = probed[0].cloud.lastSuccessfulCheck;
    assert.equal(check.displayName, "Synthetic test number");
    assert.equal(check.displayPhoneNumber, target.displayPhoneNumber);
    assert.ok(Number.isFinite(Date.parse(check.checkedAt)));
    assert.deepEqual(await db.select().from(whatsappConfig), beforeCheck);
    const readiness = await (await request("/api/admin/service-readiness")).json();
    assert.deepEqual(readiness.whatsappCloud.lastSuccessfulCheck, check);
    assert.equal(readiness.whatsappCloud.receivingReason, "wa_cloud_receiving_configured");
    assert.equal(readiness.services.whatsapp.reason, "outbound_paused");
    assert.equal((await (await request("/api/features")).json()).whatsappCloud, undefined);
    assert.equal(reads, 1);
    assert.equal((await request(`${settings}/outbound`, "PUT", { enabled: true, identity: saved.identity })).status, 409);

    // Outbound tests use the synthetic transport in this worker only.
    process.env.MIGRATION_MODE = "false";
    assert.equal((await reply(meta.id)).status, 423);
    assert.equal((await request(`${settings}/outbound`, "PUT", { enabled: true, identity: saved.identity })).status, 200);
    assert.equal((await reply(meta.id, randomUUID(), { body: "Synthetic reply" }, "inbox")).status, 403);
    assert.equal((await reply(legacy.id)).status, 423);
    assert.equal((await reply(meta.id, randomUUID(), { body: "Synthetic reply", mediaUrl: "https://example.test" })).status, 400);
    assert.equal((await request(`${adminInbox}/${meta.id}/reply`, "POST", { body: "Synthetic reply" })).status, 400);
    assert.equal((await request("/api/admin/whatsapp/send", "POST", { to: from, body: "No generic send" })).status, 409);
    await assert.rejects(sendTextMessage(from, "No legacy fallback"), /only replies/i);
    await assert.rejects(sendTemplateMessage(from, "template"), /only replies/i);
    assert.equal(sends, 0);
    assert.equal(twilioSends, 0);

    const sendKey = randomUUID();
    const first = await reply(meta.id, sendKey);
    assert.equal(first.status, 200);
    const firstMessage = await first.json();
    assert.equal(firstMessage.status, "read"); // signed callback arrived before local persistence
    assert.equal(firstMessage.twilioSid, null);
    assert.equal((await (await reply(meta.id, sendKey)).json()).id, firstMessage.id);
    assert.equal(sends, 1);
    for (const status of ["delivered", "failed", "sent", "read"])
      assert.equal((await callback({ statuses: [{ id: "wamid.reply1", status }] })).status, 200);
    assert.equal((await db.select().from(whatsappMessages).where(eq(whatsappMessages.id, firstMessage.id)))[0].status, "read");
    sendMode = "accept";
    const accepted = await (await reply(meta.id)).json();
    assert.equal(accepted.status, "accepted");
    for (const status of ["sent", "failed", "delivered", "sent"]) {
      assert.equal((await callback({ statuses: [{ id: "wamid.reply2", status }] })).status, 200);
      const [message] = await db.select().from(whatsappMessages).where(eq(whatsappMessages.id, accepted.id));
      assert.equal(message.status, status === "sent" && message.status === "delivered" ? "delivered" : status);
    }
    sendMode = "ambiguous";
    const uncertain = randomUUID();
    for (let i = 0; i < 2; i++) {
      const response = await reply(meta.id, uncertain);
      assert.equal(response.status, 409);
      assert.equal((await response.json()).code, "DELIVERY_NEEDS_REVIEW");
    }
    assert.equal(sends, 3);
    assert.equal((await db.select().from(deliveryOperations)).filter(row => row.provider === "meta_cloud" && row.state === "review").length, 1);

    // A late callback with an old timestamp never opens the window.
    const expiredPhone = "5215550000101";
    assert.equal((await callback({ messages: [inbound("old", Date.now() - CLOUD_WINDOW_MS, expiredPhone)] })).status, 200);
    const expired = (await (await request(adminInbox)).json()).find((thread: any) => thread.contactPhone === expiredPhone);
    assert.equal((await (await reply(expired.id)).json()).reason, "wa_cloud_window_closed");
    assert.equal(sends, 3);

    nowOffset = 16_000;
    nextRead = { id: target.metaPhoneId, status: "CONNECTED", display_phone_number: target.displayPhoneNumber };
    assert.equal((await (await request(`${settings}/check`, "POST")).json()).cloud.lastSuccessfulCheck.numberStatus, "CONNECTED");
    nowOffset = 32_000;
    nextRead = { id: "1111111111", error: accessToken };
    const badCheck = await (await request(`${settings}/check`, "POST")).json();
    assert.equal(badCheck.cloud.connectionReason, "wa_cloud_identity_mismatch");
    assert.equal(badCheck.cloud.lastSuccessfulCheck.numberStatus, "CONNECTED");
    assert.equal(badCheck.cloud.outboundReason, "wa_cloud_reply_ready"); // diagnostic evidence is not permission

    const changed = await (await request(settings, "PUT", { ...selection, metaPhoneId: "1111111111", metaGraphVersion: "v26.0" })).json();
    assert.equal(changed.cloud.outboundEnabled, false);
    assert.equal(changed.cloud.lastSuccessfulCheck, null);
    assert.equal((await request(`${settings}/outbound`, "PUT", { enabled: true, identity: saved.identity })).status, 409);
    assert.equal((await callback({ statuses: [{ id: "wamid.reply2", status: "read" }] })).status, 200);
    assert.equal((await db.select().from(whatsappMessages).where(eq(whatsappMessages.id, accepted.id)))[0].status, "delivered");
    assert.equal((await callback({ messages: [incoming] }, { phone: "1111111111" })).status, 200);
    assert.equal((await db.select().from(whatsappMessages).where(eq(whatsappMessages.metaMessageId, incoming.id))).length, 2);

    // Switch back without modifying the Twilio identity or records. Its signed
    // callbacks continue to use the original stores and never touch Meta.
    assert.equal((await request(settings, "PUT", { ...selection, provider: "twilio" })).status, 200);
    assert.equal((await reply(meta.id)).status, 423);
    const twilioCallback = async (path: string, fields: Record<string, string>) => {
      const signature = Twilio.getExpectedTwilioSignature("synthetic-twilio-auth-token", base + path, fields);
      return request(path, "POST", fields, "root", { "X-Twilio-Signature": signature });
    };
    assert.equal((await twilioCallback("/api/webhooks/whatsapp/status", { MessageSid: twilioSid, MessageStatus: "delivered" })).status, 200);
    assert.equal((await storage.getWhatsappMessages(legacy.id))[0].status, "delivered");
    assert.equal((await twilioCallback("/api/webhooks/whatsapp/inbound", { MessageSid: `SM${"b".repeat(32)}`, From: `whatsapp:+${from}`,
      To: "whatsapp:+15550000100", Body: "Synthetic legacy callback" })).status, 200);
    assert.equal((await db.select().from(conversations)).length, 1);
    assert.equal((await db.select().from(whatsappStatusReceipts)).filter(row => row.sid === twilioSid).length, 1);
    const twilioReply = await reply(legacy.id);
    assert.equal(twilioReply.status, 200);
    assert.equal((await twilioReply.json()).twilioSid, `SM${"c".repeat(32)}`);
    assert.equal(twilioSends, 1);
    assert.equal(sends, 3);
  } finally {
    restoreLogs();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
    mock.restoreAll();
  }
  assert.ok(logs.some(line => line.includes(webhook)));
  for (const value of [accessToken, appSecret, verifyToken, body, "hub.verify_token"])
    assert.equal(logs.some(line => line.includes(value)), false, value);
});
