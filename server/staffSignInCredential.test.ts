import test from "node:test";
import assert from "node:assert/strict";
import { hasStaffSignInCredential, type StaffSignInEvidence } from "./staffSignup";

const evidence = (patch: Partial<StaffSignInEvidence> = {}): StaffSignInEvidence => ({
  id: "synthetic-provider-user", passwordEnabled: false, primaryEmailAddressId: "primary",
  emailAddresses: [{ id: "primary", emailAddress: "staff@example.test", verification: { status: "verified" } }],
  externalAccounts: [{ provider: "google", emailAddress: "staff@example.test", verification: { status: "verified" } }],
  ...patch,
});
test("verified Google matching the verified primary address satisfies staff sign-in without a password", () => {
  assert.equal(hasStaffSignInCredential(evidence()), true);
  assert.equal(hasStaffSignInCredential(evidence({ externalAccounts: [
    { provider: "oauth_google", emailAddress: "STAFF@example.test", verification: { status: "verified" } },
  ] })), true);
});
test("password credentials remain supported, but verified primary email is still mandatory", () => {
  assert.equal(hasStaffSignInCredential(evidence({ passwordEnabled: true, externalAccounts: [] })), true);
  for (const passwordEnabled of [false, true]) {
    assert.equal(hasStaffSignInCredential(evidence({ passwordEnabled, emailAddresses: [] })), false);
    assert.equal(hasStaffSignInCredential(evidence({ passwordEnabled, emailAddresses: [
      { id: "primary", emailAddress: "staff@example.test", verification: { status: "unverified" } },
    ] })), false);
  }
});
test("email codes, unverified/mismatched Google, other providers and metadata cannot satisfy the staff policy", () => {
  for (const externalAccounts of [
    undefined, [],
    [{ provider: "google", emailAddress: "staff@example.test", verification: null }],
    [{ provider: "google", emailAddress: "staff@example.test", verification: { status: "unverified" } }],
    [{ provider: "google", emailAddress: "other@example.test", verification: { status: "verified" } }],
    [{ provider: "oauth_github", emailAddress: "staff@example.test", verification: { status: "verified" } }],
  ]) assert.equal(hasStaffSignInCredential(evidence({ externalAccounts })), false);
  assert.equal(hasStaffSignInCredential({ ...evidence({ externalAccounts: [] }),
    publicMetadata: { googleVerified: true }, unsafeMetadata: { passwordEnabled: true },
  } as StaffSignInEvidence), false);
});
