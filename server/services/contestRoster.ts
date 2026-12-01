import type { Participant } from "@shared/contest";
import { isAnzuresOnlyParticipant } from "@shared/contest";

const branches = [
  ["Roma", "roma subgerente.roma auxiliar.roma"], ["Narvarte", "narvarte"],
  ["Tlalpan 949", "tlalpan949 subgerente.tlalpan949 auxiliar.tlalpan949"],
  ["Reforma - Hamburgo", "hamburgo subgerente.hamburgo"], ["Condesa", "condesa subgerente.condesa"],
  ["Anzures - Polanco", "anzures subgerente.anzures"],
  ["Periférico San Antonio", "periferico subgerente.periferico auxiliar.periferico"],
  ["Viaducto", "viaducto subgerente.viaducto auxiliar.viaducto"],
  ["Del Valle", "valle subgerente.valle auxiliar.valle"], ["Eje Central", "ejecentral"],
  ["Parques Polanco", "parquespolanco"], ["Revolución", "revolucion subgerente.revolucion"],
  ["Anil - Granjas México", "anil"], ["Polanco", "polanco"], ["Circuito", "circuito subgerente.circuito"],
  ["Mariano Escobedo", "marianoescobedo subgerente.marianoescobedo"],
  ["México - Tacuba", "mexicotacuba subgerente.mexicotacuba"], ["Insurgentes Sur - Guadalupe Inn", "insurgentes"],
  ["Río San Joaquín - Granada", "riosanjoaquin subgerente.riosanjoaquin"],
];
export const rosterEmailKey = (email: string) => email.trim().toLowerCase()
  .replace("@u-ustorage.", "@u-storage.").replace(/^subgerente\./, "subgerente");

export function seedContestRoster(users: Array<{ id: string; email: string | null; name: string }>): Participant[] {
  const result: Participant[] = [];
  const add = (contestId: Participant["contestId"], teamKey: string, teamName: string, local: string, kind: Participant["kind"]) => {
    const email = `${local}@u-storage.com.mx`;
    if (isAnzuresOnlyParticipant(email)) { teamKey = "branch-6"; teamName = "Anzures - Polanco"; }
    const exact = users.filter(u => u.email?.trim().toLowerCase() === email);
    const matched = exact.length ? exact : users.filter(u => u.email && rosterEmailKey(u.email) === rosterEmailKey(email));
    const user = matched.length === 1 ? matched[0] : null;
    result.push({ id: `${contestId}:${local}`, contestId, teamKey, teamName, email: user?.email?.trim().toLowerCase().replace("@u-ustorage.", "@u-storage.") || email,
      kind, userId: user?.id ?? null, name: user?.name || local,
      matchStatus: user ? (exact.length ? "matched" : "alias") : matched.length ? "ambiguous" : "unmatched" });
  };
  branches.forEach(([name, locals], i) => locals.split(" ").forEach(local => add("branches", `branch-${i + 1}`, name, local, "competitor")));
  add("branches", "branch-7", "Periférico San Antonio", "sanantonio", "competitor");
  ["fcervantes", "ggarcia", "aaguilar"].forEach(local => add("call_center", local, local, local, "competitor"));
  add("call_center", "manager", "Call center", "ccarvajal", "manager");
  const known = new Set(result.filter(p => p.userId).map(p => p.userId));
  for (const user of users) {
    if (isAnzuresOnlyParticipant(user.email, user.name)) {
      const matches = result.filter(p => p.userId === user.id);
      if (matches.length) matches.forEach(p => { p.contestId = "branches"; p.teamKey = "branch-6"; p.teamName = "Anzures - Polanco"; p.kind = "competitor"; });
      else if (user.email) result.push({ id: `branches:account:${user.id}`, contestId: "branches", userId: user.id,
        email: user.email.toLowerCase(), name: user.name, teamKey: "branch-6", teamName: "Anzures - Polanco", kind: "competitor", matchStatus: "matched" });
      known.add(user.id);
    }
    if (known.has(user.id) || !user.email || !/@u-ustorage\.com\.mx$|@u-storage\.com\.mx$/i.test(user.email)) continue;
    const key = rosterEmailKey(user.email).split("@")[0].replace(/^(subgerente|auxiliar)\.?/, "");
    const original = result.find(p => rosterEmailKey(p.email).split("@")[0] === key && p.contestId === "branches");
    result.push({ id: `branches:account:${user.id}`, contestId: "branches", userId: user.id,
      email: user.email.toLowerCase(), name: user.name, kind: "competitor", matchStatus: original ? "email_branch" : "pending_branch",
      teamKey: original?.teamKey ?? `pending:${user.id}`, teamName: original?.teamName ?? `${user.email.split("@")[0]} (por confirmar)` });
    known.add(user.id);
  }
  for (const p of result.filter(p => !p.userId && p.kind === "competitor" && p.contestId === "branches" && !isAnzuresOnlyParticipant(p.email, p.name))) {
    p.teamKey = `pending:${p.id}`; p.teamName += ` · ${p.email.split("@")[0]} (por confirmar)`;
  }
  // A normalized alias collision is never automatic permission for two teams.
  const seen = new Map<string, Participant>();
  for (const p of result.filter(p => p.kind === "competitor" && p.userId)) {
    const previous = seen.get(p.userId!);
    if (previous && (previous.contestId !== p.contestId || previous.teamKey !== p.teamKey)) {
      previous.matchStatus = p.matchStatus = "ambiguous";
      const id = p.userId!; previous.userId = p.userId = null; seen.delete(id);
    } else seen.set(p.userId!, p);
  }
  return result;
}
