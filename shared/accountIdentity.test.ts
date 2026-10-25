import assert from "node:assert/strict";
import test from "node:test";
import { accountIdentityLabel, accountIdentityParts } from "./accountIdentity";

test("account identities distinguish duplicate names without inventing missing sign-in data", () => {
  assert.equal(accountIdentityLabel({ fullName: "Same Name", email: "one@example.test" }), "Same Name · one@example.test");
  assert.notEqual(accountIdentityLabel({ fullName: "Same Name", email: "two@example.test" }),
    accountIdentityLabel({ fullName: "Same Name", email: "one@example.test" }));
  assert.deepEqual(accountIdentityParts({ firstName: "First", lastName: "Last", email: "a@example.test" }), { name: "First Last", email: "a@example.test" });
  assert.equal(accountIdentityLabel({ email: "only@example.test" }), "No name · only@example.test");
  assert.equal(accountIdentityLabel({ fullName: "Same Name" }, true), "Same Name · Correo de cuenta no disponible");
  assert.equal(accountIdentityLabel({ fullName: "only@example.test", email: "only@example.test" }, true), "Sin nombre · only@example.test");
  assert.equal(accountIdentityLabel(null, true), "Sin nombre · Correo de cuenta no disponible");
  const businessContact = { fullName: null, email: null, contactEmail: "business@example.test",
    intakeEmail: "intake@example.test", invitedEmail: "invite@example.test" };
  assert.equal(accountIdentityLabel(businessContact), "No name · Account email unavailable");
});
