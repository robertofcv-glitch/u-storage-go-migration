import type { RequestHandler } from "express";
import { Router } from "express";
import { Pool } from "pg";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { quotes, guestQuoteSubmissions, inventoryItems, quoteServices, services } from "@shared/schema";
import { quoteAccessCopy, quoteAccessRequestSchema, quoteContactEmailSchema, validQuoteSubmission } from "@shared/quoteSubmission";
import { getActiveUserId } from "./authMiddleware";
import { isAuthenticated } from "./clerkAuth";
import { storage } from "./storage";
import { clientWorkspace, assertClientCompanyAssociation, ClientWorkspaceError } from "./clientWorkspace";
import { resolveQuoteEligibility, QuoteEligibilityError } from "./services/quoteEligibilityService";
import { prepareQuoteIdentity } from "./quoteAccessIdentity";
import { logEvent } from "./privateLogging";
import { enqueuePreQuoteReceipts, preQuoteEmailAvailability, wakePreQuoteNotificationWorker } from "./services/preQuoteNotifications";
import { validateAncillarySubmission } from "./services/ancillaryServices";
import { assertProspectWriteReady, sendQuoteSavingUnavailable } from "./services/quoteProspectReadiness";
import { chargeGuestSubmission, chargeDraftCreation, sendQuoteBudgetError } from "./services/quoteAbuseBudgets";
import { storageReceipt } from "./services/submittedStorage";
import { assertDraftOpen, AssistedDraftError } from "./services/assistedDraftClosure";
import { quoteAcquisitionUpdate } from "./services/quoteAttribution";
import { readQuoteAcquisition, writeQuoteAcquisition } from "./services/quoteAcquisitionMetadata";
import { writeCampaignEvidence } from "./services/campaignEvidence";
import { readExistingStorageMetadata } from "./services/existingStorageMetadata";
import type { AncillaryService } from "@shared/ancillaryServices";

const copyFor = (req: any) => quoteAccessCopy[req.get("accept-language")?.startsWith("en") ? "en" : "es"];
// Lock waiters must not exhaust the storage pool that the winning request
// needs to finish. This pool executes advisory-lock statements only.
const draftLockPool = new Pool({
  connectionString: process.env.DATABASE_URL, max: 4,
  connectionTimeoutMillis: 10_000, statement_timeout: 15_000,
  idleTimeoutMillis: 100,
});

/** Serializes saves and finalization for one draft, across processes.
 * The dedicated connection holds a lock only; ordinary storage keeps its own
 * transactions. Release on both successful response and disconnected client.
 */
export const lockQuoteDraft: RequestHandler = async (req, res, next) => {
  const sessionId = req.body?.quoteSessionId;
  if (typeof sessionId !== "string" || sessionId.length < 16 || sessionId.length > 200) {
    res.status(400).json({ message: copyFor(req).invalid }); return;
  }
  let client;
  try {
    await assertProspectWriteReady();
    client = await draftLockPool.connect();
    await client.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [`quote-draft:${sessionId}`]);
    const heldClient = client;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      void heldClient.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [`quote-draft:${sessionId}`])
        .then(() => heldClient.release(), () => heldClient.release(true));
    };
    // Response close can happen while work is in progress; keep the lock until
    // the handler explicitly finishes, not merely until the browser disconnects.
    (res.locals as any).releaseQuoteDraft = release;
    next();
  } catch (error) {
    if (sendQuoteSavingUnavailable(res, error)) return;
    logEvent("quote.persistence_failed", { error, quoteStage: "draft-lock", status: 503 }, "error");
    client?.release(true);
    res.status(503).json({ message: copyFor(req).unavailable });
  }
};

/** Normalize session retries to the full update path (including inventory). */
export const resolvePartialQuoteRetry: RequestHandler = async (req, res, next) => {
  try {
    const bySession = await storage.getQuoteBySessionId(req.body.quoteSessionId);
    if (bySession && req.body.id && bySession.id !== req.body.id) {
      res.status(403).json({ message: copyFor(req).denied });
      (res.locals as any).releaseQuoteDraft?.(); return;
    }
    if (bySession) await assertDraftOpen(bySession.id);
    if (bySession) req.body.id = bySession.id;
    if (!bySession && !req.body.id) await chargeDraftCreation(req, res);
    next();
  } catch (error) {
    (res.locals as any).releaseQuoteDraft?.();
    if (error instanceof AssistedDraftError) {
      res.status(error.status).json({ code: error.code, message: error.message }); return;
    }
    if (sendQuoteBudgetError(res, error)) return;
    logEvent("quote.persistence_failed", { error, quoteStage: "draft-lookup", status: 503 }, "error");
    (res.locals as any).releaseQuoteDraft?.();
    res.status(503).json({ message: copyFor(req).unavailable });
  }
};

export const finalizeQuote: RequestHandler = async (req, res) => {
  try {
    const userId = getActiveUserId(req);
    const verifiedEmail = (req as any).clerkVerifiedEmail as string | undefined;
    const companyId = userId ? (await clientWorkspace(req, true)).companyId : null;
    const emailAvailability = await preQuoteEmailAvailability();
    const receipt = await db.transaction(async tx => {
      const [quote] = await tx.select().from(quotes).where(eq(quotes.id, req.params.id)).for("update");
      if (!quote || quote.quoteOrigin === "assisted" || quote.quoteSessionId !== req.body.quoteSessionId ||
          (quote.userId && quote.userId !== userId)) return null;
      await assertDraftOpen(quote.id);
      const [submission] = await tx.select().from(guestQuoteSubmissions).where(eq(guestQuoteSubmissions.quoteId, quote.id));
      // A retry receives a receipt, never the private quote or inventory.
      if (!quote.isPartial) return submission || quote.userId === userId
        ? storageReceipt(quote) : null;
      const ancillary = await validateAncillarySubmission(tx, quote);
      const inventory = await tx.select().from(inventoryItems).where(eq(inventoryItems.quoteId, quote.id));
      const requestedServices = await tx.select({ name: services.name, nameEs: services.nameEs })
        .from(quoteServices).innerJoin(services, eq(services.id, quoteServices.serviceId))
        .where(eq(quoteServices.quoteId, quote.id)).orderBy(services.id);
      const measuredQuote = await readExistingStorageMetadata(quote, tx);
      if (!validQuoteSubmission(measuredQuote, inventory, !quote.userId)) throw new Error("INVALID_SUBMISSION");
      await resolveQuoteEligibility({isPartial:false}, quote, tx, true);
      await chargeGuestSubmission(tx, req, res);
      const contactEmail = quoteContactEmailSchema.safeParse(quote.contactEmail);
      // Session possession may submit an unowned draft, but may not claim it.
      const canClaim = Boolean(userId && verifiedEmail && contactEmail.success && verifiedEmail === contactEmail.data);
      const ownerId = quote.userId || (canClaim ? userId : null);
      const { quoteInventoryLoad } = await import("./services/inventoryLoad");
      const inventoryLoad = await quoteInventoryLoad(quote, inventory, tx, true);
      const submittedAt = new Date();
      const { acquisition, campaignEvidence, ...legacyAttribution } = await quoteAcquisitionUpdate(
        await readQuoteAcquisition(quote, tx), req.body, tx);
      await writeQuoteAcquisition(quote.id, acquisition, tx);
      if (campaignEvidence !== undefined) await writeCampaignEvidence(quote.id, campaignEvidence, tx);
      await tx.update(quotes).set({
        isPartial: false, workflowMode: "dispatch",
        ...legacyAttribution,
        finalReview: { ...quote.finalReview, inventoryLoad },
        // Unverified intake must not trigger partner solicitation.
        workflowStatus: ownerId ? "solicited" : "intake",
        userId: ownerId, companyId: quote.companyId || (ownerId ? companyId : null), updatedAt: submittedAt,
      }).where(eq(quotes.id, quote.id));
      if (!quote.userId && contactEmail.success) {
        await tx.insert(guestQuoteSubmissions).values({
          quoteId: quote.id, contactEmail: contactEmail.data,
          ...(ownerId ? { claimedAt: new Date() } : {}),
        });
      }
      await enqueuePreQuoteReceipts(tx, quote,
        req.get("accept-language")?.startsWith("en") ? "en" : "es", emailAvailability, {
          inventory: inventory.map(item => ({ itemName: item.itemName, quantity: item.quantity })),
          services: [...requestedServices, ...ancillary.selected.map((service: AncillaryService) => ({
            name: service.name, nameEs: service.nameEs,
            items: Object.entries(service.itemQuantities || {}).map(([id, quantity]) => {
              const item = service.items!.find(item => item.id === id)!;
              return { name: item.name, nameEs: item.nameEs, quantity };
            }),
          }))],
        });
      return storageReceipt({ ...quote, updatedAt: submittedAt });
    });
    if (!receipt) { res.status(403).json({ message: copyFor(req).denied }); return; }
    res.once("finish", wakePreQuoteNotificationWorker);
    res.set("Cache-Control", "no-store").json(receipt);
  } catch (error) {
    if (error instanceof AssistedDraftError) {
      res.status(error.status).json({ code: error.code, message: error.message }); return;
    }
    if (sendQuoteBudgetError(res, error)) return;
    if ((error as any)?.code === "ADD_ON_CONFIGURATION") {
      res.status((error as any).status || 409).json({ message: (error as Error).message, code: "ADD_ON_CONFIGURATION" });
      return;
    }
    if(error instanceof QuoteEligibilityError) {
      res.status(error.status).json({ok:false,code:error.code,message:error.message,...error.details}); return;
    }
    const invalid = error instanceof Error && error.message === "INVALID_SUBMISSION";
    if (!invalid) logEvent("quote.persistence_failed", { error, quoteStage: "submit", status: 503 }, "error");
    res.status(invalid ? 422 : 503).json({ message: invalid ? copyFor(req).invalid : copyFor(req).unavailable });
  } finally {
    (res.locals as any).releaseQuoteDraft?.();
  }
};

export function quoteAccessRouter() {
  const router = Router();
  router.post("/quote-access/prepare", prepareQuoteIdentity);
  router.post("/quote-access/claim", isAuthenticated, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const parsed = quoteAccessRequestSchema.safeParse(req.body);
    const userId = getActiveUserId(req);
    const verifiedEmail = (req as any).clerkVerifiedEmail as string | undefined;
    if (!parsed.success || !userId || parsed.data.email !== verifiedEmail) {
      res.status(403).json({ message: copyFor(req).denied }); return;
    }
    try {
      const destination = await db.transaction(async tx => {
        const [quote] = await tx.select().from(quotes).where(eq(quotes.quoteNumber, parsed.data.reference)).for("update");
        if (!quote || quote.isPartial) return null;
        // Existing owners can return, but contact-email matches never replace one.
        if (quote.userId) {
          if (quote.userId !== userId) return null;
          if (quote.companyId) {
            try { await assertClientCompanyAssociation(userId, quote.companyId); }
            catch (error) { if (error instanceof ClientWorkspaceError) return null; throw error; }
            return { quoteId: quote.id, workspace: quote.companyId };
          }
          return { quoteId: quote.id };
        }
        if (quote.companyId) return null; // Contact matching never creates company authority.
        const [submission] = await tx.select().from(guestQuoteSubmissions)
          .where(and(eq(guestQuoteSubmissions.quoteId, quote.id), eq(guestQuoteSubmissions.contactEmail, verifiedEmail!)));
        if (!submission) return null;
        await tx.update(quotes).set({
          userId, updatedAt: new Date(),
          ...(quote.workflowStatus === "intake" && quote.quoteOrigin !== "assisted" && quote.quoteOrigin !== "manual_admin"
            ? { workflowStatus: "solicited" } : {}),
        }).where(and(eq(quotes.id, quote.id), sql`${quotes.userId} IS NULL`));
        await tx.update(guestQuoteSubmissions).set({ claimedAt: new Date() }).where(eq(guestQuoteSubmissions.quoteId, quote.id));
        return { quoteId: quote.id };
      });
      if (!destination) { res.status(403).json({ message: copyFor(req).denied }); return; }
      res.json(destination);
    } catch (error) {
      logEvent("quote.persistence_failed", { error, quoteStage: "claim", status: 503 }, "error");
      res.status(503).json({ message: copyFor(req).unavailable });
    }
  });
  return router;
}
