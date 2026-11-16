import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type Server } from "node:http";
import { drainHttpServer } from "./httpShutdown";

async function listen(server: Server) {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

function get(port: number) {
  return new Promise<string>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, agent: false }, res => {
      let body = "";
      res.on("data", chunk => { body += chunk; });
      res.on("end", () => resolve(body));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

test("HTTP shutdown waits for an admitted response even when background workers are already idle",
  { timeout: 5_000 }, async () => {
    let entered!: () => void;
    const admitted = new Promise<void>(resolve => { entered = resolve; });
    let finishResponse!: () => void;
    const server = createServer((_req, res) => {
      finishResponse = () => res.end("complete");
      entered();
    });
    const port = await listen(server);
    try {
      const response = get(port);
      await admitted;
      let drained = false;
      const shutdown = Promise.all([Promise.resolve(true), drainHttpServer(server, 1_000)])
        .then(result => { drained = true; return result; });
      await new Promise(resolve => setTimeout(resolve, 20));
      assert.equal(drained, false, "idle workers must not terminate an active HTTP request");
      assert.equal(server.listening, false, "new connections are no longer admitted");
      finishResponse();
      assert.equal(await response, "complete");
      assert.deepEqual(await shutdown, [true, true]);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

test("HTTP shutdown has a bounded deadline and reports an interrupted request",
  { timeout: 5_000 }, async () => {
    let entered!: () => void;
    const admitted = new Promise<void>(resolve => { entered = resolve; });
    const server = createServer(() => { entered(); });
    const port = await listen(server);
    try {
      const response = get(port).then(() => "unexpected completion", () => "interrupted");
      await admitted;
      assert.equal(await drainHttpServer(server, 20), false);
      assert.equal(await response, "interrupted");
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

test("an already stopped server does not consume the shutdown deadline", async () => {
  assert.equal(await drainHttpServer(createServer(), 1_000), false);
});
