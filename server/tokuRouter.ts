import { Router, type Request, type Response, type NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { requireAdmin, requirePlatformPermission, getActiveUserId } from "./authMiddleware";
import { tokuLinks, tokuTransactions, tokuRefunds, tokuBillingDocuments, tokuOperations, tokuEvents, tokuReconciliation } from "@shared/schema";
import { decimal } from "@shared/toku";
import { createLink, linkAction, safeLink, tokuConfig, publicLink, providerHostedUrl, approveOperation, audit } from "./services/toku/links";
import { TokuError } from "./services/toku/adapter";
import { requestRefund, remainingRefundable } from "./services/toku/refunds";
import { overview, listTransactions, exportCsv, filters, paging } from "./services/toku/analytics";
import { runTokuWorker } from "./services/toku/worker";
import { registerTokuWebhook, tokuSetupStatus } from "./services/toku/setup";

const errors: Record<string, string> = {
  outbound_blocked: "Operación bloqueada por seguridad / Operation blocked for safety",
  not_found: "Pago no encontrado / Payment not found",
  identity_conflict: "Identidad reutilizada con datos diferentes / Identity reused with different data",
  refund_policy_approval_required: "Aprobación de política requerida / Policy approval required",
  refund_limit: "Importe superior al saldo reembolsable / Amount exceeds refundable balance",
  delivery_not_enabled: "Canal no habilitado; use copiar enlace / Channel not enabled; use copy link",
  method_not_enabled: "Método no habilitado en la cuenta / Method not enabled for account",
  published_app_required: "Registra el webhook desde la aplicación publicada / Register the webhook from the published app",
  registration_needs_review: "Registro sin confirmar. Revisa el endpoint en Toku antes de reintentar; no se creó otro automáticamente / Unconfirmed registration. Review the endpoint in Toku; no automatic duplicate was created",
  offer_link_exists: "Esta revisión ya tiene un enlace / This revision already has a link",
  link_not_expirable: "No se puede vencer un enlace pagado, parcial o completado / A paid, partial or completed link cannot be expired",
};
export function tokuApiError(res: Response, error: unknown) {
  const known = error instanceof TokuError;
  const status = known ? error.status >= 400 && error.status < 600 ? error.status : 409 : error instanceof z.ZodError ? 400 : 500;
  return res.status(status).json({ code: known ? error.code : error instanceof z.ZodError ? "invalid_request" : "operation_failed",
    message: known ? errors[error.code] || "Operación no disponible; revise configuración y evidencia / Operation unavailable; review setup and evidence"
      : error instanceof z.ZodError ? "Datos incompletos o inválidos / Incomplete or invalid data" : "No se pudo completar la operación / Could not complete operation" });
}
export const privateHeaders = (_req: Request, res: Response, next: NextFunction) => {
  res.set({ "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" }); next();
};
export function tokuCsrf(req: Request, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  // Browsers provide Origin for all mutations, and cannot forge it. Comparison
  // is ONLY for CSRF, never used to construct a provider/canonical redirect.
  const origin = req.get("origin");
  const host = req.get("host");
  try {
    if (!origin || new URL(origin).host !== host || req.get("sec-fetch-site") === "cross-site" || !req.is("application/json")) throw new Error();
  } catch { return res.status(403).json({ message: "Origen inválido / Invalid origin" }); }
  next();
}
const keySchema = z.object({ key: z.string().uuid() }).strict();
export function registerTokuRouter() {
  const r = Router();
  const admin = [requireAdmin, requirePlatformPermission("module:payments"), privateHeaders, tokuCsrf] as any;
  const handle = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
    try { await fn(req, res); } catch (error) { tokuApiError(res, error); }
  };
  // Audit GETs as well as mutations. Failure to retain admin audit fails closed.
  r.use("/admin/toku", ...admin, async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.transaction(tx => audit(tx, getActiveUserId(req)!, req.method === "GET" ? "admin_view" : "admin_command"));
      next();
    } catch (error) { tokuApiError(res, error); }
  });
  r.get("/admin/toku/config", handle(async (_req, res) => res.json(tokuConfig())));
  r.get("/admin/toku/setup", handle(async (_req, res) => res.json(await tokuSetupStatus())));
  r.post("/admin/toku/webhook-registration", handle(async (req, res) => {
    z.object({ confirmed: z.literal(true) }).strict().parse(req.body);
    res.json(await registerTokuWebhook(getActiveUserId(req)!));
  }));
  r.get("/admin/toku/links", handle(async (req, res) => {
    const where = and(...filters(req.query, tokuLinks.createdAt),
      ...(req.query.status ? [eq(tokuLinks.status, String(req.query.status))] : []));
    const p = paging(req.query);
    const items = await db.select().from(tokuLinks).where(where).orderBy(desc(tokuLinks.createdAt)).limit(p.limit).offset(p.offset);
    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(tokuLinks).where(where);
    res.json({ items: items.map(safeLink), total });
  }));
  r.post("/admin/toku/links", handle(async (req, res) => res.status(201).json(await createLink(req.body, getActiveUserId(req)!))));
  r.get("/admin/toku/links/:id", handle(async (req, res) => {
    const link = await db.query.tokuLinks.findFirst({ where: eq(tokuLinks.id, req.params.id) });
    if (!link) throw new TokuError("not_found", 404);
    const transactions = await db.select().from(tokuTransactions).where(eq(tokuTransactions.linkId, link.id));
    const refunds = await db.select().from(tokuRefunds).where(eq(tokuRefunds.linkId, link.id));
    const documents = await db.select().from(tokuBillingDocuments).where(eq(tokuBillingDocuments.linkId, link.id));
    const operations = await db.select({ id: tokuOperations.id, kind: tokuOperations.kind, state: tokuOperations.state,
      payloadHash: tokuOperations.payloadHash, attempts: tokuOperations.attempts, safeError: tokuOperations.safeError, createdAt: tokuOperations.createdAt })
      .from(tokuOperations).where(eq(tokuOperations.linkId, link.id));
    res.json({ link: { ...safeLink(link), fiscal: link.fiscal }, transactions, refunds, documents, operations });
  }));
  for (const action of ["copy", "expire", "resend"] as const) r.post("/admin/toku/links/:id/" + action, handle(async (req, res) => {
    res.json(await linkAction(req.params.id, action, keySchema.parse(req.body).key, getActiveUserId(req)!));
  }));
  r.get("/admin/toku/transactions", handle(async (req, res) => res.json(await listTransactions(req.query))));
  r.get("/admin/toku/transactions/:id", handle(async (req, res) => {
    const transaction = await db.query.tokuTransactions.findFirst({ where: eq(tokuTransactions.id, req.params.id) });
    if (!transaction) throw new TokuError("not_found", 404);
    const link = await db.query.tokuLinks.findFirst({ where: eq(tokuLinks.id, transaction.linkId) });
    const refunds = await db.select().from(tokuRefunds).where(eq(tokuRefunds.transactionId, transaction.id));
    const documents = await db.select().from(tokuBillingDocuments).where(eq(tokuBillingDocuments.linkId, transaction.linkId));
    res.json({ transaction, link: link ? safeLink(link) : null, refunds, documents,
      remainingRefundable: decimal(await remainingRefundable(db, transaction)) });
  }));
  r.post("/admin/toku/transactions/:id/refunds", handle(async (req, res) => res.status(201).json(await requestRefund(req.params.id, req.body, getActiveUserId(req)!))));
  r.get("/admin/toku/refunds", handle(async (req, res) => {
    const where = and(...filters(req.query, tokuRefunds.createdAt),
      ...(req.query.status ? [eq(tokuRefunds.status, String(req.query.status))] : []));
    const p = paging(req.query);
    const items = await db.select().from(tokuRefunds).where(where).orderBy(desc(tokuRefunds.createdAt)).limit(p.limit).offset(p.offset);
    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(tokuRefunds).where(where);
    res.json({ items, total });
  }));
  r.get("/admin/toku/overview", handle(async (req, res) => res.json(await overview(req.query))));
  r.get("/admin/toku/export.csv", handle(async (req, res) => {
    res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="toku-transactions.csv"' }).send(await exportCsv(req.query));
  }));
  r.get("/admin/toku/events", handle(async (req, res) => {
    const p = paging(req.query);
    // Raw financial payloads are not part of an ordinary admin DTO.
    res.json({ items: await db.select({ eventId: tokuEvents.eventId, eventType: tokuEvents.eventType,
      state: tokuEvents.state, receivedAt: tokuEvents.receivedAt, attempts: tokuEvents.attempts, safeError: tokuEvents.safeError }).from(tokuEvents)
      .orderBy(desc(tokuEvents.receivedAt)).limit(p.limit).offset(p.offset),
      reconciliation: await db.select({
        id: tokuReconciliation.id, resource: tokuReconciliation.resource, providerId: tokuReconciliation.providerId,
        state: tokuReconciliation.state, detail: tokuReconciliation.detail, createdAt: tokuReconciliation.createdAt,
      }).from(tokuReconciliation).where(sql`${tokuReconciliation.state}<>'checkpoint'`).limit(100) });
  }));
  r.post("/admin/toku/operations/:id/approve", handle(async (req, res) => {
    const b = z.object({ payloadHash: z.string().regex(/^[a-f0-9]{64}$/), evidence: z.string().trim().min(10).max(500) }).strict().parse(req.body);
    res.json(await approveOperation(req.params.id, getActiveUserId(req)!, b.payloadHash, b.evidence));
  }));
  r.post("/admin/toku/worker", handle(async (_req, res) => res.json(await runTokuWorker())));
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    message: { message: "Demasiadas solicitudes / Too many requests" } });
  r.get("/public/toku/:token", limiter, privateHeaders, handle(async (req, res) => {
    res.json((await publicLink(req.params.token)).result);
  }));
  r.get("/public/toku/:token/hosted", limiter, privateHeaders, handle(async (req, res) => {
    const { link, result } = await publicLink(req.params.token);
    if (!result.canPay) throw new TokuError("outbound_blocked", 423);
    res.redirect(303, providerHostedUrl(link));
  }));
  return r;
}
