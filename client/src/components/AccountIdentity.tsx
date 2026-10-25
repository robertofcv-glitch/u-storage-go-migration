import { useTranslation } from "react-i18next";
import { accountIdentityParts, type AccountIdentityFields } from "@shared/accountIdentity";

export function AccountIdentity({ account, invitedEmail, pending = false }: {
  account?: AccountIdentityFields | null; invitedEmail?: string | null; pending?: boolean;
}) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const parts = accountIdentityParts(account, es);
  return <span className="inline-flex min-w-0 max-w-full flex-col whitespace-normal text-left [overflow-wrap:anywhere]">
    {account ? <><span className="font-medium">{parts.name}</span><span className="text-sm text-muted-foreground">{parts.email}</span></>
      : <span>{es ? "Sin cuenta vinculada" : "No linked account"}</span>}
    {pending && <span className="text-sm text-muted-foreground">{es ? "Invitación pendiente" : "Pending invitation"} · {invitedEmail || (es ? "Correo de invitación no disponible" : "Invitation email unavailable")}</span>}
  </span>;
}
