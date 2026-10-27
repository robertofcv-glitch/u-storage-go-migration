// Never infer surname boundaries from a display name: compound names are common.
export function accountNameParts(input: { firstName?: unknown; lastName?: unknown }) {
  const firstName = typeof input.firstName === "string" ? input.firstName.trim() : "";
  const lastName = typeof input.lastName === "string" ? input.lastName.trim() : "";
  if (!firstName || !lastName || firstName.length > 120 || lastName.length > 120) {
    throw new Error("First name and last name are required (maximum 120 characters each)");
  }
  return { firstName, lastName, fullName: `${firstName} ${lastName}` };
}

export function suppliedAccountName(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() && value.trim().length <= 120 ? value.trim() : undefined;
}
