import test from "node:test";
import assert from "node:assert/strict";
import { installPrivateConsole } from "./privateLogging";
import { logServiceOperationFailure, unexpectedServiceOperationFailure } from "./serviceOperationFailure";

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
