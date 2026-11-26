import { Router } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { db, getAccountDatabase } from "./db";
import { storage } from "./storage";
import { activityLogs, quoteAuditEvents, users, operationalServices, serviceTimelineEvents } from "@shared/schema";
import { requireAuth, requireAdmin, requireAdminPermission, requirePlatformPermission } from "./authMiddleware";
import { assertDraftOpen, AssistedDraftError } from "./services/assistedDraftClosure";
import { buildOpportunityTimeline } from "./services/opportunityTimeline";
import { requireQuoteViewing } from "./quoteViewingAccess";
import { canReadServices, hasPlatformPermission } from "@shared/platformAdmin";

export function opportunityTimelineRouter() {
  const router = Router();
  router.get("/admin/quotes/:quoteId/timeline", requireAuth, requireAdmin,
    requireQuoteViewing, async (req, res) => {
      res.set("Cache-Control", "no-store");
      try {
        const quoteId = req.params.quoteId;
        await assertDraftOpen(quoteId);
        const quote = await storage.getQuote(quoteId);
        if (!quote) return res.status(404).json({ message: "Quote not found" });
        const timeline = await buildOpportunityTimeline(quote, {
          activity: async () => {
            const p = (req as any).platformAdminAccess?.effectivePermissions || [];
            return (await storage.getQuoteActivityLog(quoteId)).filter(row => {
              if (!row.actionType?.startsWith("dossier.")) return true;
              const source = (row.metadata as any)?.source;
              return source !== "service_file" || canReadServices(p);
            }).filter(row => !String((row.metadata as any)?.source).startsWith("final_offer") || hasPlatformPermission(p, "action:quotes:manage"));
          },
          history: () => storage.getQuoteStatusHistory(quoteId),
          audit: () => db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, quoteId)),
          platform: () => db.select().from(activityLogs).where(and(eq(activityLogs.entityType, "quote"), eq(activityLogs.entityId, quoteId))),
          // Read the original service events; do not copy them into a second log.
          service: async () => (await db.select({ event: serviceTimelineEvents }).from(serviceTimelineEvents)
            .innerJoin(operationalServices, eq(serviceTimelineEvents.serviceId, operationalServices.id))
            .where(eq(operationalServices.quoteId, quoteId))).map(({ event }) => ({
              id: event.id, quoteId, createdAt: event.createdAt, actorId: event.actorId,
              actionType: event.type, note: event.note, metadata: event.metadata,
              actorRole: (event.metadata as any)?.activeRole || null,
              actorType: (event.metadata as any)?.activeRole ? "admin" : null,
            })),
          // Account identity may live on the independent account database.
          // Select only display names; no email, phone, roles or credentials.
          actors: async ids => {
            const people = await getAccountDatabase().select({ id: users.id, fullName: users.fullName,
              firstName: users.firstName, lastName: users.lastName }).from(users).where(inArray(users.id, ids));
            return people.map(person => ({ id: person.id,
              fullName: person.fullName || [person.firstName, person.lastName].filter(Boolean).join(" ") || null }));
          },
        });
        res.json(timeline);
      } catch (error) {
        if (error instanceof AssistedDraftError) return res.status(error.status).json({ code: error.code, message: error.message });
        res.status(503).json({ message: "Opportunity history is temporarily unavailable" });
      }
    });
  return router;
}
