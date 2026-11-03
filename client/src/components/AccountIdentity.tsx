import { useTranslation } from "react-i18next";
import { accountIdentityParts, type AccountIdentityFields } from "@shared/accountIdentity";

export function AccountIdentity({ account, invitedEmail, pending = false, identityState, intakeEmail, accountEmailConflict = false, accountEmailUnsupported = false }: {
  account?: (AccountIdentityFields & { accountEmailUnsupported?: boolean }) | null; invitedEmail?: string | null; pending?: boolean;
  identityState?: string | null; intakeEmail?: string | null; accountEmailConflict?: boolean;
  accountEmailUnsupported?: boolean;
}) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const parts = accountIdentityParts(account, es);
  return <span className="inline-flex min-w-0 max-w-full flex-col whitespace-normal text-left [overflow-wrap:anywhere]">
    {account ? <><span className="font-medium">{parts.name}</span><span className="text-sm text-muted-foreground">{identityState && account.email
      ? `${identityState === "verified" ? (es ? "Correo de cuenta" : "Account email") : (es ? "Correo reservado (sin verificar)" : "Reserved email (unverified)")}: ${parts.email}`
      : parts.email}</span></>
      : <span>{es ? "Sin cuenta vinculada" : "No linked account"}</span>}
    {identityState && <span className="mt-1 text-xs text-muted-foreground">{identityState === "verified"
      ? (es ? "Cuenta registrada" : "Registered account") : identityState === "unclaimed"
      ? (es ? "Contacto sin reclamar" : "Unclaimed contact") : (es ? "Perfil que requiere revisión" : "Review-required profile")}</span>}
    {intakeEmail && <span className="text-xs text-muted-foreground">{es ? "Contacto de captura (no verifica la cuenta)" : "Intake contact (does not verify account)"}: {intakeEmail}</span>}
    {accountEmailConflict && <span role="status" className="text-xs font-medium text-destructive">{es ? "Conflicto de correo de cuenta · requiere revisión" : "Account email conflict · review required"}</span>}
    {(accountEmailUnsupported || account?.accountEmailUnsupported) && <span role="status" className="text-xs font-medium text-destructive">{es ? "Correo de cuenta no compatible · requiere revisión" : "Unsupported account email · review required"}</span>}
    {pending && <span className="text-sm text-muted-foreground">{es ? "Invitación pendiente" : "Pending invitation"} · {invitedEmail || (es ? "Correo de invitación no disponible" : "Invitation email unavailable")}</span>}
  </span>;
}
