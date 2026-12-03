import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONTESTS, type ContestLeadInput, type Participant } from "@shared/contest";
import { calculateContest } from "./contestCalculation";
import { seedContestRoster } from "./contestRoster";

const p = (id: string, team = id, contestId: Participant["contestId"] = "branches"): Participant => ({
  id, userId: id, email: `${id}@example.test`, name: id, contestId, teamKey: team, teamName: team,
  kind: "competitor", matchStatus: "matched",
});
const lead = (id: string, extra: Partial<ContestLeadInput> = {}): ContestLeadInput => ({
  id, reference: id, generatorId: "ana", generatorName: "Ana", submittedAt: "2026-11-25T12:00:00Z",
  programmedAt: null, stage: "submitted_new", inventory: true, email: `${id}@customer.test`, phone: null, ...extra,
});
const calculate = (leads: ContestLeadInput[], participants = [p("ana")], overrides: any[] = []) => calculateContest({
  contests: structuredClone(DEFAULT_CONTESTS), leads, participants, overrides,
  asOf: "2026-12-01T05:59:59Z", capturedAt: "2026-12-01T12:00:00Z",
});
test("points use only current closed-success stage and inventory, including older leads scheduled in period", () => {
  const r = calculate([
    lead("before", { submittedAt: "2026-11-01T12:00:00Z", programmedAt: "2026-11-25T12:00:00Z", stage: "confirmed" }),
    lead("closed", { stage: "completed" }), lead("lost", { stage: "lost" }), lead("cancelled", { stage: "cancelled" }),
    lead("reopened", { stage: "sent", programmedAt: "2026-11-26T12:00:00Z" }),
    lead("empty", { stage: "confirmed", inventory: false }),
    lead("after", { stage: "confirmed", submittedAt: "2026-12-01T06:00:00Z" }),
  ]);
  assert.equal(r.contests[0].rows[0].points, 2);
  assert.equal(r.contests[0].rows[0].leads, 5);
  assert.equal(r.goal.moves, 1, "team goal requires recorded scheduled event, not merely submission");
  assert.equal(r.contests[1].datesPending, true);
});
test("duplicate contacts are global, normalized and first-registered wins before eligibility filters", () => {
  const r = calculate([
    lead("first", { email: "CUSTOMER@example.test ", phone: "+52 55 1111 2222" }),
    lead("second", { submittedAt: "2026-11-26T12:00:00Z", generatorId: "bob", stage: "confirmed", phone: "5511112222", email: "other@example.test" }),
    lead("third", { submittedAt: "2026-11-27T12:00:00Z", generatorId: "bob", stage: "confirmed", email: "OTHER@example.test" }),
  ], [p("ana"), p("bob", "bob", "call_center")]);
  assert.equal(r.contests[0].rows[0].leads, 1);
  assert.equal(r.contests[1].rows[0].points, 0);
  assert.ok(r.details.filter(d => d.reason.startsWith("Duplicado")).length === 2);
  assert.doesNotMatch(JSON.stringify(r), /CUSTOMER@example|5511112222|other@example/i);
});
test("Programada entry qualifies legacy undated leads and rebookings without inventing submission dates", () => {
  const r = calculate([
    lead("undated", { submittedAt: null, programmedAt: "2026-11-25T12:00:00Z", stage: "confirmed" }),
    lead("rebooked", { submittedAt: "2026-11-01T12:00:00Z", stage: "confirmed", programmedAt: "2026-11-02T12:00:00Z",
      programmedDates: ["2026-11-02T12:00:00Z", "2026-11-26T12:00:00Z"] }),
  ]);
  assert.equal(r.contests[0].rows[0].points, 2);
  assert.equal(r.contests[0].rows[0].leads, 2);
  assert.equal(r.goal.moves, 2);
  assert.equal(r.details.find(d => d.id === "undated")!.submittedAt, null);
  assert.equal(r.details.find(d => d.id === "rebooked")!.programmedAt, "2026-11-26T12:00:00Z");
});
test("local midnight is exact, overrides require a reason and denied points never activate goals", () => {
  const r = calculate([
    lead("early", { submittedAt: "2026-11-24T05:59:59Z", stage: "confirmed" }),
    lead("on", { submittedAt: "2026-11-24T06:00:00Z", programmedAt: "2026-11-24T06:00:00Z", stage: "confirmed" }),
  ], [p("ana")], [{ contestId: "branches", leadId: "on", excluded: 1, reason: "Synthetic exclusion", createdAt: "2026-11-30T20:00:00Z" }]);
  assert.equal(r.contests[0].rows[0].leads, 0);
  assert.equal(r.goal.moves, 0);
  assert.match(r.details.find(d => d.id === "on")!.reason, /Synthetic exclusion/);
});
test("more valid leads breaks point ties regardless of conversion; true ties share rank and winner", () => {
  const contests = structuredClone(DEFAULT_CONTESTS);
  contests[0].settings.minLeads = 1; contests[0].settings.minPoints = 1;
  const r = calculateContest({ contests, participants: [p("ana"), p("bob"), p("cat")],
    leads: [lead("a", { stage: "confirmed" }), lead("b", { generatorId: "bob", stage: "confirmed" }),
      lead("c", { generatorId: "bob" }), lead("d", { generatorId: "cat", stage: "confirmed" })],
    overrides: [], asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
  assert.deepEqual(r.contests[0].rows.map(r => [r.name, r.rank, r.winner]), [["bob", 1, true], ["ana", 2, false], ["cat", 2, false]]);
  assert.equal(r.contests[0].rows[0].conversion, 50);
  assert.equal(r.contests[0].rows[1].conversion, 100);
  const tied = calculateContest({ contests, participants: [p("ana"), p("bob"), p("cat")],
    leads: [lead("a", { stage: "confirmed" }), lead("a2"),
      lead("b", { generatorId: "bob", stage: "confirmed" }), lead("b2", { generatorId: "bob" }),
      lead("c", { generatorId: "cat", stage: "confirmed" })],
    overrides: [], asOf: r.asOf, capturedAt: r.capturedAt });
  assert.deepEqual(tied.contests[0].rows.map(r => [r.name, r.rank, r.winner]),
    [["ana", 1, true], ["bob", 1, true], ["cat", 3, false]]);
  contests[0].settings.minLeads = 3;
  const pending = calculateContest({ contests, participants: [p("ana"), p("bob")],
    leads: [lead("a", { stage: "confirmed" }), lead("b", { generatorId: "bob", stage: "confirmed" }),
      lead("b2", { generatorId: "bob" }), lead("b3", { generatorId: "bob" })],
    overrides: [], asOf: r.asOf, capturedAt: r.capturedAt });
  assert.equal(pending.contests[0].rows.find(r => r.name === "ana")!.winner, false);
  assert.equal(pending.contests[0].rows.find(r => r.name === "bob")!.winner, true);
  assert.equal(r.contests[1].rows.length, 0);
});
test("branches and call center rank by points then leads, including zero-point entrants", () => {
  for (const contestId of ["branches", "call_center"] as const) {
    const r = calculateContest({ contests: structuredClone(DEFAULT_CONTESTS),
      participants: ["a", "b", "c", "d", "e"].map(id => p(id, id, contestId)),
      leads: [
        lead("a1", { generatorId: "a", stage: "confirmed" }),
        lead("a2", { generatorId: "a", stage: "confirmed" }),
        ...["b", "c", "d", "e"].flatMap(id =>
          Array.from({ length: id === "e" ? 1 : 3 }, (_, i) =>
            lead(`${id}${i}`, { generatorId: id, stage: i === 0 && id !== "d" && id !== "e" ? "confirmed" : "sent" }))),
      ], overrides: [], asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
    assert.deepEqual(r.contests.find(c => c.id === contestId)!.rows.map(row =>
      [row.name, row.points, row.leads, row.rank]),
    [["a", 2, 2, 1], ["b", 1, 3, 2], ["c", 1, 3, 2], ["d", 0, 3, 4], ["e", 0, 1, 5]]);
  }
});
test("seed roster preserves named agents, sanantonio branch, Pablo exception, pending entries and aliases", () => {
  const r = seedContestRoster([{ id: "roma", email: "SUBGERENTEROMA@U-USTORAGE.COM.MX", name: "Roma" }]);
  assert.ok(r.filter(p => p.kind === "competitor" && p.contestId === "branches" && !p.userId && p.teamKey !== "branch-6").every(p => p.teamName.includes("por confirmar")));
  assert.equal(r.find(p => p.email === "subgerente.marianoescobedo@u-storage.com.mx")!.teamKey, "branch-6");
  assert.equal(r.filter(p => p.contestId === "call_center" && p.kind === "competitor").length, 3);
  assert.equal(r.find(p => p.email.startsWith("sanantonio@"))!.kind, "competitor");
  assert.equal(r.find(p => p.email.startsWith("ccarvajal@"))!.kind, "manager");
  assert.equal(r.find(p => p.id === "branches:subgerente.roma")!.userId, "roma");
  const matched = seedContestRoster([
    { id: "pablo", email: "pablo@u-storage.com.mx", name: "Pablo Cárdenas" },
    { id: "sanantonio", email: "sanantonio@u-storage.com.mx", name: "San Antonio" },
    { id: "extra", email: "extra@u-storage.com.mx", name: "Extra" },
  ]);
  assert.equal(matched.find(p => p.userId === "pablo")!.teamName, "Anzures - Polanco");
  assert.equal(matched.find(p => p.userId === "sanantonio")!.teamName, "Periférico San Antonio");
  assert.equal(matched.find(p => p.userId === "extra")!.matchStatus, "pending_branch");
  const alias = seedContestRoster([{ id: "named-account", email: " SUBGERENTEMARIANOESCOBEDO@U-USTORAGE.COM.MX ", name: "Different display name" }]);
  const account = alias.filter(p => p.userId === "named-account");
  assert.equal(account.length, 1);
  assert.equal(account[0].teamKey, "branch-6");
  assert.equal(account[0].teamName, "Anzures - Polanco");
});
test("an unmatched team member does not make matched teammates pending, regardless of roster order", () => {
  const matched = { ...p("ana"), teamKey: "branch-6" };
  const unmatched = { ...p("unmatched"), userId: null, teamKey: "branch-6", matchStatus: "unmatched" };
  for (const participants of [[matched, unmatched], [unmatched, matched]]) {
    const report = calculateContest({ contests: DEFAULT_CONTESTS, participants, leads: [], overrides: [],
      asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
    assert.equal(report.contests[0].rows[0].pending, false);
  }
});
