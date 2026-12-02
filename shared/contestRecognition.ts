import type { ContestData, IndividualStanding, Standing } from "./contest";

/** Unassigned personal accounts are people, not branch teams. Do not mutate
 * frozen standings or remove those people from individual recognition. */
export function branchRankingRows(rows: Standing[]): Standing[] {
  const visible = rows.filter(row => !/^pending[:-]/i.test(row.teamKey) &&
    !(row.pending && row.userIds.length > 0));
  if (visible.length === rows.length) return rows;
  const leader = visible.find(row => row.eligible);
  return visible.map((row, index) => {
    const previous = visible[index - 1];
    const tied = previous && previous.points === row.points &&
      previous.points * row.leads === row.points * previous.leads;
    let first = index;
    if (tied) {
      while (first > 0 && visible[first - 1].points === row.points &&
        visible[first - 1].points * row.leads === row.points * visible[first - 1].leads) first--;
    }
    const rank = first + 1;
    return { ...row, rank, change: rank === row.rank ? row.change : null,
      winner: !!leader && row.eligible && row.points === leader.points && row.conversion === leader.conversion };
  });
}

/** Derive only from a complete frozen report, never from today's quote data.
 * Never call this after contestant detail projection has removed peer evidence. */
export function withIndividualStandings(data: ContestData, previous?: ContestData | null): ContestData {
  if (data.individuals) return data;
  if (!Array.isArray(data.details) || !Array.isArray(data.participants)) return { ...data, individualCoverage: "unavailable" };
  for (const contest of data.contests) for (const row of contest.rows) {
    const counted = new Map<string, { lead: boolean; point: boolean }>();
    for (const d of data.details.filter(d => d.contestId === contest.id && d.teamKey === row.teamKey)) {
      const old = counted.get(d.id);
      counted.set(d.id, { lead: !!(old?.lead || d.lead), point: !!(old?.point || d.point) });
    }
    if ([...counted.values()].filter(d => d.lead).length !== row.leads ||
      [...counted.values()].filter(d => d.point).length !== row.points)
      return { ...data, individualCoverage: "unavailable" };
  }
  const people = new Map<string, IndividualStanding>();
  for (const p of data.participants.filter(p => p.kind === "competitor" && p.userId)) {
    const id = p.userId!;
    const existing = people.get(id);
    if (existing) {
      if (!existing.tag.split(" / ").includes(p.teamName) && p.contestId === "branches") existing.tag += ` / ${p.teamName}`;
      continue;
    }
    people.set(id, { teamKey: id, name: p.name, tag: p.contestId === "call_center" ? "Call center" : p.teamName,
      contestId: p.contestId, userIds: [id], leads: 0, points: 0, conversion: 0, rank: 0,
      eligible: false, eligibilityPending: false, missingLeads: 0, missingPoints: 0, change: null, winner: false });
  }
  for (const [id, person] of people) {
    const leads = new Map<string, { lead: boolean; point: boolean }>();
    for (const d of data.details.filter(d => d.generatorId === id && d.contestId === person.contestId)) {
      const old = leads.get(d.id);
      leads.set(d.id, { lead: !!(old?.lead || d.lead), point: !!(old?.point || d.point) });
    }
    person.leads = [...leads.values()].filter(d => d.lead).length;
    person.points = [...leads.values()].filter(d => d.point).length;
    person.conversion = person.leads ? person.points / person.leads * 100 : 0;
  }
  const rows = [...people.values()].sort((a, b) => b.points - a.points || b.leads - a.leads || a.name.localeCompare(b.name, "es"));
  const oldRows = previous ? withIndividualStandings(previous).individuals : undefined;
  rows.forEach((row, i) => {
    row.rank = i && rows[i - 1].points === row.points && rows[i - 1].leads === row.leads ? rows[i - 1].rank : i + 1;
    const old = oldRows?.find(r => r.teamKey === row.teamKey);
    row.change = old ? old.rank - row.rank : null;
  });
  return { ...data, individuals: rows, individualCoverage: "derived" };
}

export function nextPosition(rows: Standing[], row: Standing): { rank: number; moves: number } | null {
  const higher = rows.filter(r => r.rank < row.rank).sort((a, b) => b.rank - a.rank)[0];
  if (!higher) return null;
  const equalPoints = Math.max(0, higher.points - row.points);
  const leadsAfter = Math.max(row.leads, higher.points);
  // Guidance assumes conversion of the person's current leads, adding a lead
  // only when the target point total exceeds their current denominator.
  const reachesSharedRank = "tag" in row ? leadsAfter >= higher.leads : leadsAfter <= higher.leads;
  return { rank: higher.rank, moves: Math.max(1, equalPoints + (reachesSharedRank ? 0 : 1)) };
}
