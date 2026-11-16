import test from "node:test";
import assert from "node:assert/strict";
import { beginWorkerShutdown, drainWorkers, exclusiveWorker } from "./workerExecution";
import { createServer, request } from "node:http";
import { drainHttpServer } from "./httpShutdown";

test("shutdown rejects new runs and waits without releasing a live worker claim on timeout", async () => {
  let ready!: () => void, finish!: () => void;
  const entered = new Promise<void>(resolve => { ready = resolve; });
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const running = exclusiveWorker("shutdown-fixture", async () => { ready(); await gate; return "done"; });
  await entered;
  let admitted!: () => void, releaseRequest!: () => void;
  const requestEntered = new Promise<void>(resolve => { admitted = resolve; });
  const requestGate = new Promise<void>(resolve => { releaseRequest = resolve; });
  const server = createServer(async (_req, res) => {
    admitted();
    await requestGate;
    try {
      await exclusiveWorker("late-http-fixture", async () => "must-not-start");
      res.end("unexpected");
    } catch {
      res.writeHead(503, { "content-length": "8" });
      res.end("stopping");
    }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const response = new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: (server.address() as any).port, agent: false }, res => {
      let body = "";
      res.on("data", chunk => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode!, body }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
  await requestEntered;
  assert.equal(await drainWorkers(1), false);
  assert.equal((await exclusiveWorker("shutdown-fixture", async () => "must-not-run")).state, "overlap");
  beginWorkerShutdown();
  const httpDrain = drainHttpServer(server, 2_000);
  let jointFinished = false;
  const jointDrain = Promise.all([drainWorkers(2_000), httpDrain])
    .then(result => { jointFinished = true; return result; });
  await assert.rejects(exclusiveWorker("another-fixture", async () => "must-not-start"), /shutdown/);
  releaseRequest();
  assert.deepEqual(await response, { status: 503, body: "stopping" },
    "an admitted request must finish its safe rejection instead of losing its connection");
  assert.equal(jointFinished, false, "HTTP completion must not terminate a live worker");
  finish();
  assert.equal((await running).state, "completed");
  assert.equal(await drainWorkers(100), true);
  assert.deepEqual(await jointDrain, [true, true]);
});
