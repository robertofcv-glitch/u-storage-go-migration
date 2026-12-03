import test from "node:test";
import assert from "node:assert/strict";
import { installPrivateConsole } from "./privateLogging";
import { logServiceOperationFailure, unexpectedServiceOperationFailure, serviceCommandFailure, tagServiceCompletionFailure } from "./serviceOperationFailure";

test("service diagnostics separate technical failures from business conflicts without private values", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  let status = 0;
  let body: any;
  const response: any = {
    set() { return this; },
    status(value: number) { status = value; return this; },
    json(value: any) { body = value; return this; },
  };
  const secret = "private-person@example.test SQL TOKEN private-payload";
  try {
    const error = Object.assign(new Error(secret), { cause: { code: "42P01", message: secret, query: secret, params: [secret] } });
    unexpectedServiceOperationFailure(response, error);
    assert.equal(status, 500);
    assert.equal(body.code, "SERVICE_OPERATION_FAILED");
    assert.match(body.message, /No se pudo confirmar/);
    assert.match(body.supportReference, /^[0-9a-f-]{36}$/);
    logServiceOperationFailure(error, 403);
    logServiceOperationFailure(error, 409);
    logServiceOperationFailure(error, 400);
    const records = lines.map(line => JSON.parse(line));
    assert.deepEqual(records.map(row => row.failureClass), ["technical", "permission", "version-or-eligibility", "validation"]);
    assert.equal(records[0].supportReference, body.supportReference);
    assert.equal(records[0].code, "42P01");
    assert.ok(!JSON.stringify({ lines, body }).includes(secret));
    assert.ok(records.every(row => !row.message && !row.query && !row.params && !row.stack));
  } finally { restore(); }
});

test("service command failures classify safe Spanish feedback and bounded transaction steps without exposing the cause", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  let status = 0, body: any;
  const response: any = { set() { return this; }, status(value: number) { status = value; return this; },
    json(value: any) { body = value; return this; } };
  try {
    const secret = "SELECT private-email@example.test SQL customer evidence";
    for (const [failure, expectedStatus, expectedCode] of [
      [{ status: 409, code: "SERVICE_VERSION_CHANGED" }, 409, "SERVICE_VERSION_CHANGED"],
      [{ status: 409, code: "SERVICE_CONFIRMATION_REQUIRED" }, 409, "SERVICE_CONFIRMATION_REQUIRED"],
      [{ status: 409 }, 409, "SERVICE_NOT_ELIGIBLE"],
      [{ status: 403 }, 403, "SERVICE_PERMISSION_REQUIRED"],
      [{ status: 503 }, 503, "SERVICE_SETUP_REQUIRED"],
      [{ name: "ZodError" }, 400, "SERVICE_INVALID_INPUT"],
      [{ cause: { code: "40001" } }, 409, "SERVICE_VERSION_CHANGED"],
      [{ cause: { code: "42P01" } }, 503, "SERVICE_SETUP_REQUIRED"],
      [{ cause: { code: "P0001" } }, 500, "SERVICE_OPERATION_FAILED"],
    ] as const) {
      const error = Object.assign(new Error(secret), failure);
      tagServiceCompletionFailure(error, "commercial-recognition");
      serviceCommandFailure(response, error);
      assert.equal(status, expectedStatus);
      assert.equal(body.code, expectedCode);
      assert.match(body.message, /servicio|cotización|revisa|guardado|rol|protección/i);
      assert.equal(body.supportReference !== undefined, expectedStatus === 500);
      assert.equal(JSON.parse(lines.at(-1)!).stage, "commercial-recognition");
    }
    const error = new Error(secret);
    tagServiceCompletionFailure(error, secret);
    serviceCommandFailure(response, error);
    assert.equal(JSON.parse(lines.at(-1)!).stage, undefined);
    assert.ok(!JSON.stringify({ lines, body }).includes(secret));
  } finally { restore(); }
});
