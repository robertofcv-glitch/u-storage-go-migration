import { z } from "zod";
import { pool } from "../db";
import { canReadServices, hasPlatformPermission } from "@shared/platformAdmin";
import { InboxError } from "./supportGmailProvider";
import { inboxEnvironment, ticketDto } from "./supportInboxRepository";
import { assertDraftOpen } from "./assistedDraftClosure";
import { emailAddress } from "@shared/emailInbox";

export const inboxScopeInput = z.object({
  customerId: z.string().uuid().optional(),
  quoteId: z.string().uuid().optional(),
  serviceId: z.string().uuid().optional(),
  customerContextQuoteId: z.string().uuid().optional(),
});
export type InboxScope = z.infer<typeof inboxScopeInput> & {
  quoteIds: string[] | null;
  customerQuoteIds: string[];
};
const deny = () => { throw new InboxError("INBOX_SCOPE_DENIED", "Conversation context is not available to this workspace.", 403); };
export const canReadInboxQuote = (permissions: string[]) => hasPlatformPermission(permissions, "module:quotes");
export const canReadInboxCustomer = (permissions: string[]) => hasPlatformPermission(permissions, "module:users");

export async function inboxQuote(id: string, permissions: string[]) {
  if (!canReadInboxQuote(permissions)) deny();
  const { rows: [quote] } = await pool.query("SELECT id,user_id,lead_customer_id,quote_number,is_partial FROM quotes WHERE id=$1", [id]);
  if (!quote) deny();
  // Match the existing quote read guard, including discarded starts.
  await assertDraftOpen(id);
  return quote;
}
function belongsToCustomer(quote: any, customerId: string) {
  // Account ownership takes precedence over a retained lead association.
  return (quote.user_id || quote.lead_customer_id) === customerId;
}

/** IDs come only from explicit business relationships, never addresses or names.
 * Catalog services have many quote_services rows; operational services have
 * an explicit quote_id. Both supported identities are resolved, not guessed. */
export async function resolveInboxScope(query: unknown, permissions: string[]): Promise<InboxScope> {
  const input = inboxScopeInput.parse(query);
  if (input.customerContextQuoteId) {
    if (input.quoteId || input.serviceId)
      throw new InboxError("INVALID_SCOPE", "Customer quote context cannot be combined with another scope.", 400);
    const quote = await inboxQuote(input.customerContextQuoteId, permissions);
    if (quote.is_partial) deny();
    const customerId = quote.user_id || quote.lead_customer_id;
    if (input.customerId && input.customerId !== customerId) deny();
    if (!customerId || !(await pool.query("SELECT 1 FROM users WHERE id=$1", [customerId])).rowCount)
      throw new InboxError("CUSTOMER_UNRESOLVED", "This quote has no linked customer profile. Use the authorized inbox linking workflow; no mailbox-wide fallback is available.", 409);
    const customerQuoteIds = (await pool.query(`SELECT id FROM quotes
      WHERE COALESCE(user_id,lead_customer_id)=$1 AND is_partial=false`, [customerId])).rows.map(q => q.id);
    return { ...input, customerId, customerQuoteIds, quoteIds: null };
  }
  if (input.quoteId && input.serviceId)
    throw new InboxError("INVALID_SCOPE", "Choose a quote or a service subset, not both.", 400);
  let customerQuoteIds: string[] = [];
  if (input.customerId) {
    if (!canReadInboxCustomer(permissions)) deny();
    if (!(await pool.query("SELECT 1 FROM users WHERE id=$1", [input.customerId])).rowCount) deny();
    if (canReadInboxQuote(permissions)) {
      customerQuoteIds = (await pool.query(`SELECT id FROM quotes
        WHERE COALESCE(user_id,lead_customer_id)=$1 AND is_partial=false`, [input.customerId])).rows.map(q => q.id);
    }
  }
  let quoteIds: string[] | null = null;
  if (input.quoteId) {
    const quote = await inboxQuote(input.quoteId, permissions);
    if (input.customerId && !belongsToCustomer(quote, input.customerId)) deny();
    quoteIds = [quote.id];
  }
  if (input.serviceId) {
    if (!canReadServices(permissions) || !canReadInboxQuote(permissions)) deny();
    const operational = (await pool.query("SELECT quote_id FROM operational_services WHERE id=$1", [input.serviceId])).rows;
    const catalog = (await pool.query("SELECT id FROM services WHERE id=$1", [input.serviceId])).rows;
    if ((!operational.length && !catalog.length) || (operational.length && catalog.length)) deny();
    const links = operational.length ? operational :
      (await pool.query("SELECT DISTINCT quote_id FROM quote_services WHERE service_id=$1", [input.serviceId])).rows;
    quoteIds = [];
    for (const link of links) {
      const quote = await inboxQuote(link.quote_id, permissions);
      // A shared catalog service must not expose other customers' conversations.
      if (!input.customerId || belongsToCustomer(quote, input.customerId)) quoteIds.push(quote.id);
    }
    quoteIds = [...new Set(quoteIds)];
    if (operational.length && input.customerId && !quoteIds.length) deny();
  }
  return { ...input, quoteIds, customerQuoteIds };
}
export function scopedInbox(scope: InboxScope) {
  return !!(scope.customerId || scope.quoteId || scope.serviceId || scope.customerContextQuoteId);
}
/** Current authoritative contact only; not ticket participants, fuzzy matches or
 * stale email snapshots from other quotes. Explicit links retain old history. */
export async function inboxCustomerRecipients(scope: InboxScope): Promise<string[]> {
  if (!scope.customerId || scope.quoteIds !== null)
    throw new InboxError("SCOPED_CREATE_DENIED", "New email requires a resolved customer-wide context.", 403);
  const { rows: [customer] } = await pool.query("SELECT email FROM users WHERE id=$1", [scope.customerId]);
  const parsed = emailAddress.safeParse(customer?.email?.trim().toLowerCase());
  return parsed.success ? [parsed.data] : [];
}
export async function assertInboxCustomerRecipients(scope: InboxScope, to: string[], cc: string[]) {
  if (!scopedInbox(scope)) return;
  // Quote/service subsets also need a single resolved customer before sending.
  let customerScope = scope;
  if (!scope.customerId && scope.quoteIds?.length === 1) {
    const { rows: [quote] } = await pool.query("SELECT COALESCE(user_id,lead_customer_id) AS customer_id FROM quotes WHERE id=$1", [scope.quoteIds[0]]);
    customerScope = { ...scope, customerId: quote?.customer_id, quoteIds: null };
  }
  const allowed = await inboxCustomerRecipients({ ...customerScope, quoteIds: null });
  if (!to.length || [...to, ...cc].some(address => !allowed.includes(address.toLowerCase())))
    throw new InboxError("CUSTOMER_RECIPIENT_DENIED", "Recipients include addresses outside this customer's current authorized contact. Review in the general inbox.", 403);
}
export function ticketInInboxScope(ticket: any, scope: InboxScope): boolean {
  if (ticket.channel !== "email") return false;
  if (!scopedInbox(scope)) return true;
  if (ticket.link_environment !== inboxEnvironment()) return false;
  if (scope.customerId) {
    if (ticket.contact_id && ticket.contact_id !== scope.customerId) return false;
    if (ticket.quote_id && !scope.customerQuoteIds.includes(ticket.quote_id) &&
        !scope.quoteIds?.includes(ticket.quote_id)) return false;
    if (ticket.contact_id !== scope.customerId && !scope.customerQuoteIds.includes(ticket.quote_id) &&
        !scope.quoteIds?.includes(ticket.quote_id)) return false;
  }
  return scope.quoteIds === null || scope.quoteIds.includes(ticket.quote_id);
}
export function assertTicketInboxScope(ticket: any, scope: InboxScope) {
  if (!ticketInInboxScope(ticket, scope))
    throw new InboxError("NOT_FOUND", "Conversation not found in this context.", 404);
}
/** Same predicate used before search and pagination, never a post-page filter. */
export function inboxScopeSql(scope: InboxScope, start: number) {
  if (!scopedInbox(scope)) return { sql: "true", values: [] as unknown[] };
  return {
    sql: `(t.link_environment=$${start}
      AND ($${start + 1}::text IS NULL OR (
        (t.contact_id IS NULL OR t.contact_id=$${start + 1})
        AND (t.quote_id IS NULL OR t.quote_id=ANY($${start + 2}::text[]))
        AND (t.contact_id=$${start + 1} OR t.quote_id=ANY($${start + 2}::text[]))))
      AND ($${start + 3}::text[] IS NULL OR t.quote_id=ANY($${start + 3}::text[])))`,
    values: [inboxEnvironment(), scope.customerId ?? null,
      [...new Set([...scope.customerQuoteIds, ...(scope.quoteIds ?? [])])], scope.quoteIds],
  };
}
export async function validateInboxLinks(ticket: any, permissions: string[]) {
  let quote;
  if (ticket.quote_id) quote = await inboxQuote(ticket.quote_id, permissions);
  if (ticket.contact_id) {
    if (!canReadInboxCustomer(permissions)) deny();
    if (!(await pool.query("SELECT 1 FROM users WHERE id=$1", [ticket.contact_id])).rowCount) deny();
    if (quote && (quote.user_id || quote.lead_customer_id) && !belongsToCustomer(quote, ticket.contact_id))
      throw new InboxError("LINK_SCOPE_CONFLICT", "The quote belongs to a different customer. Review both explicit links.", 409);
  }
}
export async function scopedTicketDto(row: any, permissions: string[]) {
  const dto = ticketDto(row);
  // Foreign environment UUIDs must never resolve against this business store.
  const local = row.link_environment === inboxEnvironment();
  if (!local || !canReadInboxQuote(permissions)) dto.quoteId = null;
  if (!local || !canReadInboxCustomer(permissions)) dto.contactId = null;
  let customer = null, quote = null;
  if (dto.contactId) {
    const { rows: [record] } = await pool.query("SELECT id,full_name AS name,email FROM users WHERE id=$1", [dto.contactId]);
    customer = record ?? null;
  }
  if (dto.quoteId) {
    const { rows: [record] } = await pool.query("SELECT id,quote_number AS number,COALESCE(user_id,lead_customer_id) AS customer_id FROM quotes WHERE id=$1", [dto.quoteId]);
    quote = record ? { id: record.id, number: record.number } : null;
    if (!customer && record?.customer_id && canReadInboxCustomer(permissions)) {
      const { rows: [owner] } = await pool.query("SELECT id,full_name AS name,email FROM users WHERE id=$1", [record.customer_id]);
      customer = owner ?? null;
    }
  }
  return { ...dto, customer, quote, capabilities: { reply: true, privateNotes: true, assignment: true, status: true, attachments: true } };
}
