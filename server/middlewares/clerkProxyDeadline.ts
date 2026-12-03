import type { ClientRequest, IncomingMessage, ServerResponse } from "node:http";

// Socket inactivity is not a total deadline: queueing and trickled responses
// can otherwise hold authentication requests open for minutes.
export const CLERK_PROXY_DEADLINE_MS = 15_000;

export function clerkProxyDeadline(
  req: IncomingMessage,
  res: ServerResponse,
  timeoutMs: number,
  onTimeout: () => void,
) {
  let stopped = false;
  let outgoing: ClientRequest | undefined;
  let response: IncomingMessage | undefined;
  const cleanup = () => {
    clearTimeout(timer);
    req.off("aborted", cancel);
    res.off("close", cancel);
    res.off("finish", finish);
  };
  const cancel = () => {
    if (stopped) return;
    stopped = true;
    cleanup();
    // Do not destroy a shared Agent or a socket belonging to another caller.
    req.unpipe();
    response?.destroy();
    outgoing?.destroy();
  };
  const finish = () => {
    if (stopped) return;
    stopped = true;
    cleanup();
  };
  const timer = setTimeout(() => {
    if (stopped) return;
    onTimeout();
    cancel();
    if (res.destroyed) return;
    if (res.headersSent) {
      // A partial asset cannot be replaced by a successful/truncated response.
      res.destroy();
    } else {
      res.writeHead(504, { "content-length": "0", "cache-control": "no-store" });
      res.end();
    }
  }, timeoutMs);
  timer.unref();
  req.once("aborted", cancel);
  res.once("close", cancel);
  res.once("finish", finish);

  return {
    get stopped() { return stopped; },
    get hasResponse() { return response !== undefined; },
    trackRequest(value: ClientRequest) {
      // http-proxy emits proxyReq only when a socket is assigned. A caller
      // whose deadline expired in the Agent queue must never be sent later.
      if (stopped) { value.destroy(); return false; }
      outgoing = value;
      return true;
    },
    trackResponse(value: IncomingMessage) {
      if (stopped) { value.destroy(); return false; }
      response = value;
      return true;
    },
    cancel,
  };
}
