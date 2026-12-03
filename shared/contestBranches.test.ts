import test from "node:test";
import assert from "node:assert/strict";
import { getContestBranches, normalizeContestBranchName } from "./contestBranches";
import type { Participant } from "./contest";

test("catalog bootstraps stable official keys, retains legacy destinations and excludes pending/admin placeholders", () => {
  const participant = (teamKey: string, teamName: string, extra = {}): Participant => ({
    id: teamKey, contestId: "branches", userId: "synthetic", name: "Synthetic", email: "test@example.test",
    teamKey, teamName, kind: "competitor", matchStatus: "manual", ...extra,
  });
  const catalog = getContestBranches({ branchCatalog: [{ key: "custom", name: " Empty   team " },
    { key: "branch-7", name: "Forged" }] }, [
    participant("legacy", "Legacy team"), participant("pending:person", "Pending"),
    participant("administration", "Admin", { kind: "admin" }),
    participant("waiting", "Waiting", { matchStatus: "pending_branch" }),
  ]);
  assert.equal(catalog.find(b => b.key === "branch-7")!.name, "Periférico San Antonio");
  assert.equal(catalog.find(b => b.key === "custom")!.name, "Empty team");
  assert.ok(catalog.some(b => b.key === "legacy"));
  assert.equal(catalog.length, 21);
  assert.equal(normalizeContestBranchName("  MÉXICO   Tacúba "), "mexico tacuba");
});
