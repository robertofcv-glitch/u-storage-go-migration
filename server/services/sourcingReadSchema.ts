import { getTableColumns, getTableName, sql } from "drizzle-orm";
import { db } from "../db";
import { quotes, sourcingCommands, sourcingCommitments, sourcingRounds, quoteInvitations, quoteBids } from "@shared/schema";
import { SourcingError, internalConfirmationAuthority } from "./quoteSourcing";
import { manualRouteBlocker } from "./manualSourcing";
import { normalizeQuoteStage, QUOTE_STAGE } from "@shared/workflowStages";
import { cacheUnavailableReadSchemaProbe } from "./readSchemaProbeCache";

// Optional workspace reads must distinguish incomplete installation from an
// empty history. This is never used to authorize commands or enable a launch.
// Participation and launch configure candidates, not the existence of obligations.
const tables = [sourcingCommands, sourcingCommitments, sourcingRounds, quoteInvitations, quoteBids];
const names: string[] = tables.map(getTableName);
const identifiers = tables.flatMap(table => Object.values(getTableColumns(table))
  .map(column => `${getTableName(table)}.${column.name}`));
identifiers.push("quotes.sourcing_required", "quotes.sourcing_version");
names.push("quotes");

export async function inspectSourcingReadSchema(): Promise<boolean> {
  const result = await db.execute(sql`SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name IN (${sql.join(names.map(name => sql`${name}`), sql`, `)})`);
  const present = new Set(result.rows.map(row => `${row.table_name}.${row.column_name}`));
  const ready = identifiers.every(identifier => present.has(identifier));
  if (ready) sourcingReadSchemaReady.invalidate();
  return ready;
}

export const sourcingReadSchemaReady = cacheUnavailableReadSchemaProbe(inspectSourcingReadSchema);

export async function sourcingWorkspaceSetup(quoteId: string, actorId?: string) {
  // Do not return a feature availability response for a nonexistent quote.
  const [quote] = await db.select().from(quotes).where(sql`${quotes.id}=${quoteId}`).limit(1);
  if (!quote) throw new SourcingError("Quote not found", 404);
  if (await sourcingReadSchemaReady()) return null;
  const blocker = await manualRouteBlocker(db, quote);
  const editable = quote.workflowMode === "dispatch" && !quote.isPartial &&
    quote.commercialStage === "under_review" && normalizeQuoteStage(quote.workflowStatus) === QUOTE_STAGE.UNDER_REVIEW;
  const staff = !!actorId && await internalConfirmationAuthority(actorId);
  return { availability: "setup_required" as const, code: "SOURCING_SETUP_REQUIRED",
    enabled: false, editable, route: quote.finalReview?.sourcingRoute || null,
    required: quote.sourcingRequired, version: quote.sourcingVersion, reviewVersion: quote.quoteReviewVersion,
    commercialVersion: quote.commercialVersion,
    routeChoice: { canSelect: editable && staff, canChange: editable && staff && !blocker, blocker,
      blockers: { manual: blocker, direct: "partner_history_setup_required", bidding: "partner_history_setup_required" } } };
}
