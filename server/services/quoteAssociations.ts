import type { IStorage } from "../storage";

type QuoteAssociationStorage = Pick<IStorage,
  "getInventoryByQuote" | "getQuoteServices" | "getQuoteAddOns">;

/** Call only after quote access and draft-state checks have passed.
 * Independent reads share no cached data or transaction; keep the same
 * failure behavior rather than returning an incomplete quote.
 */
export async function loadQuoteAssociations(database: QuoteAssociationStorage, quoteId: string) {
  const [inventory, services, addOns] = await Promise.all([
    database.getInventoryByQuote(quoteId),
    database.getQuoteServices(quoteId),
    database.getQuoteAddOns(quoteId),
  ]);
  return { inventory, services, addOns };
}
