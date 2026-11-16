import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, inQuoteCommercialTransaction } from "./db";
import { quoteActivityLog, quotes, users } from "@shared/schema";
import { quoteFollowupAttempts } from "@shared/quoteFinanceSchema";
import { manualActivityCommand, manualActivityStates } from "@shared/quoteManualActivity";
import { requireAuth, requireAdmin, requireAdminPermission, getCallerUserId, getPlatformAdminAccess } from "./authMiddleware";
import { requireQuoteViewing } from "./quoteViewingAccess";
import { assertDraftOpen } from "./services/assistedDraftClosure";
import { setAuditActor } from "./services/quoteLifecycle";
import { fingerprint } from "./services/durableDelivery";
import { hasPlatformManagement } from "@shared/platformAdmin";
import { paymentLinkRecords, recordPaymentLink } from "./services/quotePaymentLinkRecords";
import { administrativeProgression, advanceQuoteWithoutSending } from "./services/quoteAdministrativeProgression";

const actionType = "quote.manual_activity";
function fail(message: string, status = 409): never { throw Object.assign(new Error(message), { status }); }
export async function recordManualActivity(quoteId: string, actorId: string, raw: unknown) {
  const command = manualActivityCommand.parse(raw);
  await assertDraftOpen(quoteId);
  return inQuoteCommercialTransaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + quoteId}, 0))`);
    await setAuditActor(tx, actorId, command.reason || "Manual quote activity");
    const [quote] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for("update");
    if (!quote) fail("Quote not found", 404);
    if (quote.isPartial) fail("Submit the quote before recording activity");
    if (command.expectedCustomerId !== undefined && command.expectedCustomerId !== (quote.userId || quote.leadCustomerId || null))
      fail("The quote customer changed; refresh before recording activity");
    // The quote lock serializes retries and correction races, including writers
    // on separate processes; no schema changes or runtime DDL are needed.
    const rows = await tx.select().from(quoteActivityLog).where(and(eq(quoteActivityLog.quoteId, quoteId), eq(quoteActivityLog.actionType, actionType)));
    const prior = rows.find(row => (row.metadata as any)?.key === command.key);
    const hash = fingerprint(command);
    if (prior) {
      if ((prior.metadata as any)?.hash !== hash || prior.actorId !== actorId) fail("Activity key already used with different content or actor");
      return prior;
    }
    let customerId = quote.userId || quote.leadCustomerId || null;
    if (command.targetId) {
      const target = rows.find(row => row.id === command.targetId);
      if (!target || (target.metadata as any)?.operation === "void") fail("Original manual activity not found", 404);
      if (rows.some(row => (row.metadata as any)?.targetId === target.id)) fail("Activity already corrected or voided; refresh history");
      customerId = (target.metadata as any)?.customerId || null;
    }
    if (command.activity?.followupAttemptId) {
      const [attempt] = await tx.select().from(quoteFollowupAttempts).where(and(
        eq(quoteFollowupAttempts.id, command.activity.followupAttemptId), eq(quoteFollowupAttempts.quoteId, quoteId)));
      if (!attempt || command.activity.type !== "follow_up" ||
          command.activity.channel !== attempt.channel || (command.activity.outcome !== attempt.outcome && command.activity.outcome !== "recorded"))
        fail("Linked follow-up evidence must belong to this quote and match the recorded channel and outcome");
      const linked = rows.find(row => (row.metadata as any)?.followupAttemptId === attempt.id &&
        !rows.some(other => (other.metadata as any)?.targetId === row.id));
      if (linked && linked.id !== command.targetId) fail("This follow-up evidence is already linked to an active activity");
    }
    const [actor] = await tx.select({ name: users.fullName, email: users.email }).from(users).where(eq(users.id, actorId));
    const [row] = await tx.insert(quoteActivityLog).values({
      quoteId, actionType, actorId, actorType: "admin", actorName: actor?.name || actor?.email || null,
      description: command.operation === "void" ? "Voided manual activity" : command.operation === "correct" ? "Corrected manual activity" : "Recorded manual activity",
      metadata: { ...command.activity, operation: command.operation, targetId: command.targetId, reason: command.reason,
        customerId, key: command.key, hash,
        // No follow-up ledger insert: authoritative contact evidence remains
        // revision-bound and must use the existing follow-up command.
        policyEvidence: false },
    }).returning();
    if (command.targetId && quote.finalReview?.callSummary?.activityId === command.targetId) {
      // Correction/void is append-only in history, while readiness uses the active evidence.
      const callSummary = { activityId: row.id, text: command.operation === "void" ? "" : command.activity!.notes,
        actorId, actorName: actor?.name || actor?.email || null, recordedAt: row.createdAt!.toISOString() };
      await tx.update(quotes).set({ finalReview: { ...quote.finalReview, callSummary }, updatedAt: new Date() }).where(eq(quotes.id, quoteId));
    }
    return row;
  });
}
export function quoteManualActivityRouter() {
  const router = Router();
  router.use("/admin/quotes/:quoteId/administrative-progression", requireAuth, requireAdmin, requireQuoteViewing);
  router.get("/admin/quotes/:quoteId/administrative-progression", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const access = await getPlatformAdminAccess(getCallerUserId(req)!, (req as any).session?.activePlatformRole);
      res.json({ ...await administrativeProgression(req.params.quoteId),
        canManage: hasPlatformManagement(access.effectivePermissions, "action:quotes:manage") });
    } catch (error: any) { res.status(error.status || 503).json({ message: "No se pudo verificar el avance administrativo." }); }
  });
  router.post("/admin/quotes/:quoteId/administrative-progression", requireAdminPermission("canManageQuotes"), async (req, res) => {
    try { res.json(await advanceQuoteWithoutSending(req.params.quoteId, getCallerUserId(req)!, req.body)); }
    catch (error: any) {
      res.status(error.name === "ZodError" ? 400 : error.status || 503).json({
        message: error.name === "ZodError" ? "Confirma que entiendes que no se enviará correo." :
          error.status ? error.message : "No se pudo guardar el avance. Consulta el estado antes de reintentar.",
      });
    }
  });
  router.use("/admin/quotes/:quoteId/payment-link-records", requireAuth, requireAdmin, requireQuoteViewing);
  router.get("/admin/quotes/:quoteId/payment-link-records", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const access = await getPlatformAdminAccess(getCallerUserId(req)!, (req as any).session?.activePlatformRole);
      res.json({ records: await paymentLinkRecords(req.params.quoteId),
        canManage: hasPlatformManagement(access.effectivePermissions, "action:quotes:manage") });
    } catch (error: any) {
      res.status(error.status || 503).json({ message: "No se pudieron cargar las referencias de pago." });
    }
  });
  router.post("/admin/quotes/:quoteId/payment-link-records", requireAdminPermission("canManageQuotes"), async (req, res) => {
    try { res.status(201).json(await recordPaymentLink(req.params.quoteId, getCallerUserId(req)!, req.body)); }
    catch (error: any) {
      res.status(error.name === "ZodError" ? 400 : error.status || 503).json({
        message: error.name === "ZodError" ? "Revisa el enlace HTTPS y las fechas. Tus datos se conservan." :
          error.status ? error.message : "No se pudo guardar la referencia. Tus datos se conservan; reintenta.",
      });
    }
  });
  router.use("/admin/quotes/:quoteId/manual-activities", requireAuth, requireAdmin, requireQuoteViewing);
  router.get("/admin/quotes/:quoteId/manual-activities", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      await assertDraftOpen(req.params.quoteId);
      const [quote] = await db.select().from(quotes).where(eq(quotes.id, req.params.quoteId));
      if (!quote) return res.status(404).json({ message: "Quote not found" });
      const access = await getPlatformAdminAccess(getCallerUserId(req)!, (req as any).session?.activePlatformRole);
      const activities = await db.select().from(quoteActivityLog).where(and(eq(quoteActivityLog.quoteId, quote.id), eq(quoteActivityLog.actionType, actionType)))
        .orderBy(sql`${quoteActivityLog.createdAt} desc`, quoteActivityLog.id);
      // Optional finance metadata must not prevent activity recording on older
      // quotes. Its failure is explicit and never evidence of no follow-ups.
      let followupAttempts: any[] = [], followupEvidenceAvailable = true;
      try { followupAttempts = await db.select().from(quoteFollowupAttempts).where(eq(quoteFollowupAttempts.quoteId, quote.id)); }
      catch { followupEvidenceAvailable = false; }
      res.json({ customerId: quote.userId || quote.leadCustomerId || null,
        canManage: !quote.isPartial && hasPlatformManagement(access.effectivePermissions, "action:quotes:manage"),
        activities: manualActivityStates(activities), followupAttempts, followupEvidenceAvailable });
    } catch (error: any) { res.status(error.status || 503).json({ message: "Activity is unavailable" }); }
  });
  router.post("/admin/quotes/:quoteId/manual-activities", requireAdminPermission("canManageQuotes"), async (req, res) => {
    try { res.status(201).json(await recordManualActivity(req.params.quoteId, getCallerUserId(req)!, req.body)); }
    catch (error: any) { res.status(error.name === "ZodError" ? 400 : error.status || 503).json({ message: error.status || error.name === "ZodError" ? error.message : "Activity could not be saved" }); }
  });
  return router;
}
