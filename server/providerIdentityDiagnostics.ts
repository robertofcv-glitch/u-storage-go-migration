import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { safeErrorMetadata } from "./privateLogging";

// The SDK replaces fetch errors with an unexpected_error and discards cause.
// Observe only native transport errors inside these two read operations. Never
// retain the diagnostics request (which contains authorization headers).
const reads = new AsyncLocalStorage<{ transport?: Record<string, string | number> }>();
const requests = new WeakMap<object, { transport?: Record<string, string | number> }>();
channel("undici:request:create").subscribe((message: unknown) => {
  const read = reads.getStore();
  const request = (message as { request?: object })?.request;
  if (read && request) requests.set(request, read);
});
channel("undici:request:error").subscribe((message: unknown) => {
  const { request, error } = message as { request?: object; error?: unknown };
  // A reused socket can emit from a different async context. Associate at
  // creation rather than assigning its error to whichever read is active now.
  const read = request ? requests.get(request) : undefined;
  if (read) read.transport = safeErrorMetadata(error);
});

export function providerFailure(error: unknown) {
  const metadata = safeErrorMetadata(error);
  const status = metadata.providerStatus;
  const code = metadata.code;
  const failureClass = status === 429 ? "provider-throttled"
    : typeof status === "number" && status >= 500 ? "provider-failure"
    : typeof status === "number" && status >= 400 ? "provider-rejected"
    : ["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].includes(String(code)) ? "provider-timeout"
    : ["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_SOCKET"].includes(String(code)) ? "provider-transport"
    : "provider-unknown";
  // Provider 401/403 can mean an invalid backend credential, not a revoked
  // browser session. Only a returned session status is definitive revocation.
  return { failureClass, ...metadata };
}

export async function observeProviderRead<T>(operation: () => Promise<T>): Promise<T> {
  return reads.run({}, async () => {
    try { return await operation(); }
    catch (error) {
      const transport = reads.getStore()?.transport;
      if (!transport || !Object.keys(transport).length) throw error;
      // Keep the original SDK failure in cause; only authored fields are added.
      throw Object.assign(new Error("Provider identity read unavailable", { cause: error }), transport);
    }
  });
}
