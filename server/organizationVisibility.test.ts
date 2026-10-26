import test from "node:test";
import assert from "node:assert/strict";
import { organizationActivityForViewer } from "./services/organizationVisibility";

test("directory access does not disclose staff role or request audit payloads", () => {
  const logs = [
    { action: "admin.access_approved" }, { action: "admin.platform_role_changed" },
    { action: "user.role_added" }, { action: "staff.requested" },
    { action: "invitation.accepted", entityType: "platform_invitation" },
    { action: "company.membership_updated" }, { action: "quote.created" },
  ];
  assert.deepEqual(organizationActivityForViewer(logs, false), logs.slice(5));
  assert.deepEqual(organizationActivityForViewer(logs, true), logs);
});
