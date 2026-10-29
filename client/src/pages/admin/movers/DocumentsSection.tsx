import { Link, useSearch } from "wouter";
import { FileText } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { Partner } from "./types";
import { MoverOnboarding } from "@/components/documents/MoverOnboarding";

export function DocumentsSection({ partner, es }: { partner: Partner; es: boolean }) {
  const query = new URLSearchParams(useSearch());
  query.delete("resource");
  query.set("section", "documents");
  const returnTo = `/admin/dashboard/partners/${encodeURIComponent(partner.id)}?${query}`;
  const resourceFilter = query.get("crewId") ? `&scope=personnel&personnel=${encodeURIComponent(query.get("crewId")!)}` : query.get("vehicleId") ? `&scope=vehicle&vehicleId=${encodeURIComponent(query.get("vehicleId")!)}` : "";
  const queue = `/admin/dashboard/partner-documents?partner=${encodeURIComponent(partner.id)}&returnTo=${encodeURIComponent(returnTo)}${resourceFilter}`;
  return <section className="max-w-4xl space-y-5">
    <div><p className="workspace-kicker">{es ? "CUMPLIMIENTO" : "COMPLIANCE"}</p><h2 className="mt-1 text-2xl">{es ? "Documentos de empresa y personales" : "Company & personal documents"}</h2></div>
    <MoverOnboarding moverId={partner.id}/>
    <Card><CardContent className="space-y-4 p-5">
      <p className="text-sm leading-6 text-muted-foreground">{es ? "La revisión se mantiene en la cola compartida de documentos. Los documentos de empresa y personales tienen alcances distintos; este espacio no mezcla ni sustituye esos límites." : "Review remains in the shared document queue. Company and personal documents have distinct scopes; this workspace does not merge or bypass those boundaries."}</p>
      <div className="flex flex-wrap gap-2">
        <Link className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm text-primary-foreground hover:opacity-90" href={queue}><FileText className="h-4 w-4"/>{es ? "Abrir cola filtrada" : "Open scoped review queue"}</Link>
        <Link className="inline-flex h-10 items-center gap-2 rounded-md border px-4 text-sm hover:bg-accent" href={`/admin/dashboard/partner-documents?partner=${encodeURIComponent(partner.id)}&returnTo=${encodeURIComponent(returnTo)}&scope=company`}>{es ? "Documentos de empresa" : "Company documents"}</Link>
      </div>
      <p className="text-xs text-muted-foreground">{es ? "La preparación de cumplimiento se informa por separado; los documentos no se modifican desde esta vista." : "Compliance readiness is reported independently; documents are not modified from this view."}</p>
    </CardContent></Card>
  </section>;
}
