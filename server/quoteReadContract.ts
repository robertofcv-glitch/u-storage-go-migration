import { getTableColumns, getTableName } from "drizzle-orm";
import {
  quotes, users, assistedDraftClosures, inventoryItems, quoteServices, services,
  quoteAddOns, addOns, quoteInvitations, quoteBids, moverProfiles, activityLogs,
} from "@shared/schema";
import { commercialEvidenceTables } from "./commercialEvidenceContract";

// Authored query dependencies only. Never accept identifiers from a request,
// error message, SQL text, or a database diagnostic field.
export const quoteReadDependencies = {
  "quote-base": [quotes, users],
  "quote-closures": [assistedDraftClosures],
  "quote-evidence": commercialEvidenceTables,
  "quote-inventory": [inventoryItems],
  "quote-services": [quoteServices, services],
  "quote-addons": [quoteAddOns, addOns],
  "quote-invitations": [quoteInvitations, moverProfiles],
  "quote-bids": [quoteBids, moverProfiles],
  "quote-people": [users],
  "quote-mover": [moverProfiles],
  "quote-storage-metadata": [quotes],
  "quote-acquisition": [quotes],
  "quote-customer-estimate": [activityLogs],
} as const;
export type QuoteReadStage = keyof typeof quoteReadDependencies;
export const quoteFeatureReadStages = [
  "quote-sales-attribution", "quote-review-workspace", "quote-final-review", "quote-finance",
  "quote-sourcing", "quote-sourcing-bidding", "quote-sent-followup",
  "sent-finance", "sent-contacts", "sent-reminders", "sent-delivery", "sent-provider",
  "sent-toku", "sent-email", "sent-revisions", "sent-confirmation", "sent-readiness",
  "quote-adjustments", "quote-payment-setup",
] as const;
export type QuoteFeatureReadStage = typeof quoteFeatureReadStages[number];
export const quoteReadStages = new Set<string>([...Object.keys(quoteReadDependencies), ...quoteFeatureReadStages]);
export const quoteReadIdentifiers = new Set<string>(
  Object.values(quoteReadDependencies).flatMap(tables => tables.flatMap(table =>
    Object.values(getTableColumns(table)).map(column => `${getTableName(table)}.${column.name}`))),
);
