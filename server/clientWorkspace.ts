import type { Request, RequestHandler } from "express";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "./db";
import { companies, companyMemberships, quotes, savedAddresses, inventoryItems, userRoles } from "@shared/schema";
import { getActiveUserId } from "./authMiddleware";

export type ClientWorkspace = { userId: string; companyId: string | null; role: string };
export class ClientWorkspaceError extends Error {
  status = 403;
  code = "CLIENT_WORKSPACE_DENIED";
}

/** No first-company fallback. An association is always deliberate and verified. */
export async function assertClientCompanyAssociation(userId: string | null | undefined, companyId: string, write = false) {
  if (!userId) throw new ClientWorkspaceError("Verified client membership required");
  const [row] = await db.select({ company: companies, membership: companyMemberships })
    .from(companyMemberships).innerJoin(companies, eq(companyMemberships.companyId, companies.id))
    .where(and(eq(companyMemberships.userId, userId), eq(companies.id, companyId),
      eq(companyMemberships.status, "active"), eq(companies.isActive, true)));
  if (!row || !["client", "both"].includes(row.company.classification) ||
      !["owner", "admin", "member", "viewer"].includes(row.membership.role) ||
      (write && row.membership.role === "viewer")) {
    throw new ClientWorkspaceError("Active client membership with appropriate permissions required");
  }
  return row;
}

/** Requests carry their own context so overlapping browser requests cannot change scope. */
export async function clientWorkspace(req: Request, write = false): Promise<ClientWorkspace> {
  const userId = getActiveUserId(req);
  if (!userId) throw new ClientWorkspaceError("Authentication required");
  const [profile] = await db.select({ id: userRoles.id }).from(userRoles).where(and(
    eq(userRoles.userId, userId), eq(userRoles.isActive, true), inArray(userRoles.role, ["client", "admin"])));
  if (!profile) throw new ClientWorkspaceError("An active client profile is required");
  // Document/checkout navigations cannot carry custom headers; explicit query
  // scope is equally untrusted and undergoes the same membership validation.
  const selected = req.get("X-Client-Workspace") || (typeof req.query.workspace === "string" ? req.query.workspace : "personal");
  const supplied = req.body?.companyId;
  if (supplied && supplied !== selected) throw new ClientWorkspaceError("Company association must match the selected workspace");
  if (selected === "personal") return { userId, companyId: null, role: "owner" };
  const row = await assertClientCompanyAssociation(userId, selected, write);
  return { userId, companyId: selected, role: row.membership.role };
}

export function workspaceContains(context: ClientWorkspace, record: { userId: string | null; companyId?: string | null }) {
  return context.companyId ? record.companyId === context.companyId :
    !record.companyId && record.userId === context.userId;
}

export function workspaceRecords(context: ClientWorkspace, resource: "quotes"): Promise<(typeof quotes.$inferSelect)[]>;
export function workspaceRecords(context: ClientWorkspace, resource: "addresses"): Promise<(typeof savedAddresses.$inferSelect)[]>;
export async function workspaceRecords(context: ClientWorkspace, resource: "quotes" | "addresses") {
  if (resource === "quotes") return db.select().from(quotes).where(context.companyId
    ? eq(quotes.companyId, context.companyId)
    : and(eq(quotes.userId, context.userId), isNull(quotes.companyId)));
  return db.select().from(savedAddresses).where(context.companyId
    ? eq(savedAddresses.companyId, context.companyId)
    : and(eq(savedAddresses.userId, context.userId), isNull(savedAddresses.companyId)));
}

/** Runs before all legacy and current routers, including commercial subrouters. */
export const clientWorkspaceGuard: RequestHandler = async (req, res, next) => {
  const path = req.originalUrl.split("?")[0];
  const clientResource = /^\/api\/client\/(dashboard|quotes|dispatch\/quotes)(\/|$)/.test(path);
  const addressResource = /^\/api\/addresses(\/|$)/.test(path);
  const draftResource = /^\/api\/quotes\/[^/]+(?:\/|$)/.test(path);
  const inventoryResource = /^\/api\/inventory(?:\/|$)/.test(path);
  const ratingResource = path === "/api/ratings" && req.method === "POST";
  if (!clientResource && !addressResource && !draftResource && !inventoryResource && !ratingResource) return next();
  if (!getActiveUserId(req)) return next(); // Existing guest/session authorization remains authoritative.
  try {
    if (!clientResource && !addressResource && !req.get("X-Client-Workspace")) {
      const { getPlatformAdminAccess } = await import("./authMiddleware");
      const access = await getPlatformAdminAccess(getActiveUserId(req)!, (req as any).session?.activePlatformRole);
      const permission = ratingResource ? "module:ratings" : "module:quotes";
      if (access.effectivePermissions.includes("*") || access.effectivePermissions.includes(permission))
        return next(); // Original handlers still enforce action, private-draft and ownership boundaries.
    }
    const write = !["GET", "HEAD", "OPTIONS"].includes(req.method);
    const context = await clientWorkspace(req, write);
    const quoteMatch = path.match(/^\/api\/(?:client\/(?:dispatch\/)?quotes|quotes)\/([^/]+)/);
    let id = quoteMatch?.[1] === "partial" ? req.body?.id : quoteMatch?.[1];
    if (ratingResource || path === "/api/inventory" || path === "/api/quotes/calculate-estimate") id = req.body?.quoteId;
    if (inventoryResource && path !== "/api/inventory") {
      const recordId = path.split("/").pop()!;
      if (["PATCH", "DELETE"].includes(req.method)) {
        const [item] = await db.select({ quoteId: inventoryItems.quoteId }).from(inventoryItems).where(eq(inventoryItems.id, recordId));
        id = item?.quoteId;
      } else id = recordId;
    }
    if (id && !["calculate-estimate", "storage-recommendation"].includes(id)) {
      const [quote] = await db.select().from(quotes).where(eq(quotes.id, id));
      if (quote?.userId && !workspaceContains(context, quote))
        throw new ClientWorkspaceError("This quote is not in the selected workspace");
      // Shared read access never confers a different customer's binding authority.
      if (write && quote?.userId && quote.userId !== context.userId)
        throw new ClientWorkspaceError("Only the authorized customer may act on this quote");
    }
    res.set("Cache-Control", "no-store");
    next();
  } catch (error) {
    if (!(error instanceof ClientWorkspaceError)) return next(error);
    res.set("X-Client-Workspace-Denied", "true");
    res.status(error.status).json({ message: error.message, code: error.code });
  }
};
