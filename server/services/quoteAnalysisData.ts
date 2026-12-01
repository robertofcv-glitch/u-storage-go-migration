import { and, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { alias } from "drizzle-orm/pg-core";
import * as schema from "@shared/schema";
import { cohortProjection } from "./leadGeneratorReport";
import { RELATED_ANALYSIS_FIELDS, type AnalysisSection, type QuoteAnalysisData } from "./quoteAnalysisFields";

const tables = {
  audit_history: schema.quoteAuditEvents,
  stage_history: schema.quoteStatusHistory, activity: schema.quoteActivityLog,
  offers: schema.quoteOfferRevisions, offer_delivery: schema.quoteFinalOfferStates,
  customer_decisions: schema.quoteCustomerDecisions, payments: schema.quotePaymentReceipts,
  finance_events: schema.quoteFinanceEvents, cancellations: schema.quoteCancellations, refunds: schema.quoteRefunds,
  additional_charges: schema.quoteAdditionalCharges, additional_receipts: schema.quoteAdditionalChargeReceipts,
  price_adjustments: schema.quotePriceAdjustments, operational_services: schema.operationalServices, documents: schema.quoteDocuments,
  dispatch_assignments: schema.dispatchAssignments, sourcing_commitments: schema.sourcingCommitments,
};
const protectedSections = new Set<AnalysisSection>(["offers", "offer_delivery", "customer_decisions", "payments", "finance_events",
  "cancellations", "refunds", "additional_charges", "additional_receipts", "price_adjustments", "operational_services", "dispatch_assignments", "sourcing_commitments"]);
const tableNames: Record<AnalysisSection, string> = {
  audit_history: "quote_audit_events",
  stage_history: "quote_status_history", activity: "quote_activity_log", offers: "quote_offer_revisions",
  offer_delivery: "quote_final_offer_states", customer_decisions: "quote_customer_decisions", payments: "quote_payment_receipts",
  finance_events: "quote_finance_events", cancellations: "quote_cancellations", refunds: "quote_refunds",
  additional_charges: "quote_additional_charges", additional_receipts: "quote_additional_charge_receipts",
  price_adjustments: "quote_price_adjustments", operational_services: "operational_services", documents: "quote_documents",
  dispatch_assignments: "dispatch_assignments", sourcing_commitments: "sourcing_commitments",
};

/** Batch only already-authorized quote IDs; never load unfiltered related rows. */
export async function loadQuoteAnalysisData(ids: string[], canManage: boolean, now: Date): Promise<QuoteAnalysisData> {
  const result: QuoteAnalysisData = Object.fromEntries(ids.map(id => [id, {}]));
  if (!ids.length) return result;
  const sender = alias(schema.users, "export_sender"), confirmer = alias(schema.users, "export_confirmer");
  for (let offset = 0; offset < ids.length; offset += 2000) {
    const people = await db.select({ quoteId: schema.quotes.id,
      company: { id: schema.companies.id, name: schema.companies.name, classification: schema.companies.classification },
      ownerAtSend: { id: sender.id, fullName: sender.fullName, email: sender.email },
      ownerAtConfirmation: { id: confirmer.id, fullName: confirmer.fullName, email: confirmer.email },
    }).from(schema.quotes).leftJoin(schema.companies, eq(schema.companies.id, schema.quotes.companyId))
      .leftJoin(sender, eq(sender.id, schema.quotes.ownerAtSendId))
      .leftJoin(confirmer, eq(confirmer.id, schema.quotes.ownerAtConfirmationId))
      .where(inArray(schema.quotes.id, ids.slice(offset, offset + 2000)));
    for (const { quoteId, ...details } of people) Object.assign(result[quoteId], details);
  }
  const requested = [...new Set([...Object.values(tableNames), "quote_audit_events"])];
  const catalog = await db.execute(sql`select name, to_regclass('public.' || name) is not null as present
    from unnest(${sql.param(requested)}::text[]) as names(name)`);
  const present = new Set(catalog.rows.filter(r => r.present).map(r => r.name));
  for (const id of ids) {
    result[id].lossEventStatus = present.has("quote_finance_events") ? "available" : "unavailable_schema";
    if (present.has("quote_finance_events")) result[id].lossEvents = [];
    result[id].generatorStatus = present.has("quote_audit_events") && present.has("quote_activity_log") ? "available" : "unavailable_schema";
  }
  for (const [section, table] of Object.entries(tables) as [AnalysisSection, any][]) {
    const status = protectedSections.has(section) && !canManage ? "restricted" :
      present.has(tableNames[section]) ? "available" : "unavailable_schema";
    for (const id of ids) result[id][section] = { status, rows: [] };
    if (status !== "available") continue;
    const columns = getTableColumns(table) as Record<string, any>;
    const selection = Object.fromEntries(RELATED_ANALYSIS_FIELDS[section].split(" ").map(key => {
      if (!columns[key]) throw new Error("Invalid reviewed export column");
      return [key, columns[key]];
    }));
    // Bounded parameter batches avoid PostgreSQL's bind parameter limit.
    for (let offset = 0; offset < ids.length; offset += 2000) {
      const rows = await db.select(selection).from(table).where(inArray(table.quoteId, ids.slice(offset, offset + 2000)));
      rows.sort((a: any, b: any) => (new Date(a.createdAt || a.sentAt || 0).getTime() - new Date(b.createdAt || b.sentAt || 0).getTime()) ||
        String(a.id || a.offerRevisionId).localeCompare(String(b.id || b.offerRevisionId)));
      for (const row of rows) result[String(row.quoteId)][section]!.rows.push(row);
    }
  }
  // Loss text is quote-workspace evidence, not a grant to read payment ledgers.
  if (present.has("quote_finance_events")) for (let offset = 0; offset < ids.length; offset += 2000) {
    const rows = await db.select({ id: schema.quoteFinanceEvents.id, quoteId: schema.quoteFinanceEvents.quoteId,
      reason: schema.quoteFinanceEvents.reason, createdAt: schema.quoteFinanceEvents.createdAt,
      data: sql`jsonb_build_object('notes',data->'notes','explanation',data->'explanation','reasonCode',data->'reasonCode')` })
      .from(schema.quoteFinanceEvents).where(and(inArray(schema.quoteFinanceEvents.quoteId, ids.slice(offset, offset + 2000)),
        eq(schema.quoteFinanceEvents.type, "quote.lost")));
    for (const row of rows) (result[row.quoteId].lossEvents ??= []).push(row);
  }
  if (present.has("quote_audit_events") && present.has("quote_activity_log")) {
    const rows = await db.execute(sql`${cohortProjection(now)}
      select s."quoteId",s."submittedAt",s."leadGeneratorId",s."generatorKind",
        coalesce(u.full_name,concat_ws(' ',u.first_name,u.last_name)) as "generatorName",u.email as "generatorEmail"
      from submitted s left join users u on u.id=s."leadGeneratorId"
      where s."quoteId"=any(${sql.param(ids)}::varchar[])`);
    for (const row of rows.rows) result[String(row.quoteId)].generator = row;
  }
  return result;
}
