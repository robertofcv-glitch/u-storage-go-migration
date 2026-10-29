import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Clock3, Download, Eye, FileText, Loader2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DocumentHistory } from "./DocumentHistory";
import { expiredState, localizedTypeName, PartnerDocument } from "./documentTypes";

const statusLabel = (status: string, isSpanish: boolean) => {
  const labels: Record<string, [string, string]> = {
    approved: ["Aprobado", "Approved"],
    rejected: ["Rechazado", "Rejected"],
    submitted: ["En revisión", "Under review"],
    changes_requested: ["Cambios solicitados", "Changes requested"],
    pending: ["Pendiente", "Pending"],
    saved: ["Guardado", "Saved"],
  };
  return labels[status]?.[isSpanish ? 0 : 1] || status;
};

export function PartnerDocumentReviews({ documents, isSpanish, queryKey, admin = true }: { documents: PartnerDocument[]; isSpanish: boolean; queryKey: readonly unknown[]; admin?: boolean }) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reviewId, setReviewId] = useState<string | null>(null);
  const client = useQueryClient();
  const review = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: "approved" | "rejected" | "changes_requested" }) => {
      const note = notes[id]?.trim() || "";
      if (status !== "approved" && !note) throw new Error(isSpanish ? "Escribe el motivo." : "Enter a reason.");
      const response = await fetch(`/api/admin/documents/${id}/review`, { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status, reviewNote: note }) });
      if (!response.ok) throw new Error(response.status === 409 ? (isSpanish ? "Esta versión ya no es vigente o fue revisada." : "This version is no longer current or was already reviewed.") : "Review failed");
      return response.json();
    },
    onSuccess: (_result, variables) => {
      void client.invalidateQueries({ queryKey });
      void client.invalidateQueries({ queryKey: ["document-history"] });
      const moverProfileId = documents.find(document => document.id === variables.id)?.moverProfileId;
      if (moverProfileId) {
        void client.invalidateQueries({ queryKey: [`/api/admin/operations/partners/${encodeURIComponent(moverProfileId)}/readiness`] });
      }
      setReviewId(null);
    },
  });
  return <div className="space-y-3">{documents.map(doc => {
    const isCurrent = doc.isCurrent !== false;
    const expiry = expiredState(doc.expiresOn);
    const fileUrl = `${admin ? "/api/admin" : "/api/mover"}/documents/${doc.id}/file`;
    const scope = !admin && doc.moverProfileId ? `&partnerCompany=${encodeURIComponent(doc.moverProfileId)}` : "";
    const name = localizedTypeName(doc.documentType, isSpanish);
    return <article key={doc.id} className="rounded-xl border border-border/80 bg-card p-4" data-testid={`doc-${doc.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="rounded-lg bg-muted p-2"><FileText className="h-5 w-5 text-action" /></div>
          <div className="min-w-0"><h3 className="font-semibold">{name}</h3><p className="truncate text-sm text-muted-foreground">{doc.fileName}</p>
            <p className="mt-1 text-xs text-muted-foreground">{doc.companyName}{doc.vehicleName ? ` · ${doc.vehicleName}` : ""} · {new Date(doc.uploadedAt || doc.createdAt).toLocaleDateString(isSpanish ? "es-MX" : "en-US")}</p>
          {doc.reviewerName && doc.reviewedAt && <p className="text-xs text-muted-foreground">{isSpanish ? "Revisó" : "Reviewed by"} {doc.reviewerName} · {new Date(doc.reviewedAt).toLocaleString(isSpanish ? "es-MX" : "en-US")}</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant={isCurrent ? "secondary" : "outline"}>{isCurrent ? (isSpanish ? "Versión vigente" : "Current version") : (isSpanish ? "Versión anterior" : "Previous version")}</Badge>
          <Badge variant="outline">{statusLabel(doc.status, isSpanish)}</Badge>
          {expiry !== "none" && <Badge className={expiry === "expired" ? "border-red-200 bg-red-50 text-red-800" : expiry === "expiring" ? "border-amber-200 bg-amber-50 text-amber-800" : ""}>{expiry === "expired" ? (isSpanish ? "Vencido" : "Expired") : expiry === "expiring" ? (isSpanish ? "Vence pronto" : "Expiring soon") : `${isSpanish ? "Vence" : "Expires"} ${doc.expiresOn}`}</Badge>}
        </div>
      </div>
      {doc.reviewNote && <p className="mt-3 rounded-lg bg-muted/70 p-3 text-sm"><strong>{isSpanish ? "Nota de revisión: " : "Review note: "}</strong>{doc.reviewNote}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => window.open(`${fileUrl}?preview=1${scope}`, "_blank", "noopener,noreferrer")}><Eye className="mr-1.5 h-4 w-4" />{isSpanish ? "Vista previa" : "Preview"}</Button>
        <Button variant="outline" size="sm" onClick={() => window.open(`${fileUrl}?download=1${scope}`, "_blank", "noopener,noreferrer")}><Download className="mr-1.5 h-4 w-4" />{isSpanish ? "Descargar" : "Download"}</Button>
          {admin && ["submitted", "pending"].includes(doc.status) && isCurrent && <Button variant="outline" size="sm" onClick={() => setReviewId(reviewId === doc.id ? null : doc.id)}>{isSpanish ? "Revisar" : "Review"}</Button>}
      </div>
      {reviewId === doc.id && <div className="mt-3 space-y-2">
        <Textarea value={notes[doc.id] || ""} onChange={e => setNotes({ ...notes, [doc.id]: e.target.value })} placeholder={isSpanish ? "Nota para el Mover; motivo obligatorio al rechazar o solicitar cambios" : "Note for Mover; required when rejecting or requesting changes"} />
        {review.isError && <p role="alert" className="text-sm text-destructive">{review.error.message}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => review.mutate({ id: doc.id, status: "approved" })} disabled={review.isPending}><Check className="mr-1 h-4 w-4" />{isSpanish ? "Aprobar" : "Approve"}</Button>
          <Button size="sm" variant="outline" onClick={() => review.mutate({ id: doc.id, status: "changes_requested" })} disabled={review.isPending || !notes[doc.id]?.trim()}>{isSpanish ? "Solicitar cambios" : "Request changes"}</Button>
          <Button size="sm" variant="destructive" onClick={() => review.mutate({ id: doc.id, status: "rejected" })} disabled={review.isPending || !notes[doc.id]?.trim()}><X className="mr-1 h-4 w-4" />{isSpanish ? "Rechazar" : "Reject"}</Button>
          {review.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
        </div>
      </div>}
      {doc.status === "approved" && expiry === "expired" && <p className="mt-2 flex items-center gap-1 text-xs text-amber-800"><AlertTriangle className="h-3.5 w-3.5" />{isSpanish ? "La aprobación histórica no significa que el documento siga vigente." : "Historical approval does not mean this document is still valid."}</p>}
      <DocumentHistory documentId={doc.id} admin={admin} isSpanish={isSpanish} />
    </article>;
  })}</div>;
}
