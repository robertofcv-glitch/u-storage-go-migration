import test from "node:test";
import assert from "node:assert/strict";
import { parsePlatformInvitationCsv as parse } from "./platformInvitationImport";

const header = "fullName,email,roleSlug\n";
test("invitation CSV accepts BOM, reordered headers, quoted commas/newlines and normalized corporate email", () => {
  const result = parse('\uFEFFemail,roleSlug,fullName\r\nPERSON@U-STORAGE.COM.MX,sales,"Person, ""Example"""\r\n', ["sales"], []);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.rows, [{ line: 2, email: "person@u-storage.com.mx", roleSlug: "sales",
    fullName: 'Person, "Example"', errors: [] }]);
  assert.equal(parse('fullName;email;roleSlug\n"Person\nExample";p@u-storagelogistics.com;sales', ["sales"], []).rows[0].errors.length, 0);
});
test("every duplicate is blocked; pending emails, disallowed domains and roles remain invalid", () => {
  const result = parse(header + "One,p@u-storage.com.mx,sales\nTwo,P@U-STORAGE.COM.MX,sales\nOther,o@example.test,super_admin", ["sales"], ["p@u-storage.com.mx"]);
  assert.ok(result.rows.slice(0, 2).every(row => row.errors.includes("DUPLICATE_EMAIL") && row.errors.includes("PENDING_INVITATION_EXISTS")));
  assert.deepEqual(result.rows[2].errors, ["STAFF_EMAIL_NOT_ALLOWED", "ROLE_NOT_ASSIGNABLE"]);
});
test("CSV is bounded and malformed fields are rejected without partial import", () => {
  for (const [input, error] of [
    ["", "EMPTY"], [header, "EMPTY"], ["name,email,role\nA,a@u-storage.com.mx,sales", "INVALID_HEADERS"],
    [header + '"broken', "INVALID_CSV"], [header + 'One,p@u-storage.com.mx,sales,extra', "INVALID_CSV"],
    [header + '"One"oops,p@u-storage.com.mx,sales', "INVALID_CSV"],
    ["a".repeat(262145), "TOO_LARGE"],
    [header + Array.from({ length: 101 }, (_, i) => `Person ${i},p${i}@u-storage.com.mx,sales`).join("\n"), "TOO_MANY_ROWS"],
  ]) assert.equal(parse(input, ["sales"], []).error, error);
  assert.equal(parse(header + Array.from({ length: 100 }, (_, i) => `Person ${i},p${i}@u-storage.com.mx,sales`).join("\n"), ["sales"], []).rows.length, 100);
});
