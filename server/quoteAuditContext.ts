import { AsyncLocalStorage } from "node:async_hooks";
export const quoteAuditContext = new AsyncLocalStorage<{ actorId: string | null }>();
