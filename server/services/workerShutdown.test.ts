import test from "node:test";
import assert from "node:assert/strict";
import { beginWorkerShutdown, drainWorkers, exclusiveWorker } from "./workerExecution";

test("shutdown rejects new runs and waits without releasing a live worker claim on timeout", async () => {
  let ready!: () => void, finish!: () => void;
  const entered = new Promise<void>(resolve => { ready = resolve; });
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const running = exclusiveWorker("shutdown-fixture", async () => { ready(); await gate; return "done"; });
  await entered;
  assert.equal(await drainWorkers(1), false);
  assert.equal((await exclusiveWorker("shutdown-fixture", async () => "must-not-run")).state, "overlap");
  beginWorkerShutdown();
  await assert.rejects(exclusiveWorker("another-fixture", async () => "must-not-start"), /shutdown/);
  finish();
  assert.equal((await running).state, "completed");
  assert.equal(await drainWorkers(100), true);
});
