import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useSearch } from "wouter";
import { ArrowRight, Check, Clock3, MapPin, Truck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { StorageMoveContext } from "@/components/quote/StorageMoveContext";
import { PartnerDirectProposals } from "@/components/mover/PartnerDirectProposals";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { useOperationalSetup } from "@/hooks/useOperationalSetup";
import { OperationalSetupNotice, OperationalResourceError } from "./OperationalSetupNotice";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import type { StorageMoveQuoteLike } from "@shared/storageMoveContext";
import { intervalLabel } from "@shared/quoteDateDisplay";
import type { AppointmentDisplay } from "@shared/quoteDateDisplay";
import { AppointmentSummary } from "@/components/quote/AppointmentSummary";
import { ServiceAllocation } from "@/components/dispatch/ServiceAllocation";

type Assignment = {
  id: string; status: string; startsAt: string; endsAt: string; serviceTimezone?: string | null;
  appointment?: AppointmentDisplay | null;
  quote?: StorageMoveQuoteLike & { quoteNumber?: string; fromAddress?: string; toAddress?: string;
    finalReview?: { ancillarySelections?: Array<{ id: string; identity?: string; name?: string; nameEs?: string; legacyFlag?: boolean }> } };
  vehicles?: Array<{ vehicle: { id: string; name: string } }>;
};

export function PartnerAssignments({ pendingOnly = false, includeSourcing = true }: { pendingOnly?: boolean; includeSourcing?: boolean } = {}) {
  const dispatchRequest = usePartnerRequest();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const t = (a: string, b: string) => es ? a : b;
  const qc = useQueryClient();
  const { active } = usePartnerCompany();
  const access = useOperationalSetup();
  const canRespond = access.can("dispatch:manage");
  const selectedAssignmentId = new URLSearchParams(useSearch()).get("assignmentId");
  const [declineId, setDeclineId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const assignments = useQuery({
    queryKey: ["partner-assignments", active?.company.id, selectedAssignmentId, pendingOnly],
    enabled: !!active && access.canRead,
    staleTime: 0, gcTime: 0, refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const base = await dispatchRequest<Assignment[]>("/api/partner/dispatch/assignments", { signal });
      return Promise.all(base.filter(a => (!selectedAssignmentId || a.id === selectedAssignmentId) &&
        (!pendingOnly || a.status === "proposed")).map(a =>
        dispatchRequest<Assignment>(`/api/partner/dispatch/assignments/${a.id}`, { signal })));
    },
  });
  const respond = useMutation({
    mutationFn: ({ id, response, note }: { id: string; response: "accepted" | "declined"; note?: string }) =>
      dispatchRequest(`/api/partner/dispatch/assignments/${id}/respond`, {
        method: "POST", body: JSON.stringify({ response, note, expectedCompanyId: active?.company.id }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["partner-assignments"] });
      qc.invalidateQueries({ queryKey: ["partner-jobs"] });
      qc.invalidateQueries({ queryKey: ["mover-work", active?.company.id] });
      setDeclineId(null); setReason("");
      toast.success(t("Respuesta registrada.", "Response recorded."));
    },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!access.canRead) return <OperationalSetupNotice access={access} destination="jobs" />;
  if (assignments.isError) return <OperationalResourceError error={assignments.error} retry={() => void assignments.refetch()} />;
  if (assignments.isLoading) return <div className="space-y-6">{includeSourcing && <PartnerDirectProposals />}<div aria-label={t("Cargando solicitudes", "Loading requests")} className="h-32 animate-pulse rounded-xl bg-muted" /></div>;
  return <div className="space-y-6">{includeSourcing && <PartnerDirectProposals />}<section className="space-y-4 border-t pt-6" aria-label={t("Solicitudes de asignación", "Assignment requests")}>
    <header><h2 className="text-xl font-semibold">{t("Solicitudes de asignación", "Assignment requests")} <Badge variant="secondary">{assignments.data?.length || 0}</Badge></h2>
      <p className="text-sm text-muted-foreground">{t("Aceptar una propuesta no confirma el servicio ni autoriza la salida.", "Accepting a proposal does not confirm the service or authorize departure.")}{!canRespond && t(" Acceso de solo lectura.", " Read-only access.")}</p></header>
    {assignments.data?.length ? assignments.data.map(a => {
      const q = a.quote || {};
      const pending = a.status === "proposed";
      const scope = (q.finalReview?.ancillarySelections || []).filter(item => !item.legacyFlag);
      return <Card key={a.id} data-testid={`card-assignment-${a.id}`}><CardContent className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-2"><div className="flex items-center gap-2"><Badge variant="outline">{pending ? <Clock3 className="mr-1 h-3 w-3" /> : <Check className="mr-1 h-3 w-3" />}{pending ? t("Pendiente", "Pending") : t("Aceptada", "Accepted")}</Badge><span className="text-xs text-muted-foreground">#{q.quoteNumber || a.id.slice(0, 8)}</span></div>
            <p className="flex flex-wrap items-center gap-2 text-sm"><MapPin className="h-4 w-4" />{q.fromAddress || "—"}<ArrowRight className="h-4 w-4" />{q.toAddress || "—"}</p></div>
          {pending && canRespond && <div className="flex gap-2"><Button disabled={respond.isPending} onClick={() => respond.mutate({ id: a.id, response: "accepted" })} data-testid={`button-accept-assignment-${a.id}`}><Check className="mr-1 h-4 w-4" />{t("Aceptar", "Accept")}</Button><Button variant="outline" disabled={respond.isPending} onClick={() => setDeclineId(a.id)} data-testid={`button-decline-assignment-${a.id}`}><X className="mr-1 h-4 w-4" />{t("Rechazar", "Decline")}</Button></div>}
        </div>
        <div className="mt-4"><StorageMoveContext quote={q} lang={es ? "es" : "en"} compact /></div>
        {a.appointment && <AppointmentSummary snapshot={a.appointment} lang={es ? "es" : "en"} />}
        {scope.length > 0 && <div className="mt-3 rounded-lg border p-3 text-sm"><p className="font-semibold">{t("Servicios adicionales solicitados", "Requested ancillary services")}</p>{scope.map(item => <p key={item.id}>{es ? item.nameEs || item.name || item.identity : item.name || item.identity}</p>)}</div>}
        <div className="mt-4 grid gap-3 border-t pt-3 text-sm sm:grid-cols-2"><div><p className="text-xs text-muted-foreground">{t("Horario de la propuesta (hora local del origen)", "Proposed schedule (origin-local time)")}</p><p>{intervalLabel(a.startsAt, a.endsAt, a.serviceTimezone, es ? "es" : "en")}</p></div><div><p className="text-xs text-muted-foreground">{t("Vehículos", "Vehicles")}</p><p>{a.vehicles?.map(v => v.vehicle.name).join(", ") || "—"}</p></div></div>
         <ServiceAllocation assignmentId={a.id} companyId={active?.company.id} lang={es ? "es" : "en"} />
      </CardContent></Card>;
    }) : <Card><CardContent className="py-10 text-center text-muted-foreground"><Truck className="mx-auto mb-2 h-8 w-8" /><p>{t("No hay solicitudes pendientes.", "No pending requests.")}</p></CardContent></Card>}
    <Dialog open={!!declineId} onOpenChange={open => !open && setDeclineId(null)}><DialogContent><DialogHeader><DialogTitle>{t("Rechazar solicitud", "Decline request")}</DialogTitle></DialogHeader>
      <Textarea aria-label={t("Motivo opcional", "Optional reason")} placeholder={t("Motivo opcional", "Optional reason")} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} data-testid="textarea-decline-reason" />
      <DialogFooter><Button variant="outline" onClick={() => setDeclineId(null)}>{t("Cancelar", "Cancel")}</Button><Button variant="destructive" disabled={respond.isPending} onClick={() => declineId && respond.mutate({ id: declineId, response: "declined", note: reason || undefined })}>{t("Rechazar", "Decline")}</Button></DialogFooter>
    </DialogContent></Dialog>
  </section></div>;
}
