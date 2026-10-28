import { getTableColumns } from "drizzle-orm";
import {
  quotes, guestQuoteSubmissions, quoteAccessRateLimits,
  clientProspects, quoteProspects, quoteClientIntakes, users, userRoles, authIdentities,
} from "@shared/schema";

// Authored schema dependencies only, never names extracted from SQL errors.
export const prospectReadColumns: Record<string, string[]> = Object.fromEntries(
  Object.entries({
    quote_client_intakes: quoteClientIntakes, client_prospects: clientProspects,
    quote_prospects: quoteProspects, users, user_roles: userRoles, auth_identities: authIdentities,
  }).map(([name, table]) => [name, Object.values(getTableColumns(table)).map(c => c.name)]),
);
for (const name of ["admin_permissions", "mover_profiles", "company_memberships", "partner_company_memberships"])
  prospectReadColumns[name] = ["user_id"];

export const prospectRequiredObjects = [
  ["check", "client_prospects", "client_prospects_lifecycle"],
  ["check", "quote_prospects", "quote_prospects_state"],
  ["index", "client_prospects", "client_prospects_claimable_email"],
  ["key", "quote_client_intakes", "PRIMARY KEY (quote_id)"],
  ["key", "client_prospects", "PRIMARY KEY (user_id)"],
  ["key", "quote_prospects", "PRIMARY KEY (quote_id)"],
  ["key", "quote_client_intakes", "FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE"],
  ["key", "client_prospects", "FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE"],
  ["key", "quote_prospects", "FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE"],
  ["key", "quote_prospects", "FOREIGN KEY (user_id) REFERENCES users(id)"],
  ["sequence", "quotes", "quote_number_seq"],
] as const;

// Stable, privacy-safe labels for required objects, including unnamed FK/PKs.
export const prospectObjectIdentifier = (kind: string, component: string, name: string) => {
  const position = prospectRequiredObjects.findIndex(row => row[0] === kind && row[1] === component && row[2] === name);
  return position < 0 ? undefined : [
    "client_prospects.check.lifecycle", "quote_prospects.check.state",
    "client_prospects.index.claimable_email", "quote_client_intakes.pk.quote_id",
    "client_prospects.pk.user_id", "quote_prospects.pk.quote_id",
    "quote_client_intakes.fk.quote_id", "client_prospects.fk.user_id",
    "quote_prospects.fk.quote_id", "quote_prospects.fk.user_id", "quotes.sequence.quote_number_seq",
  ][position];
};

export const quotePersistenceIdentifiers = new Set<string>([
  // Optional for base capture, but explicitly reported if requested history
  // cannot be persisted. Never silently acknowledge dropped origin evidence.
  "quotes.acquisition",
  ...Object.entries(prospectReadColumns).flatMap(([table, columns]) => columns.map(column => `${table}.${column}`)),
  ...Object.entries({ quotes, guest_quote_submissions: guestQuoteSubmissions, quote_access_rate_limits: quoteAccessRateLimits })
    .flatMap(([name, table]) => Object.values(getTableColumns(table)).map(column => `${name}.${column.name}`)),
  ...prospectRequiredObjects.map(([kind, component, name]) => prospectObjectIdentifier(kind, component, name)!),
]);
