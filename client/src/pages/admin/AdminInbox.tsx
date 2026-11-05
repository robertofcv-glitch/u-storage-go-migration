import { useTranslation } from "react-i18next";
import { EmailInbox } from "@/components/admin/email-inbox/EmailInbox";
import { useSearch } from "wouter";

export default function AdminInbox() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const search = useSearch();
  const params = new URLSearchParams(search);
  const scope = {
    customerId: params.get("customerId") ?? undefined,
    quoteId: params.get("quoteId") ?? undefined,
    serviceId: params.get("serviceId") ?? undefined,
  };

  return <main className="mx-auto min-w-0 w-full max-w-[1600px] space-y-4 break-words pb-8 [overflow-wrap:anywhere]">
    <header>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{es ? "ATENCIÓN AL CLIENTE" : "CUSTOMER CARE"}</p>
      <h1 className="mt-1 text-2xl font-semibold">{es ? "Bandeja unificada" : "Unified inbox"}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{es ? "Atiende el correo de clientes, conserva el contexto y deja notas para el equipo." : "Handle customer email, keep context, and leave notes for the team."}</p>
    </header>
    <EmailInbox scope={scope} />
  </main>;
}
