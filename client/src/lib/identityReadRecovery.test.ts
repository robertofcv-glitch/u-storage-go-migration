import test from "node:test";
import assert from "node:assert/strict";
import { identityRetryDelays, transientIdentityFailure } from "./identityReadRecovery";

test("identity-only retry policy excludes denials, schema, malformed identity and provider credentials", () => {
  assert.deepEqual(identityRetryDelays, [1000, 3000]);
  for (const error of [
    { status: 503, code: "IDENTITY_UNAVAILABLE_provider-session" },
    { status: 503, code: "IDENTITY_UNAVAILABLE_provider-user" },
    { status: 503, code: "IDENTITY_UNAVAILABLE_account-response" },
    { status: 503, code: "IDENTITY_NETWORK_UNAVAILABLE" },
    { status: 429 }, { status: 502 }, { status: 504 },
  ]) assert.equal(transientIdentityFailure(error), true);
  for (const error of [
    { status: 401 }, { status: 403 }, { status: 409 },
    { status: 503, code: "ACCOUNT_SCHEMA_NOT_READY" },
    { status: 503, code: "ACCOUNT_MODE_DISABLED" },
    { status: 503, code: "SOURCE_READ_ONLY" },
    { status: 503, code: "IDENTITY_BRIDGE_UNAVAILABLE" },
    { status: 503, code: "IDENTITY_UNAVAILABLE_local-identity" },
    { status: 503, code: "IDENTITY_UNAVAILABLE_provider-session", retryable: false },
    { name: "AbortError" }, null,
  ]) assert.equal(transientIdentityFailure(error), false);
});
