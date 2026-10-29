import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { channel } from "node:diagnostics_channel";
import { createClerkClient } from "@clerk/backend";
import { observeProviderRead, providerFailure } from "./providerIdentityDiagnostics";
import { installPrivateConsole, logEvent } from "./privateLogging";

test("real SDK synthetic upstream: delays, statuses, reset transport and request isolation", async () => {
  let outcome = 200, requests = 0;
  const server = createServer((_req, res) => {
    requests++;
    if (outcome === 0) { res.destroy(); return; }
    setTimeout(() => {
      res.writeHead(outcome, { "content-type": "application/json" });
      res.end(JSON.stringify(outcome === 200 ? { object: "session", id: "private-session", user_id: "private-user", status: "active" }
        : { errors: [{ code: "synthetic_private_code", message: "private-token private-cookie", long_message: "private-email" }] }));
    }, 25);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const apiUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const client = createClerkClient({ secretKey: "sk_test_synthetic_not_a_provider_credential", apiUrl });
  try {
    const start = performance.now();
    assert.equal((await observeProviderRead(() => client.sessions.getSession("synthetic"))).status, "active");
    assert.ok(performance.now() - start >= 20);
    for (const [status, expected] of [[429, "provider-throttled"], [503, "provider-failure"], [401, "provider-rejected"], [404, "provider-rejected"], [0, "provider-transport"]] as const) {
      outcome = status;
      const before = requests;
      await assert.rejects(observeProviderRead(() => client.sessions.getSession("synthetic")), error => {
        assert.equal(providerFailure(error).failureClass, expected);
        if (status) assert.equal(providerFailure(error).providerStatus, status);
        return true;
      });
      // Native fetch may transparently retry a reset reused connection; the SDK
      // itself has no read retry budget or ten-second timeout.
      assert.ok(requests - before <= 2);
    }
    const [timeout, unknown] = await Promise.all([
      observeProviderRead(async () => {
        const request = {};
        channel("undici:request:create").publish({ request });
        channel("undici:request:error").publish({ request, error: { code: "UND_ERR_CONNECT_TIMEOUT", message: "private-token" } });
        await new Promise(resolve => setTimeout(resolve, 5));
        throw new Error("SDK discarded transport");
      }).catch(providerFailure),
      observeProviderRead(async () => { throw new Error("private-token"); }).catch(providerFailure),
    ]);
    assert.equal(timeout.failureClass, "provider-timeout");
    assert.equal(unknown.failureClass, "provider-unknown", "concurrent requests must not share evidence");
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("auth diagnostics allow classifications and bounded timing, never arbitrary provider data", async () => {
  assert.equal(providerFailure({ status: 401, cause: { code: "ECONNRESET" } }).failureClass, "provider-rejected",
    "an eventual definitive provider response takes precedence over an earlier transport reset");
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  const privateData = "private-token private-cookie private-session private-user private-email";
  try {
    for (const failureClass of ["provider-timeout", "provider-transport", "provider-throttled", "provider-failure", "provider-rejected", "provider-unknown", privateData]) {
      logEvent("auth.identity_failed", { stage: "provider-session", failureClass, stageDurationMs: 10018.5,
        error: { status: 429, message: privateData, headers: privateData, body: privateData, errors: [{ message: privateData }] } });
    }
    assert.equal(JSON.parse(lines[0]).stageDurationMs, 10019);
    assert.equal(JSON.parse(lines[0]).providerStatus, 429);
    assert.equal(JSON.parse(lines.at(-1)!).failureClass, undefined);
    for (const value of privateData.split(" ")) assert.ok(!lines.join("").includes(value));
  } finally { restore(); }
});
