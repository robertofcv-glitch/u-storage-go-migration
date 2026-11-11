import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "./db";
import { installPrivateConsole } from "./privateLogging";

test("an idle database connection reset is handled without exposing private error details", () => {
  const lines: string[] = [];
  const restore = installPrivateConsole(line => lines.push(line));
  try {
    const reset = Object.assign(new Error("private connection string and customer data"), {
      code: "ECONNRESET",
      connectionString: "private connection string",
    });
    assert.doesNotThrow(() => pool.emit("error", reset));
    assert.equal(lines.length, 1);
    const record = JSON.parse(lines[0]);
    assert.equal(record.event, "database.pool_idle_error");
    assert.equal(record.code, "ECONNRESET");
    assert.equal(record.level, "warn");
    assert.ok(!lines[0].includes("private connection string"));
    assert.ok(!lines[0].includes("customer data"));
  } finally {
    restore();
  }
});
