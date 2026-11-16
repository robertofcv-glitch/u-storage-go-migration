import type { Server } from "node:http";

/** Stop admitting requests and let active HTTP responses finish within a budget. */
export function drainHttpServer(server: Server, timeoutMs = 30_000): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (drained: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(drained);
    };
    const timer = setTimeout(() => {
      finish(false);
      server.closeAllConnections();
    }, timeoutMs);
    server.close(error => finish(!error));
    server.closeIdleConnections();
  });
}
