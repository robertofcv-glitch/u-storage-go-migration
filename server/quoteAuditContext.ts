import { AsyncLocalStorage } from "node:async_hooks";
export const quoteAuditContext = new AsyncLocalStorage<{
  actorId: string | null;
  platformRole?: string | null;
  /** Populated only by server-side permission middleware, never request data. */
  platformRequirements?: Set<string>;
}>();
