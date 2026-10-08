import test from "node:test";
import assert from "node:assert/strict";
import { getClaraAvailability, claraUnavailableResponse, claraFailureResponse } from "../../shared/claraAvailability";

test("active agent without credentials is unavailable, not ready", () => {
  assert.equal(getClaraAvailability(true, false), "not_configured");
  assert.equal(getClaraAvailability(true, true), "ready");
  assert.equal(getClaraAvailability(false, true), "disabled");
  assert.equal(getClaraAvailability(false, false), "disabled");
});

test("missing connection returns actionable Spanish and English without retry promises", () => {
  const es = claraUnavailableResponse("not_configured", "es-MX");
  const en = claraUnavailableResponse("not_configured", "en");
  assert.equal(es.code, "AI_NOT_CONFIGURED");
  assert.match(es.message, /Clara aún no está conectada/);
  assert.match(en.message, /Clara is not connected/);
  assert.match(es.message, /CSV\/Excel/);
  assert.doesNotMatch(es.message, /intenta de nuevo|Claude|GPT-5|credentials/);
});

test("disabled configuration is distinct from missing provider setup", () => {
  assert.equal(claraUnavailableResponse("disabled", "es").code, "AI_DISABLED");
  assert.match(claraUnavailableResponse("disabled", "en").message, /disabled/);
});

test("provider failure is a safe 502 rather than a raw English exception", () => {
  const error = new Error("private response credentials synthetic-key");
  error.name = "AiProviderError";
  const response = claraFailureResponse(error, "es");
  assert.equal(response.status, 502);
  assert.equal(response.body.code, "AI_REQUEST_FAILED");
  assert.match(response.body.message, /inventario no se modificó/);
  assert.doesNotMatch(JSON.stringify(response), /private|credentials|synthetic-key/);
});

test("safety refusal and unexpected server errors have distinct safe responses", () => {
  const error = new Error("private model response");
  error.name = "SafetyRefusalError";
  assert.equal(claraFailureResponse(error, "en").status, 422);
  assert.equal(claraFailureResponse(error, "en").body.code, "AI_REQUEST_REFUSED");
  assert.equal(claraFailureResponse(new Error("private database details"), "en").status, 500);
  assert.doesNotMatch(JSON.stringify(claraFailureResponse(error, "en")), /private/);
});
