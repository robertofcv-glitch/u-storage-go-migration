import assert from "node:assert/strict";
import test from "node:test";
import { quoteAccessCopy, quoteVerificationErrorCopy } from "./quoteSubmission";

test("invalid, expired, reused and throttled code errors stay safe in both languages", () => {
  for (const language of ["es", "en"] as const) {
    for (const code of ["form_code_incorrect", "verification_expired", "verification_already_verified", "unknown_error"]) {
      assert.equal(quoteVerificationErrorCopy({
        errors: [{ code, message: "Sensitive provider details: secret-code and private-reference" }],
      }, language), quoteAccessCopy[language].codeError);
    }
    for (const code of ["too_many_requests", "rate_limit_exceeded"]) {
      assert.equal(quoteVerificationErrorCopy({ errors: [{ code: "other" }, { code }] }, language), quoteAccessCopy[language].throttled);
    }
    assert.equal(quoteVerificationErrorCopy(null, language), quoteAccessCopy[language].codeError);
  }
});
