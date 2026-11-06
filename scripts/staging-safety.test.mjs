import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const baseEnv = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].flatMap(key =>
  process.env[key] ? [[key, process.env[key]]] : []));

test("post-merge never invokes custom DDL during migration isolation or production", () => {
  const root = mkdtempSync(join(tmpdir(), "merge-safety-"));
  try {
    const stub = join(root, "npm");
    const log = join(root, "calls");
    writeFileSync(stub, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$CALL_LOG"\n');
    chmodSync(stub, 0o700);
    for (const guarded of [{ MIGRATION_MODE: "true" }, { NODE_ENV: "production" }, { REPLIT_DEPLOYMENT: "1" }]) {
      writeFileSync(log, "");
      execFileSync("bash", ["scripts/post-merge.sh"], {
        env: { ...baseEnv, ...guarded, PATH: `${root}:${baseEnv.PATH}`, CALL_LOG: log },
      });
      assert.equal(readFileSync(log, "utf8"), "install --no-audit --no-fund\n");
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("direct migration command fails before any database access in guarded modes", () => {
  // An empty environment (outgoing services live, no explicit DDL approval) is guarded too.
  for (const guarded of [{ MIGRATION_MODE: "true" }, { NODE_ENV: "production" }, { REPLIT_DEPLOYMENT: "1" }, {}]) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/run-migrations.ts"], {
      env: { ...baseEnv, ...guarded }, encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Custom migrations are disabled/);
    assert.doesNotMatch(result.stderr, /DATABASE_URL is required/);
  }
});

test("deployment contract preserves autoscale, live outgoing services and independent recovery gate", () => {
  const config = readFileSync(".replit", "utf8");
  const deployment = config.match(/\[deployment\]([\s\S]*?)(?=\n\[)/)?.[1];
  assert.match(deployment, /deploymentTarget = "autoscale"/);
  assert.match(deployment, /build = \["npm", "run", "build"\]/);
  assert.match(deployment, /run = \["npm", "run", "start"\]/);
  // Outgoing services are live: the outbound pause is preview/test-only, never a deployed setting.
  assert.doesNotMatch(config, /^MIGRATION_MODE\s*=/m);
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.equal(pkg.scripts.start, "NODE_ENV=production node dist/index.cjs");
  assert.equal(pkg.scripts["start:safety-gate"], "node scripts/migration-gate.mjs");
  const gate = readFileSync("scripts/migration-gate.mjs", "utf8");
  assert.deepEqual([...gate.matchAll(/^import .* from "([^"]+)";$/gm)].map(match => match[1]), ["node:http"]);
  assert.doesNotMatch(gate, /\brequire\s*\(|\bimport\s*\(/);
});
