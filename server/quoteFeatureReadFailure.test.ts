import assert from "node:assert/strict";
import test from "node:test";
import { quoteFeatureReadFailure } from "./quoteFeatureReadFailure";
import { installPrivateConsole } from "./privateLogging";
import { quoteFeatureReadStages } from "./quoteReadContract";

test("quote feature failures retain classifications, correlate references and never expose private SQL", () => {
  const logs: string[] = [];
  const restore = installPrivateConsole(line => logs.push(line));
  try {
    for (const stage of quoteFeatureReadStages) {
      for (const databaseCode of ["42P01", "42703", "42501", "25006", "ECONNRESET", undefined]) {
        const res = {
          statusCode: 200, body: undefined as any, cache: "",
          status(value: number) { this.statusCode = value; return this; },
          set(_key: string, value: string) { this.cache = value; return this; },
          json(value: unknown) { this.body = value; return this; },
        };
        const error = new Error("private customer SQL", { cause: {
          code: databaseCode, message: "private customer address", query: "private SQL",
          parameters: ["private email@example.invalid"],
        } });
        quoteFeatureReadFailure(res as any, error, stage);
        assert.equal(res.statusCode, ["42P01", "42703", "42501", "25006"].includes(databaseCode || "") ? 503 : 500);
        assert.equal(res.cache, "no-store");
        assert.equal(res.body.quote, undefined);
        assert.equal(res.body.mine, undefined);
        assert.match(res.body.supportReference, /^[0-9a-f-]{36}$/);
        const record = JSON.parse(logs.at(-1)!);
        assert.equal(record.stage, stage);
        assert.equal(record.code, databaseCode);
        assert.equal(record.supportReference, res.body.supportReference);
        assert.equal(record.status, res.statusCode);
        assert.ok(!JSON.stringify(res.body).includes("private"));
      }
    }
    assert.ok(!logs.join("\n").includes("private"));
    assert.equal(new Set(logs.map(line => JSON.parse(line).supportReference)).size, logs.length);
  } finally { restore(); }
});
