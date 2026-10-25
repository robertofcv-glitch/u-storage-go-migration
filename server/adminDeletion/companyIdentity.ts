/** Display-only normalization. Never rewrite historical company names. */
export function companyDeletionIdentity(id: string, name: unknown) {
  const displayName = typeof name === "string" ? name.trim() : "";
  return {
    label: displayName || `Empresa sin nombre / Unnamed company (${id})`,
    confirmationText: displayName ? `DELETE ${displayName}` : `DELETE COMPANY ${id}`,
  };
}
