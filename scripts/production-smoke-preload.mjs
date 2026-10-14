import { readFile, appendFile } from "node:fs/promises";
import { appendFileSync } from "node:fs";
import net from "node:net";
import pg from "pg";
import { assertIsolatedTestTarget } from "../server/testSupport/databaseTarget.ts";

// Test-only preload, never part of the deployment command or compiled bundle.
assertIsolatedTestTarget({ ...process.env, NODE_ENV: "test" });
if (process.env.NODE_ENV !== "production") throw new Error("Smoke child must be production");
// Native Clerk middleware still validates configuration for anonymous requests.
// Never inherit real credentials; these nonworking fixture keys do not grant
// sign-in, and all external SDK requests remain blocked below.
process.env.CLERK_PUBLISHABLE_KEY = `pk_test_${Buffer.from("clerk.synthetic.test$").toString("base64")}`;
process.env.CLERK_SECRET_KEY = "sk_test_synthetic_smoke_not_a_credential";
const manifest = JSON.parse(await readFile(process.env.ISOLATED_TEST_MANIFEST, "utf8"));
const client = new pg.Client({ connectionString: manifest.url });
try {
  await client.connect();
  const result = await client.query("SELECT run_id FROM isolated_test_marker");
  if (result.rows.length !== 1 || result.rows[0].run_id !== manifest.runId) throw new Error("Smoke marker mismatch");
} finally {
  await client.end();
}

const evidence = process.env.SMOKE_NETWORK_EVIDENCE;
if (!evidence) throw new Error("Missing smoke network evidence target");
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.href === "https://replit.com/oidc/.well-known/openid-configuration") {
    await appendFile(evidence, "controlled_oidc_discovery\n");
    return Response.json({
      issuer: "https://replit.com/oidc",
      authorization_endpoint: "https://example.invalid/authorize",
      token_endpoint: "https://example.invalid/token",
      jwks_uri: "https://example.invalid/jwks",
      response_types_supported: ["code"], subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
    });
  }
  if (url.hostname !== "127.0.0.1") {
    await appendFile(evidence, "blocked_external_fetch\n");
    throw new Error("External fetch disabled in compiled smoke");
  }
  return nativeFetch(input, init);
};

// Also contain SDKs using HTTP(S)/TLS rather than fetch. Only this run's
// PostgreSQL port is needed by the app; no connector or provider can escape.
const nativeConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof options === "object" ? options.host : args[1];
  const port = typeof options === "object" ? options.port : options;
  if (host !== "127.0.0.1" || String(port) !== new URL(manifest.url).port) {
    // Synchronous record because a thrown SDK error can be swallowed by callers.
    appendFileSync(evidence, "blocked_external_socket\n");
    throw new Error("Non-fixture socket disabled in compiled smoke");
  }
  return nativeConnect.apply(this, args);
};
