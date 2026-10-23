import { getTableColumns, getTableName } from "drizzle-orm";
import {
  quotes, users, assistedDraftClosures, inventoryItems, quoteServices, services,
  quoteAddOns, addOns, quoteInvitations, quoteBids, moverProfiles,
  quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions,
  operationalServices, serviceCollections, quotePaymentReceipts,
} from "@shared/schema";

// Authored query dependencies only. Never accept identifiers from a request,
// error message, SQL text, or a database diagnostic field.
export const quoteReadDependencies = {
  "quote-base": [quotes, users],
  "quote-closures": [assistedDraftClosures],
  "quote-evidence": [quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions,
    operationalServices, serviceCollections, quotePaymentReceipts],
  "quote-inventory": [inventoryItems],
  "quote-services": [quoteServices, services],
  "quote-addons": [quoteAddOns, addOns],
  "quote-invitations": [quoteInvitations, moverProfiles],
  "quote-bids": [quoteBids, moverProfiles],
  "quote-people": [users],
  "quote-mover": [moverProfiles],
  "quote-storage-metadata": [quotes],
} as const;
export type QuoteReadStage = keyof typeof quoteReadDependencies;
export const quoteReadStages = new Set<string>(Object.keys(quoteReadDependencies));
export const quoteReadIdentifiers = new Set<string>(
  Object.values(quoteReadDependencies).flatMap(tables => tables.flatMap(table =>
    Object.values(getTableColumns(table)).map(column => `${getTableName(table)}.${column.name}`))),
);
