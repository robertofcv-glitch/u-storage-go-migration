import { readFile } from "node:fs/promises";
import pg from "pg";
import { assertIsolatedTestTarget } from "../server/testSupport/databaseTarget.ts";

assertIsolatedTestTarget(process.env);
const manifest = JSON.parse(await readFile(process.env.ISOLATED_TEST_MANIFEST, "utf8"));
const client = new pg.Client({ connectionString: manifest.url });
try {
  await client.connect();
  const result = await client.query("SELECT run_id FROM isolated_test_marker");
  if (result.rows.length !== 1 || result.rows[0].run_id !== manifest.runId) {
    throw new Error("Isolated test database marker does not match this run");
  }
} finally {
  await client.end();
}

// Test HTTP servers may use loopback; upstream APIs must be injected/mocked.
const fetchLocal = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("External network requests are disabled in isolated tests");
  }
  return fetchLocal(input, init);
};
