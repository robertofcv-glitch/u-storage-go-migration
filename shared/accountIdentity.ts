/** Only pass authorized account fields here, never business/intake contact data. */
export interface AccountIdentityFields {
  fullName?: string | null;
  name?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}

export function accountIdentityParts(account: AccountIdentityFields | null | undefined, es = false) {
  const email = account?.email?.trim() || "";
  const name = account?.fullName?.trim() || account?.name?.trim() ||
    [account?.firstName, account?.lastName].filter(Boolean).join(" ").trim();
  return {
    name: name && name.toLowerCase() !== email.toLowerCase() ? name : (es ? "Sin nombre" : "No name"),
    email: email || (es ? "Correo de cuenta no disponible" : "Account email unavailable"),
  };
}

export function accountIdentityLabel(account: AccountIdentityFields | null | undefined, es = false) {
  const parts = accountIdentityParts(account, es);
  return `${parts.name} · ${parts.email}`;
}
