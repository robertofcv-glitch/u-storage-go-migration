import type { Participant } from "./contest";

export type ContestBranch = { key: string; name: string };
export const OFFICIAL_CONTEST_BRANCHES: ContestBranch[] = [
  "Roma", "Narvarte", "Tlalpan 949", "Reforma - Hamburgo", "Condesa",
  "Anzures - Polanco", "Periférico San Antonio", "Viaducto", "Del Valle",
  "Eje Central", "Parques Polanco", "Revolución", "Anil - Granjas México",
  "Polanco", "Circuito", "Mariano Escobedo", "México - Tacuba",
  "Insurgentes Sur - Guadalupe Inn", "Río San Joaquín - Granada",
].map((name, i) => ({ key: `branch-${i + 1}`, name }));

export const cleanContestBranchName = (name: string) => name.trim().replace(/\s+/gu, " ");
export const normalizeContestBranchName = (name: string) =>
  cleanContestBranchName(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Additive compatibility view: official keys never change, and existing manual
 * destinations remain addressable even before the catalog is first persisted. */
export function getContestBranches(
  settings?: { branchCatalog?: ContestBranch[] },
  participants: Participant[] = [],
): ContestBranch[] {
  const branches = new Map(OFFICIAL_CONTEST_BRANCHES.map(branch => [branch.key, { ...branch }]));
  for (const branch of settings?.branchCatalog ?? []) {
    if (branch && typeof branch.key === "string" && typeof branch.name === "string" &&
      branch.key && cleanContestBranchName(branch.name) && !branches.has(branch.key)) {
      branches.set(branch.key, { key: branch.key, name: cleanContestBranchName(branch.name) });
    }
  }
  for (const person of participants) {
    if (person.contestId === "branches" && person.kind === "competitor" &&
      person.matchStatus !== "pending_branch" && !/^pending[:-]/i.test(person.teamKey) &&
      person.teamKey && cleanContestBranchName(person.teamName) && !branches.has(person.teamKey)) {
      branches.set(person.teamKey, { key: person.teamKey, name: cleanContestBranchName(person.teamName) });
    }
  }
  return [...branches.values()];
}
