import { and, eq, sql, desc } from "drizzle-orm";
import { db } from "../../db";
import { tokuLinks, tokuTransactions, tokuRefunds } from "@shared/schema";
import { localDateBoundary, TOKU_TIMEZONE, csvCell } from "@shared/toku";
import { safeLink } from "./links";

export function filters(query: Record<string, any>, column: any) {
  const where = [];
  if (query.from) where.push(sql`${column} >= ${localDateBoundary(String(query.from))}`);
  if (query.to) where.push(sql`${column} < ${localDateBoundary(String(query.to), true)}`);
  if (query.from && query.to && String(query.from) > String(query.to)) throw new Error("Rango inválido / Invalid date range");
  return where;
}
export function paging(query: Record<string, any>) {
  const page = Math.max(1, Math.min(100000, Number(query.page) || 1));
  const pageSize = Math.max(1, Math.min(100, Number(query.pageSize) || 25));
  if (!Number.isInteger(page) || !Number.isInteger(pageSize)) throw new Error("Paginación inválida / Invalid pagination");
  return { limit: pageSize, offset: (page - 1) * pageSize };
}
function transactionWhere(query: Record<string, any>) {
  return and(eq(tokuTransactions.dryRun, false), ...filters(query, tokuTransactions.effectiveAt),
    ...(query.status ? [eq(tokuTransactions.status, String(query.status))] : []),
    ...(query.method ? [eq(tokuTransactions.method, String(query.method))] : []),
    ...(query.customer ? [sql`(${tokuLinks.customerName} ilike ${"%" + String(query.customer).slice(0, 180) + "%"} or ${tokuLinks.customerEmail} ilike ${"%" + String(query.customer).slice(0, 254) + "%"})`] : []));
}
export async function listTransactions(query: Record<string, any>, exporting = false) {
  const where = transactionWhere(query), p = paging(query);
  const rows = await db.select({ transaction: tokuTransactions, customerName: tokuLinks.customerName, customerEmail: tokuLinks.customerEmail,
    quoteId: tokuLinks.quoteId, offerRevisionId: tokuLinks.offerRevisionId })
    .from(tokuTransactions).innerJoin(tokuLinks, eq(tokuLinks.id, tokuTransactions.linkId))
    .where(where).orderBy(desc(tokuTransactions.effectiveAt)).limit(exporting ? 10001 : p.limit).offset(exporting ? 0 : p.offset);
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(tokuTransactions)
    .innerJoin(tokuLinks, eq(tokuLinks.id, tokuTransactions.linkId)).where(where);
  return { items: rows.map(r => ({ ...r.transaction, customerName: r.customerName, customerEmail: r.customerEmail, quoteId: r.quoteId, offerRevisionId: r.offerRevisionId })), total };
}
export async function overview(query: Record<string, any>) {
  const range = and(eq(tokuTransactions.dryRun, false), ...filters(query, tokuTransactions.effectiveAt));
  const [{ gross, chargebacks, restored, averageTicket, attempts, successful, failed }] = await db.select({
    gross: sql<string>`coalesce(sum(${tokuTransactions.amount}) filter (where ${tokuTransactions.status}='succeeded'),0)::numeric(16,2)::text`,
    chargebacks: sql<string>`coalesce(sum(${tokuTransactions.amount}) filter (where ${tokuTransactions.status}='chargeback'),0)::numeric(16,2)::text`,
    restored: sql<string>`coalesce(sum(${tokuTransactions.amount}) filter (where ${tokuTransactions.status}='chargeback_reversed'),0)::numeric(16,2)::text`,
    averageTicket: sql<string>`coalesce(avg(${tokuTransactions.amount}) filter (where ${tokuTransactions.status}='succeeded'),0)::numeric(16,2)::text`,
    attempts: sql<number>`count(*) filter (where ${tokuTransactions.status} in ('succeeded','failed') and ${tokuTransactions.originalProviderId} is null)::int`,
    successful: sql<number>`count(*) filter (where ${tokuTransactions.status}='succeeded' and ${tokuTransactions.originalProviderId} is null)::int`,
    failed: sql<number>`count(*) filter (where ${tokuTransactions.status}='failed' and ${tokuTransactions.originalProviderId} is null)::int`,
  }).from(tokuTransactions).where(range);
  const [{ refunds }] = await db.select({ refunds: sql<string>`coalesce(sum(${tokuRefunds.amount}),0)::numeric(16,2)::text` })
    .from(tokuRefunds).where(and(eq(tokuRefunds.dryRun, false), eq(tokuRefunds.status, "successful"), ...filters(query, tokuRefunds.completedAt)));
  const [{ paidLinks, pendingLinks, expiredLinks }] = await db.select({
    paidLinks: sql<number>`count(*) filter (where ${tokuLinks.status}='paid')::int`,
    pendingLinks: sql<number>`count(*) filter (where ${tokuLinks.status} not in ('paid','expired','superseded') and ${tokuLinks.expiresAt}>now())::int`,
    expiredLinks: sql<number>`count(*) filter (where ${tokuLinks.status}='expired' or (${tokuLinks.expiresAt}<=now() and ${tokuLinks.status} not in ('paid','completed')))::int`,
  }).from(tokuLinks).where(and(eq(tokuLinks.dryRun, false), ...filters(query, tokuLinks.createdAt)));
  const series = await db.select({ date: sql<string>`to_char(${tokuTransactions.effectiveAt} at time zone ${TOKU_TIMEZONE},'YYYY-MM-DD')`,
    amount: sql<string>`sum(${tokuTransactions.amount})::numeric(16,2)::text` }).from(tokuTransactions)
    .where(and(range, eq(tokuTransactions.status, "succeeded"))).groupBy(sql`1`).orderBy(sql`1`);
  const methods = await db.select({ method: tokuTransactions.method, amount: sql<string>`sum(${tokuTransactions.amount})::numeric(16,2)::text` })
    .from(tokuTransactions).where(and(range, eq(tokuTransactions.status, "succeeded"))).groupBy(tokuTransactions.method);
  const failures = await db.select({ reason: sql<string>`coalesce(${tokuTransactions.failureReason},'unclassified')`, count: sql<number>`count(*)::int` })
    .from(tokuTransactions).where(and(range, eq(tokuTransactions.status, "failed"))).groupBy(tokuTransactions.failureReason);
  const { decimal, minor } = await import("@shared/toku");
  return { gross, refunds, chargebacks, chargebackReversals: restored, net: decimal(minor(gross) - minor(refunds) - minor(chargebacks) + minor(restored)),
    averageTicket, paidLinks, pendingLinks, expiredLinks, attempts, approvalRate: attempts ? successful / attempts : 0,
    failureRate: attempts ? failed / attempts : 0, series, methods, failures,
    denominator: "Completed successful + failed payment attempts; pending/reversals excluded / Intentos de pago exitosos + fallidos; pendientes/reversiones excluidos" };
}
export async function exportCsv(query: Record<string, any>) {
  const { items, total } = await listTransactions(query, true);
  if (total > 10000) throw new Error("Reduzca el rango a 10000 filas / Narrow range to 10000 rows");
  const header = ["ID local / Local ID", "Referencia proveedor / Provider reference", "Fecha UTC / UTC date", "Fecha México / Mexico date",
    "Estado / Status", "Método / Method", "Importe MXN / MXN amount", "Moneda / Currency", "Cliente / Customer", "Cotización / Quote", "Revisión / Revision"];
  return "\uFEFF" + [header, ...items.map(t => [t.id, t.providerId, t.effectiveAt.toISOString(),
    new Intl.DateTimeFormat("sv-SE", { timeZone: TOKU_TIMEZONE, dateStyle: "short", timeStyle: "medium" }).format(t.effectiveAt),
    t.status, t.method, t.amount, t.currency, t.customerName, t.quoteId, t.offerRevisionId])].map(row => row.map(csvCell).join(",")).join("\r\n");
}
