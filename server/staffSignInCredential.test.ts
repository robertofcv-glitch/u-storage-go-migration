import test from "node:test";
import assert from "node:assert/strict";
import { hasStaffSignInCredential, type StaffSignInEvidence } from "./staffSignup";

const evidence = (patch: Partial<StaffSignInEvidence> = {}): StaffSignInEvidence => ({
  id: "synthetic-provider-user", passwordEnabled: false, primaryEmailAddressId: "primary",
  emailAddresses: [{ id: "primary", emailAddress: "staff@example.test", verification: { status: "verified" } }],
  ...patch,
});
test("Clerk authentication with a verified primary email needs no password, external-account or profile setup", () => {
  assert.equal(hasStaffSignInCredential(evidence()), true);
  assert.equal(hasStaffSignInCredential(evidence({ passwordEnabled: true })), true);
  assert.equal(hasStaffSignInCredential(evidence({ externalAccounts: [{
    provider: "google", emailAddress: "different@example.test", verification: null,
  }] })), true, "provider identity verification is authoritative; OAuth linkage is not another signup gate");
});
test("missing or unverified primary email cannot be replaced by browser metadata or a password", () => {
  for (const passwordEnabled of [false, true]) {
    assert.equal(hasStaffSignInCredential(evidence({ passwordEnabled, emailAddresses: [] })), false);
    assert.equal(hasStaffSignInCredential(evidence({ passwordEnabled, emailAddresses: [
      { id: "primary", emailAddress: "staff@example.test", verification: { status: "unverified" } },
    ] })), false);
  }
});
