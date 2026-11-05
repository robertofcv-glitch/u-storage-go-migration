import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EMAIL_INBOX_API, inboxScopedUrl, inboxScopeKey, jsonRequest, type InboxScope } from "./types";

type Candidate = { id: string; label?: string | null; name: string | null; email: string | null };
export function InboxLinkPicker({ ticketId, scope, type, pending, onLink, es }: {
  ticketId: string; scope?: InboxScope; type: "quote" | "customer"; pending: boolean;
  onLink: (id: string | null) => void; es: boolean;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const candidates = useQuery<{ candidates: Candidate[] }>({
    queryKey: [EMAIL_INBOX_API, inboxScopeKey(scope), "tickets", ticketId, "links", type, search],
    queryFn: () => jsonRequest(inboxScopedUrl(`${EMAIL_INBOX_API}/tickets/${ticketId}/link-candidates?${new URLSearchParams({ type, q: search })}`, scope)),
    enabled: open && search.trim().length >= 2,
    retry: false,
  });
  const label = type === "quote" ? (es ? "Vincular cotización" : "Link quote") : (es ? "Vincular cliente" : "Link customer");
  return <div className="min-w-0 flex-1 space-y-2">
    <Button variant="outline" size="sm" onClick={() => setOpen(value => !value)}>{label}</Button>
    {open && <div className="space-y-2 rounded-md border bg-background p-3 text-xs">
      <Input aria-label={label} value={search} onChange={event => setSearch(event.target.value)}
        placeholder={es ? "Busca por número, nombre o correo" : "Search number, name or email"} />
      <p className="text-muted-foreground">{es ? "Selecciona el registro exacto. Vincular no combina cuentas ni concede acceso al cliente." : "Choose the exact record. Linking does not merge accounts or grant customer access."}</p>
      {candidates.isFetching && <p>{es ? "Buscando..." : "Searching..."}</p>}
      {candidates.isError && <p role="alert">{es ? "No se pudo buscar. Revisa el acceso e inténtalo de nuevo." : "Search failed. Check access and try again."}</p>}
      {search.trim().length >= 2 && candidates.data?.candidates.length === 0 && <p>{es ? "Sin coincidencias autorizadas" : "No authorized matches"}</p>}
      {candidates.data?.candidates.map(candidate => <button key={candidate.id} type="button" disabled={pending}
        className="block w-full rounded border p-2 text-left hover:bg-muted disabled:opacity-50"
        onClick={() => { onLink(candidate.id); setOpen(false); setSearch(""); }}>
        <span className="block font-medium">{candidate.label || candidate.name || candidate.email || candidate.id}</span>
        <span className="block break-all">{candidate.label ? candidate.name : null} {candidate.email}</span>
        <span className="block break-all text-[10px] text-muted-foreground">ID: {candidate.id}</span>
      </button>)}
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => onLink(null)}>{es ? "Quitar vínculo" : "Remove link"}</Button>
    </div>}
  </div>;
}
