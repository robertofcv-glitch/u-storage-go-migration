import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

test("existing-platform general pool saves normally while switch-enabled private telemetry commits reportable rows", { timeout: 120000 }, async () => {
  const child = spawn(process.execPath, ["--import", "tsx", "server/testSupport/websiteTelemetryRestored.ts"], {
    env: process.env, stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", chunk => output += chunk);
  child.stderr.on("data", chunk => output += chunk);
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject); child.once("exit", resolve);
  });
  assert.equal(code, 0, output);
  assert.match(output, /restored telemetry evidence passed/);
});
