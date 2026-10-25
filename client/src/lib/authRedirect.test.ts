import assert from "node:assert/strict";
import { test } from "node:test";
import { isExplicitNonPartnerReturn, isPartnerInvitationReturn, partnerMembershipLanding, postSignInPath } from "./authRedirect";

const joinedClient = { roles: [{ role: "client" }] };

test("invitation return-to survives sign-in/sign-up without granting dashboard access", () => {
  const invitation = "/mover/invitations/invite_9a7f-token";
  assert.equal(isPartnerInvitationReturn(invitation), true);
  assert.equal(postSignInPath(joinedClient, invitation), invitation);
  assert.equal(isPartnerInvitationReturn("/mover/invitations/%2Fattacker"), false);
  assert.equal(postSignInPath(joinedClient, "/mover/dashboard/company"), "/dashboard");
});

test("an active partner membership supplies normal role-aware post-sign-in landing", () => {
  assert.equal(partnerMembershipLanding({
    activeCompanyId: "company-1",
    companies: [{ company: { id: "company-1" }, membership: { role: "operative", status: "active" } }],
  }), "/mover/dashboard/my-jobs");
  assert.equal(partnerMembershipLanding({
    activeCompanyId: "company-2",
    companies: [
      { company: { id: "company-1" }, membership: { role: "operative", status: "active" } },
      { company: { id: "company-2" }, membership: { role: "admin", status: "active" } },
    ],
  }), "/mover/dashboard");
  assert.equal(partnerMembershipLanding({
    activeCompanyId: null,
    companies: [{ company: { id: "company-1" }, membership: { role: "operative", status: "active" } }],
  }), "/mover/dashboard", "a missing active selection leads to explicit company selection, never a guessed company");
  assert.equal(partnerMembershipLanding({ activeCompanyId: null, companies: [] }), null);
});

test("return path classification preserves explicit non-partner requests and applies the shared partner role matrix", () => {
  assert.equal(isExplicitNonPartnerReturn(joinedClient, "/dashboard"), true);
  assert.equal(isExplicitNonPartnerReturn(joinedClient, "/dashboard/quotes?draft=7"), true);
  assert.equal(isExplicitNonPartnerReturn(joinedClient, "/about?from=auth"), true);
  assert.equal(isExplicitNonPartnerReturn(joinedClient, "/mover/dashboard/my-jobs"), false);
  assert.equal(postSignInPath(joinedClient, "/mover/dashboard/my-jobs", "operative"), "/mover/dashboard/my-jobs");
  assert.equal(postSignInPath(joinedClient, "/mover/dashboard/company", "operative"), "/dashboard");
});
