// One short-lived, in-memory draft. Never persist emails or invitation secrets.
let draft: { scope: string; email: string; role: "admin" | "operative"; personnel: string } | undefined;
export function keepTeamSetupDraft(value: NonNullable<typeof draft>) { draft = value; }
export function takeTeamSetupDraft(scope: string) {
  const value = draft?.scope === scope ? draft : undefined;
  draft = undefined;
  return value;
}
