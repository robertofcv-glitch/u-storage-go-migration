import { fromZonedTime } from "date-fns-tz";
import type { Contest, ContestData, ContestDetail, ContestLeadInput, Participant, Standing } from "@shared/contest";
import { CONTEST_ZONE } from "@shared/contest";
import { withIndividualStandings } from "@shared/contestRecognition";

export const contestBoundary = (date: string, end = false) => {
  const day = new Date(`${date}T00:00:00Z`);
  if (end) day.setUTCDate(day.getUTCDate() + 1);
  return fromZonedTime(`${day.toISOString().slice(0, 10)}T00:00:00`, CONTEST_ZONE).getTime();
};
const phoneKey = (value: string | null) => {
  let digits = (value || "").replace(/\D/g, "");
  if (digits.startsWith("0052")) digits = digits.slice(2);
  if (digits.length === 12 && digits.startsWith("52")) digits = digits.slice(2);
  if (digits.length === 13 && digits.startsWith("521")) digits = digits.slice(3);
  return digits.length >= 7 ? digits : "";
};
export type LeadOverride = { contestId: string; leadId: string; excluded: number; reason: string; createdAt: string };

/** No contact values leave this calculation. Deduplicate BEFORE contest/date/
 * inventory filters: moving an existing customer between contests earns nothing. */
export function calculateContest(input: {
  contests: Contest[]; participants: Participant[]; leads: ContestLeadInput[];
  overrides: LeadOverride[]; asOf: string; capturedAt: string; previous?: ContestData | null;
}): ContestData {
  const cut = Date.parse(input.asOf), branch = input.contests.find(c => c.id === "branches")!;
  if (!branch?.settings.startDate || !branch.settings.endDate) throw new Error("Branch dates required");
  const observedLeads = [...new Map(input.leads.filter(l =>
    l.submittedAt ? Date.parse(l.submittedAt) <= cut :
      (l.programmedDates ?? (l.programmedAt ? [l.programmedAt] : [])).some(d => Date.parse(d) <= cut)).map(l => [l.id, l])).values()];
  observedLeads.sort((a, b) => (a.submittedAt ? Date.parse(a.submittedAt) : Infinity) -
    (b.submittedAt ? Date.parse(b.submittedAt) : Infinity) || a.id.localeCompare(b.id));
  const roots = new Map<string, string>(), index = new Map<string, string>();
  const root = (id: string): string => {
    let p = roots.get(id)!;
    while (roots.get(p) !== p) p = roots.get(p)!;
    roots.set(id, p); return p;
  };
  const order = new Map(observedLeads.map((l, i) => [l.id, i]));
  for (const l of observedLeads) {
    roots.set(l.id, l.id);
    const phone = phoneKey(l.phone), email = l.email?.trim().toLowerCase();
    for (const key of [phone && `p:${phone}`, email && `e:${email}`].filter(Boolean) as string[]) {
      const seen = index.get(key);
      if (seen) {
        const a = root(l.id), b = root(seen);
        roots.set(order.get(a)! < order.get(b)! ? b : a, order.get(a)! < order.get(b)! ? a : b);
      } else index.set(key, l.id);
    }
  }
  const groupSize = new Map<string, number>();
  observedLeads.forEach(l => groupSize.set(root(l.id), (groupSize.get(root(l.id)) || 0) + 1));
  // A dated registration wins a collision. An undated legacy lead can earn a
  // point from its Programada event, but cannot claim first-registration priority.
  const isDuplicate = (l: ContestLeadInput) => root(l.id) !== l.id || (!l.submittedAt && groupSize.get(root(l.id))! > 1);
  const active = input.participants.filter(p => p.kind === "competitor" && p.userId);
  const rowsFor = (contest: Contest): Standing[] => {
    const groups = new Map<string, Standing>();
    for (const p of input.participants.filter(p => p.kind === "competitor" && p.contestId === contest.id)) {
      if (!groups.has(p.teamKey)) groups.set(p.teamKey, {
        teamKey: p.teamKey, name: p.teamName, userIds: [], leads: 0, points: 0, conversion: 0,
        eligible: false, eligibilityPending: false, missingLeads: 0, missingPoints: 0, rank: 0, change: null, winner: false,
        pending: !p.userId || p.matchStatus === "pending_branch",
      });
      groups.get(p.teamKey)!.pending &&= !p.userId || p.matchStatus === "pending_branch";
      if (p.userId && !groups.get(p.teamKey)!.userIds.includes(p.userId)) groups.get(p.teamKey)!.userIds.push(p.userId);
    }
    return [...groups.values()];
  };
  const within = (date: string | null, start: string, end: string) => !!date &&
    Date.parse(date) >= contestBoundary(start) && Date.parse(date) < contestBoundary(end, true) && Date.parse(date) <= cut;
  const isClosed = (stage: string) => ["confirmed", "completed"].includes(stage);
  const scheduledWithin = (l: ContestLeadInput, start: string, end: string) =>
    (l.programmedDates ?? (l.programmedAt ? [l.programmedAt] : [])).some(date => within(date, start, end));
  const details: ContestDetail[] = [];
  const override = (contestId: string, leadId: string) => input.overrides.filter(o =>
    o.contestId === contestId && o.leadId === leadId && Date.parse(o.createdAt) <= Date.parse(input.capturedAt))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const contests = input.contests.map(contest => {
    const start = contest.settings.startDate || branch.settings.startDate!, end = contest.settings.endDate || branch.settings.endDate!;
    const rows = rowsFor(contest);
    for (const l of observedLeads) {
      const memberships = active.filter(p => p.contestId === contest.id && p.userId === l.generatorId);
      for (const p of [...new Map(memberships.map(p => [p.teamKey, p])).values()]) {
        const submitted = within(l.submittedAt, start, end), scheduled = scheduledWithin(l, start, end);
        const excluded = override(contest.id, l.id), duplicate = isDuplicate(l);
        const included = !duplicate && !excluded?.excluded && l.inventory;
        const point = included && isClosed(l.stage) && (submitted || scheduled);
        const lead = included && (submitted || point);
        let reason = "Cuenta como lead", reasonEn = "Counts as a lead";
        if (point) { reason = "Cuenta como punto y lead"; reasonEn = "Counts as a point and lead"; }
        else if (!l.inventory) { reason = "Sin inventario"; reasonEn = "No inventory"; }
        else if (duplicate) { reason = "Duplicado: prevalece el primer registro"; reasonEn = "Duplicate: first registration wins"; }
        else if (excluded?.excluded) { reason = `Excluido: ${excluded.reason}`; reasonEn = `Excluded: ${excluded.reason}`; }
        else if (!submitted && !scheduled) { reason = "Fuera del periodo"; reasonEn = "Outside the period"; }
        else if (l.stage === "lost") { reason = "Perdida: sin punto"; reasonEn = "Lost: no point"; }
        else if (l.stage === "cancelled") { reason = "Cancelada: sin punto"; reasonEn = "Cancelled: no point"; }
        else if (!point) { reason = "Lead enviado; aún no está Programada/Realizada"; reasonEn = "Submitted lead; not currently booked/performed"; }
        const row = rows.find(r => r.teamKey === p.teamKey)!;
        row.leads += Number(lead); row.points += Number(point);
        details.push({ id: l.id, reference: l.reference, generatorId: l.generatorId, generatorName: l.generatorName,
          submittedAt: l.submittedAt, programmedAt: l.programmedDates?.find(d => within(d, start, end)) || l.programmedAt, inventory: l.inventory, stage: l.stage,
          contestId: contest.id, teamKey: p.teamKey, participant: p.teamName, lead, point, reason, reasonEn });
      }
    }
    rows.forEach(r => {
      r.conversion = r.leads ? r.points / r.leads * 100 : 0;
      r.eligibilityPending = !r.userIds.length || contest.settings.minLeads === null || contest.settings.minPoints === null;
      r.missingLeads = Math.max(0, (contest.settings.minLeads || 0) - r.leads);
      r.missingPoints = Math.max(0, (contest.settings.minPoints || 0) - r.points);
      r.eligible = !r.eligibilityPending && !r.missingLeads && !r.missingPoints;
    });
    const conversionCompare = (a: Standing, b: Standing) => b.points * a.leads - a.points * b.leads;
    rows.sort((a, b) => b.points - a.points || conversionCompare(a, b) || a.name.localeCompare(b.name, "es"));
    rows.forEach((r, i) => {
      r.rank = i && rows[i - 1].points === r.points && conversionCompare(rows[i - 1], r) === 0 ? rows[i - 1].rank : i + 1;
      const old = input.previous?.contests.find(c => c.id === contest.id)?.rows.find(p => p.teamKey === r.teamKey);
      r.change = old ? old.rank - r.rank : null;
    });
    // Preserve a true tie instead of inventing a name-based prize decision.
    const firstEligible = rows.find(r => r.eligible);
    rows.forEach(r => { r.winner = !!firstEligible && r.eligible && r.points === firstEligible.points && r.conversion === firstEligible.conversion; });
    return { ...contest, datesPending: !contest.settings.startDate || !contest.settings.endDate, effectiveStart: start, effectiveEnd: end, rows };
  });
  const participantsByUser = new Map(active.map(p => [p.userId!, p]));
  const goals = observedLeads.filter(l => {
    const p = participantsByUser.get(l.generatorId || "");
    return p && !isDuplicate(l) && l.inventory && isClosed(l.stage) &&
      !override(p.contestId, l.id)?.excluded && scheduledWithin(l, branch.settings.startDate!, branch.settings.endDate!);
  }).length;
  const general = new Map<string, Standing>();
  for (const l of observedLeads) {
    const submitted = within(l.submittedAt, branch.settings.startDate!, branch.settings.endDate!);
    const point = !isDuplicate(l) && l.inventory && isClosed(l.stage) &&
      (submitted || scheduledWithin(l, branch.settings.startDate!, branch.settings.endDate!)) &&
      !input.overrides.some(o => o.leadId === l.id && override(o.contestId, l.id)?.excluded);
    const lead = !isDuplicate(l) && l.inventory && (submitted || point);
    if (!submitted && !scheduledWithin(l, branch.settings.startDate!, branch.settings.endDate!)) continue;
    const id = l.generatorId || "unknown";
    if (!general.has(id)) general.set(id, { teamKey: id, name: l.generatorName, userIds: l.generatorId ? [l.generatorId] : [],
      leads: 0, points: 0, conversion: 0, rank: 0, eligible: false, eligibilityPending: false,
      missingLeads: 0, missingPoints: 0, change: null, winner: false });
    const r = general.get(id)!; r.leads += Number(lead); r.points += Number(point);
    if (!details.some(d => d.id === l.id)) details.push({
      id: l.id, reference: l.reference, generatorId: l.generatorId, generatorName: l.generatorName, submittedAt: l.submittedAt,
      programmedAt: l.programmedAt, stage: l.stage, inventory: l.inventory, contestId: null, teamKey: null,
      participant: "Fuera del concurso", lead, point, reason: point ? "Conversión general; no participa" : lead ? "Lead general; no participa" : "Sin inventario, duplicado o excluido",
      reasonEn: point ? "General conversion; not competing" : lead ? "General lead; not competing" : "No inventory, duplicate or excluded",
    });
  }
  const generalRows = [...general.values()].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  generalRows.forEach((r, i) => { r.rank = i + 1; r.conversion = r.leads ? r.points / r.leads * 100 : 0; });
  return { ...withIndividualStandings({ asOf: input.asOf, capturedAt: input.capturedAt,
    evidenceMode: "Live standings at observation time; inventory and contacts are read at the same database snapshot.",
    contests, details, general: generalRows, participants: input.participants,
    goal: { moves: goals, target: branch.settings.goal, stretch: branch.settings.stretchGoal,
      level: goals >= branch.settings.stretchGoal ? "stretch" : goals >= branch.settings.goal ? "base" : "inactive",
      daysLeft: Math.max(0, Math.ceil((contestBoundary(branch.settings.endDate!, true) - cut) / 86400_000)) } }, input.previous), individualCoverage: "frozen" };
}
