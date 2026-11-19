import { eq } from "drizzle-orm";
import { db } from "../../db";
import { tokuOperations } from "@shared/schema";
import { TOKU_API_VERSION, TOKU_EVENTS } from "@shared/toku";
import { migrationModeEnabled } from "../../migrationSafety";
import { requireFinanceAuthority } from "../quoteFinance";
import { durableDelivery } from "../durableDelivery";
import { audit, hashPayload } from "./links";
import { canonicalOrigin, runtimeGate, tokuAdapter, TokuError } from "./adapter";

function registrationTarget() {
  try {
    const webhookUrl = canonicalOrigin() + "/api/webhooks/toku";
    const key = "toku:webhook-registration:" + hashPayload({ accountId: process.env.TOKU_ACCOUNT_ID, webhookUrl });
    return { webhookUrl, key };
  } catch { return null; }
}
async function requireRegistrationAuthority(actorId: string) {
  try { await requireFinanceAuthority(actorId, "approve"); }
  catch (error: any) {
    if (error?.status === 403) throw new TokuError("super_admin_required", 403);
    throw error;
  }
}

// Local evidence only. Opening Payments must not contact Toku or expose secrets.
export async function tokuSetupStatus() {
  const target = registrationTarget();
  const operation = target ? await db.query.tokuOperations.findFirst({ where: eq(tokuOperations.key, target.key) }) : null;
  return {
    prerequisites: {
      apiKey: !!process.env.TOKU_API_KEY,
      accountId: !!process.env.TOKU_ACCOUNT_ID,
      webhookRegistered: operation?.state === "accepted" && !!operation.providerId,
      webhookSecret: !!process.env.TOKU_WEBHOOK_SECRET,
      migrationOff: !migrationModeEnabled(),
      outboundApproved: process.env.TOKU_OUTBOUND_APPROVED === "true" && !!process.env.TOKU_ACTIVATION_EVIDENCE,
    },
    accountId: process.env.TOKU_ACCOUNT_ID || null,
    webhookUrl: target?.webhookUrl || null,
    registrationState: operation?.state || "not_registered",
    blockedReason: runtimeGate() || (!target ? "canonical_origin_required"
      : process.env.NODE_ENV !== "production" ? "published_app_required" : null),
  };
}

// Explicit owner action, not a worker operation. A committed intent and the
// existing durable delivery claim protect the provider-accepted/crashed window.
// Secrets exist only in this request's memory; never in payloads or the ledger.
export async function registerTokuWebhook(actorId: string, api = tokuAdapter) {
  await requireRegistrationAuthority(actorId);
  if (runtimeGate()) throw new TokuError("outbound_blocked", 423);
  if (process.env.NODE_ENV !== "production") throw new TokuError("published_app_required", 423);
  const target = registrationTarget();
  if (!target) throw new TokuError("canonical_origin_required", 423);
  const payload = { url: target.webhookUrl, status: "enabled", webhook_version: TOKU_API_VERSION, enabled_events: [...TOKU_EVENTS] };
  const payloadHash = hashPayload(payload);
  const [op] = await db.insert(tokuOperations).values({
    key: target.key, kind: "webhook_register", payload, payloadHash, state: "pending", dryRun: false,
    actorId, approvedBy: actorId, approvedHash: payloadHash, approvedAt: new Date(),
    approvalEvidence: "Explicit super-admin webhook registration confirmation",
  }).onConflictDoNothing().returning();
  if (!op) {
    const old = await db.query.tokuOperations.findFirst({ where: eq(tokuOperations.key, target.key) });
    if (old?.state === "accepted" && old.providerId)
      return { registered: true as const, endpointId: old.providerId, webhookUrl: target.webhookUrl };
    throw new TokuError("registration_needs_review", 409);
  }
  let oneTimeSecret: string | undefined;
  try {
    const endpointId = await durableDelivery("toku", target.key, { hash: payloadHash }, async () => {
      await requireRegistrationAuthority(actorId);
      if (runtimeGate()) throw new TokuError("outbound_blocked", 423);
      await db.update(tokuOperations).set({ state: "sending", attempts: 1, updatedAt: new Date() }).where(eq(tokuOperations.id, op.id));
      const result = await api.call("/webhook_endpoints", "POST", payload);
      if (!result || typeof result.id !== "string" || !/^[A-Za-z0-9_=-]{5,180}$/.test(result.id) ||
        typeof result.secret !== "string" || !result.secret || result.url !== payload.url ||
        result.status !== "enabled" || !Array.isArray(result.enabled_events) ||
        payload.enabled_events.some(event => !result.enabled_events.includes(event)))
        throw new TokuError("registration_needs_review", 409);
      oneTimeSecret = result.secret;
      await db.transaction(async tx => {
        await tx.update(tokuOperations).set({ state: "accepted", providerId: result.id, updatedAt: new Date() }).where(eq(tokuOperations.id, op.id));
        await audit(tx, actorId, "webhook_registered", op.id);
      });
      return result.id;
    });
    return { registered: true as const, endpointId, webhookUrl: target.webhookUrl, secret: oneTimeSecret };
  } catch {
    oneTimeSecret = undefined;
    await db.update(tokuOperations).set({ state: "review", safeError: "registration_needs_review", updatedAt: new Date() }).where(eq(tokuOperations.id, op.id));
    throw new TokuError("registration_needs_review", 409);
  }
}
