import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONTESTS, type Participant, type ContestLeadInput } from "@shared/contest";
import { branchRankingRows, withIndividualStandings, nextPosition } from "@shared/contestRecognition";
import { calculateContest } from "./contestCalculation";

const person = (id: string, teamKey = id): Participant => ({ id: `${id}:${teamKey}`, userId: id, name: id,
  email: `${id}@staff.test`, contestId: id === "agent" ? "call_center" : "branches",
  kind: id === "manager" ? "manager" : "competitor", teamKey, teamName: teamKey, matchStatus: "matched" });
const lead = (id: string, user: string, stage = "confirmed"): ContestLeadInput => ({
  id, reference: `TEST-${id}`, generatorId: user, generatorName: user,
  submittedAt: "2026-11-25T18:00:00Z", programmedAt: "2026-11-26T18:00:00Z",
  stage, inventory: true, email: `${id}@customer.test`, phone: null,
});
test("branch view excludes unassigned personal accounts but retains individuals and source data", () => {
  const personal = { ...person("personal", "pending:personal"), matchStatus: "pending_branch" };
  const data = calculateContest({ contests: DEFAULT_CONTESTS,
    participants: [personal, person("one", "Roma"), person("two", "Condesa")],
    leads: [lead("p1", "personal"), lead("p2", "personal"), lead("r1", "one"), lead("c1", "two")],
    overrides: [], asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
  const original = JSON.stringify(data);
  const rows = branchRankingRows(data.contests[0].rows);
  assert.deepEqual(rows.map(row => row.name).sort(), ["Condesa", "Roma"]);
  assert.deepEqual(rows.map(row => row.rank), [1, 1]);
  assert.ok(data.individuals!.some(row => row.teamKey === "personal"));
  assert.equal(JSON.stringify(data), original);
  const assigned = { ...data.contests[0].rows.find(row => row.teamKey === "Roma")!, userIds: ["personal"] };
  assert.equal(branchRankingRows([assigned]).length, 1, "explicit branch assignments remain visible regardless of personal email");
});
test("filtering personal placeholders preserves lead-based ranks and shared winners without mutating snapshots", () => {
  const data = calculateContest({ contests: DEFAULT_CONTESTS,
    participants: [person("personal", "pending:personal"), person("a"), person("b"), person("c")],
    leads: [lead("p", "personal"), lead("p2", "personal"),
      lead("a1", "a"), lead("a2", "a", "sent"),
      lead("b1", "b"), lead("b2", "b", "sent"), lead("c1", "c")],
    overrides: [], asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
  data.contests[0].rows.forEach(row => { row.eligible = true; });
  const before = JSON.stringify(data);
  const rows = branchRankingRows(data.contests[0].rows);
  assert.deepEqual(rows.map(row => [row.name, row.rank, row.winner]),
    [["a", 1, true], ["b", 1, true], ["c", 3, false]]);
  assert.equal(JSON.stringify(data), before);
});
test("individuals use participant windows, point/lead flags, shared ties and leads tiebreak, once per person", () => {
  const data = calculateContest({ contests: DEFAULT_CONTESTS,
    participants: [person("one", "Roma"), person("one", "Condesa"), person("two"), person("three"), person("agent"), person("manager")],
    leads: [lead("1", "one"), lead("2", "two"), lead("3", "two", "sent"), lead("4", "three"), lead("5", "agent"), lead("6", "outside"), lead("7", "manager")],
    overrides: [], asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
  assert.equal(data.individuals!.length, 4);
  assert.equal(data.individuals![0].teamKey, "two");
  assert.equal(data.individuals![0].rank, 1);
  assert.equal(data.individuals!.find(r => r.teamKey === "one")!.points, 1);
  assert.match(data.individuals!.find(r => r.teamKey === "one")!.tag, /Roma.*Condesa/);
  assert.equal(data.individuals!.filter(r => r.rank === 2).length, 3);
  assert.equal(data.individuals!.find(r => r.teamKey === "agent")!.tag, "Call center");
  assert.equal(data.goal.moves, 4, "multi-branch member's move counted once; manager/outsider not in goal");
  assert.equal(data.individuals!.every(r => !r.eligible && !r.eligibilityPending), true);
  assert.deepEqual(nextPosition(data.individuals!, data.individuals![1]), { rank: 1, moves: 1 });
  assert.equal(nextPosition(data.individuals!, data.individuals![0]), null);
  const { individuals, individualCoverage, ...legacy } = data;
  const frozenBefore = JSON.stringify(legacy);
  assert.deepEqual(withIndividualStandings(legacy).individuals!.map(r => [r.teamKey, r.points]), individuals!.map(r => [r.teamKey, r.points]));
  assert.equal(JSON.stringify(legacy), frozenBefore);
  assert.equal(withIndividualStandings({ ...legacy, details: [] }).individualCoverage, "unavailable");
  const updated = calculateContest({ contests: DEFAULT_CONTESTS, participants: data.participants,
    leads: [lead("1", "one"), lead("8", "one")], overrides: [],
    asOf: data.asOf, capturedAt: data.capturedAt, previous: legacy });
  assert.equal(updated.individuals![0].change, 1);
});
test("individuals do not inherit outside generators, excluded/duplicate moves or another contest's dates", () => {
  const contests = structuredClone(DEFAULT_CONTESTS);
  contests[1].settings.startDate = "2026-12-01"; contests[1].settings.endDate = "2026-12-24";
  const data = calculateContest({ contests, participants: [person("branch"), person("agent")],
    leads: [lead("1", "branch"), { ...lead("2", "agent"), email: "1@customer.test" }, lead("3", "agent"), lead("4", "branch")],
    overrides: [{ contestId: "branches", leadId: "4", excluded: 1, reason: "Synthetic exclusion", createdAt: "2026-11-28T18:00:00Z" }],
    asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
  assert.equal(data.individuals!.find(r => r.teamKey === "agent")!.points, 0);
  assert.equal(data.individuals!.find(r => r.teamKey === "branch")!.points, 1);
  assert.doesNotMatch(JSON.stringify(data.individuals), /customer.test/);
});
test("next-place guidance uses the leads tiebreak for branches and individuals alike", () => {
  const base = { name: "A", teamKey: "a", userIds: [], leads: 3, points: 2, conversion: 66.7,
    rank: 4, eligible: false, eligibilityPending: false, winner: false, change: null };
  const target = { ...base, name: "B", teamKey: "b", rank: 3, leads: 4, points: 3, conversion: 75 };
  assert.deepEqual(nextPosition([target, base], base), { rank: 3, moves: 2 });
  const slower = { ...base, leads: 8 };
  assert.deepEqual(nextPosition([target, slower], slower), { rank: 3, moves: 1 });
  const individual = { ...base, tag: "Call center" };
  assert.deepEqual(nextPosition([target, individual], individual), { rank: 3, moves: 2 });
});
