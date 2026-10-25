import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CalendarDays, Check, Clock3, Download, Eye, FileText, MapPin, Package, Paperclip, RefreshCw, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { StorageMoveContext } from "@/components/quote/StorageMoveContext";
import { ExistingStorageAssessment } from "@/components/quote/ExistingStorageAssessment";
import { AncillarySelectionSummary } from "@/components/quote/AncillarySelectionSummary";

type Lang = "es" | "en";
type Owner = { id?: string; fullName?: string | null; email?: string | null } | null;
type Candidate = {
  partnerName: string;
  vehicleName: string;
  availability: "available" | "unavailable" | "unknown";
  suitability: "suitable" | "insufficient" | "unknown";
  capacityM3: number | null;
  capacityKg: number | null;
  evidenceUpdatedAt: string | null;
};
type Availability = {
  checkedAt: string;
  timezone: "America/Mexico_City";
  status: "unknown" | "no_matching_results" | "results";
  reason?: string;
  truncated: boolean;
  windows: Array<{ date: string; startsAt: string; endsAt: string; preferred: boolean; candidates: Candidate[] }>;
};
type Props = { quoteId: string; quote?: any; lang: Lang };
const copy = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;
const field = (value: unknown) => value == null || value === "" ? "—" : String(value);
const numberText = (value: unknown, lang: Lang) => value == null || value === "" ? "—" : Number(value).toLocaleString(lang === "es" ? "es-MX" : "en-US", { maximumFractionDigits: 2 });

export function NuevaIntake({ quoteId, quote, lang }: Props) {
  const queryClient = useQueryClient();
  const path = `/api/admin/quotes/${quoteId}/commercial`;
  const keyForVersion = useRef<{ version: number; key: string } | null>(null);
  const [claimOpen, setClaimOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [conflictOwner, setConflictOwner] = useState<Owner | undefined>();

  const commercial = useQuery<{ stage: string; version: number; fallback?: boolean; intakeBlockedReason?: string | null; ownerId?: string | null; owner?: Owner; followUpOwnerId?: string | null }>({
    queryKey: [path],
    queryFn: async () => {
      const response = await fetch(path, { credentials: "include" });
      if (!response.ok) throw new Error(copy(lang, "No se pudo verificar la etapa comercial.", "Could not verify commercial stage."));
      return response.json();
    },
  });
  const review = useQuery<{ details?: { originAccess?: string; destinationAccess?: string; agreedHours?: string; specialRequirements?: string }; contactOutcome?: string }>({
    queryKey: [`/api/admin/quotes/${quoteId}/final-review`],
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/final-review`, { credentials: "include" });
      if (!response.ok) throw new Error(copy(lang, "No se pudieron cargar los detalles finales.", "Could not load final review details."));
      return response.json();
    },
  });
  const files = useQuery<Array<{ id: string; fileName: string; mimeType: string; fileSize: number; createdAt: string }>>({
    queryKey: [`/api/admin/quotes/${quoteId}/attachments`],
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/attachments`, { credentials: "include" });
      if (!response.ok) throw new Error(copy(lang, "No se pudieron cargar los archivos.", "Could not load attachments."));
      const body = await response.json();
      return body.attachments || body.data || body;
    },
  });
  const availability = useQuery<Availability>({
    queryKey: [`/api/admin/quotes/${quoteId}/intake-availability`],
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/intake-availability`, { credentials: "include" });
      if (!response.ok) throw new Error(copy(lang, "No se pudo consultar la disponibilidad.", "Could not load availability."));
      return response.json();
    },
  });
  const claim = useMutation({
    mutationFn: async () => {
      if (!commercial.data) throw new Error(copy(lang, "La versión comercial aún no está verificada.", "Commercial version is not verified yet."));
      const version = commercial.data.version;
      if (!keyForVersion.current || keyForVersion.current.version !== version) {
        keyForVersion.current = { version, key: crypto.randomUUID() };
      }
      const response = await fetch(path, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: "claim_review", expectedVersion: version, key: keyForVersion.current.key, reason: "claim_to_review" }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409 || body.currentOwner !== undefined) setConflictOwner(body.currentOwner ?? null);
        throw new Error(body.message || copy(lang, "No se pudo reclamar la solicitud.", "Could not claim this request."));
      }
      return body as { id: string; commercialStage: string; commercialVersion: number; followUpOwnerId: string; owner: Owner };
    },
    onSuccess: async result => {
      const current = queryClient.getQueryData<any>([`/api/admin/quotes/${quoteId}`]);
      const savedQuote = current?.quote || current;
      if (savedQuote) {
        const patched = { ...savedQuote, commercialStage: result.commercialStage, commercialState: result.commercialStage,
          commercialClassificationFallback: false, commercialVersion: result.commercialVersion, followUpOwnerId: result.followUpOwnerId, followUpOwner: result.owner };
        queryClient.setQueryData([`/api/admin/quotes/${quoteId}`], current?.quote ? { ...current, quote: patched } : patched);
      }
      queryClient.setQueryData([path], (old: any) => old ? { ...old, stage: result.commercialStage, version: result.commercialVersion, owner: result.owner, ownerId: result.followUpOwnerId } : old);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
         queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/review-workspace`] }),
        queryClient.invalidateQueries({ queryKey: [path] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-quotes"] }),
      ]);
      setClaimOpen(false);
      setConfirmed(false);
      setConflictOwner(undefined);
    },
    onError: async () => {
      await Promise.all([
        commercial.refetch(),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
      ]);
    },
  });

  const currentOwner = conflictOwner !== undefined ? conflictOwner : commercial.data?.owner || quote?.followUpOwner || quote?.followUpOwnerUser;
  const currentOwnerName = currentOwner?.fullName || currentOwner?.email ||
    (conflictOwner !== undefined ? copy(lang, "Sin asignar", "Unassigned") : commercial.data?.ownerId || quote?.followUpOwnerId || copy(lang, "Sin asignar", "Unassigned"));
  const dateLabel = (date?: string | null) => date ? new Date(date).toLocaleDateString(lang === "es" ? "es-MX" : "en-US", { day: "numeric", month: "short", year: "numeric", ...(date.length === 10 ? { timeZone: "UTC" } : {}) }) : null;
  // moveDate is a calendar choice serialized by PostgreSQL as midnight UTC,
  // not an instant to shift into the viewer's timezone.
  const requestedDateLabel = quote?.moveDate ? dateLabel(String(quote.moveDate).slice(0, 10)) : null;
  const windowTime = (value: string) => /^\d{2}:\d{2}$/.test(value) ? value : new Date(value).toLocaleTimeString(lang === "es" ? "es-MX" : "en-US", {
    hour: "2-digit", minute: "2-digit", timeZone: availability.data?.timezone || "America/Mexico_City",
  });
  const candidateState = (state: string) => {
    const labels: Record<string, [string, string]> = {
      available: ["Disponible", "Available"], unavailable: ["No disponible", "Unavailable"], unknown: ["Sin verificar", "Unverified"],
      suitable: ["Adecuado", "Suitable"], insufficient: ["Capacidad insuficiente", "Insufficient capacity"],
    };
    const label = labels[state];
    return label ? (lang === "es" ? label[0] : label[1]) : state;
  };
  const clientName = quote?.contactName || quote?.user?.fullName;
  const contactEmail = quote?.contactEmail || quote?.user?.email;
  const contactPhone = quote?.contactPhone || quote?.user?.phone;
  const inventory: Array<{ id?: string; itemName: string; quantity: number; room?: string | null; category?: string | null; notes?: string | null }> = quote?.inventoryItems || [];
  const totalItems = inventory.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const details = review.data?.details;
  const existingStorage = quote?.storageContractStatus === "existing" || quote?.storageExistingAreaM2 != null || quote?.storageExistingHeightM != null;
  const inventoryVolume = quote?.requiredVehicleVolumeM3 == null ? null : Number(quote.requiredVehicleVolumeM3);

  return <div className="space-y-4" data-testid="nueva-intake">
    <Card className="overflow-hidden border-[#4e2069]/20 bg-[#fffdfa]">
      <CardHeader className="border-b border-[#4e2069]/10 bg-[#fbf7fc] pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-[11px] font-bold uppercase tracking-[.16em] text-[#ff6c00]">{copy(lang, "Intake guardado", "Saved intake")}</p><CardTitle className="mt-1 text-lg text-[#24152e]">{copy(lang, "Solicitud nueva · revisión de entrada", "New request · intake review")}</CardTitle></div>
          <Badge variant="outline" className="border-[#d9d0df] text-[#62556a]">{quote?.isPartial ? copy(lang, "Parcial", "Partial") : copy(lang, "Enviada", "Submitted")}</Badge>
        </div>
        <p className="max-w-3xl text-sm text-[#6d6075]">{copy(lang, "Consulta la información original del cliente. Las estimaciones y las coincidencias de disponibilidad son orientativas; todavía no hay fecha final acordada.", "Review the customer's saved request. Estimates and availability matches are indicative; no final move date has been agreed.")}</p>
      </CardHeader>
      <CardContent className="space-y-5 p-4 sm:p-5">
        <section aria-labelledby="nueva-contact" className="grid gap-3 rounded-xl border border-[#d9d0df] bg-white p-4 sm:grid-cols-[1fr_1.5fr]">
          <div className="flex items-start gap-3"><span className="rounded-lg bg-[#f7f1f8] p-2 text-[#4e2069]"><UserRound className="h-4 w-4" /></span><div><h3 id="nueva-contact" className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{copy(lang, "Contacto", "Contact")}</h3><p className="mt-1 font-semibold text-[#24152e]">{field(clientName)}</p></div></div>
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2"><div><dt className="text-xs text-[#6d6075]">{copy(lang, "Correo", "Email")}</dt><dd className="break-all">{field(contactEmail)}</dd></div><div><dt className="text-xs text-[#6d6075]">{copy(lang, "Teléfono", "Phone")}</dt><dd>{field(contactPhone)}</dd></div></dl>
        </section>

        <section className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-[#d9d0df] bg-white p-4">
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#24152e]"><MapPin className="h-4 w-4 text-[#ff6c00]" />{copy(lang, "Ruta completa", "Full route")}</h3>
            <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2"><div><p className="text-[11px] font-bold uppercase tracking-wide text-[#6d6075]">{copy(lang, "Origen", "Origin")}</p><p className="mt-1 whitespace-pre-wrap break-words">{field(quote?.fromAddress)}</p></div><div><p className="text-[11px] font-bold uppercase tracking-wide text-[#6d6075]">{copy(lang, "Destino", "Destination")}</p><p className="mt-1 whitespace-pre-wrap break-words">{field(quote?.toAddress)}</p></div></div>
            <h4 className="mt-4 border-t border-[#eee8ef] pt-3 text-xs font-bold uppercase tracking-wide text-[#6d6075]">{copy(lang, "Acceso y revisión final", "Access & final review")}</h4>
            {review.isLoading ? <p className="mt-2 text-sm text-muted-foreground">{copy(lang, "Cargando detalles…", "Loading details…")}</p> : review.isError ? <div className="mt-2 text-sm" role="alert">{copy(lang, "No se pudo cargar la revisión final.", "Final review could not be loaded.")} <Button variant="link" className="h-auto p-1" onClick={() => review.refetch()}>{copy(lang, "Reintentar", "Retry")}</Button></div> : <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">{[
              [copy(lang, "Acceso en origen", "Origin access"), details?.originAccess],
              [copy(lang, "Acceso en destino", "Destination access"), details?.destinationAccess],
              [copy(lang, "Horario acordado", "Agreed hours"), details?.agreedHours],
              [copy(lang, "Requisitos especiales", "Special requirements"), details?.specialRequirements],
              [copy(lang, "Resultado del contacto", "Contact outcome"), review.data?.contactOutcome],
            ].map(([label, value]) => <div key={label}><dt className="text-xs text-[#6d6075]">{label}</dt><dd className="whitespace-pre-wrap">{value || copy(lang, "Sin datos guardados", "No saved details")}</dd></div>)}</dl>}
          </div>
          <div className="rounded-xl border border-[#d9d0df] bg-[#fbf9f6] p-4">
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#24152e]"><CalendarDays className="h-4 w-4 text-[#ff6c00]" />{copy(lang, "Fechas solicitadas", "Requested timing")}</h3>
            <dl className="mt-3 space-y-3 text-sm">
              <div><dt className="text-xs text-[#6d6075]">{copy(lang, "Rango disponible", "Availability range")}</dt><dd className="mt-0.5 font-medium">{dateLabel(quote?.moveAvailabilityStart) || "—"} – {dateLabel(quote?.moveAvailabilityEnd) || "—"}</dd></div>
              <div><dt className="text-xs text-[#6d6075]">{copy(lang, "Fecha solicitada", "Requested date")}</dt><dd data-testid="intake-requested-date">{requestedDateLabel || copy(lang, "No especificada", "Not specified")}</dd></div>
              <div><dt className="text-xs text-[#6d6075]">{copy(lang, "Preferidas", "Preferred")}</dt><dd>{quote?.preferredMoveDates?.map(dateLabel).filter(Boolean).join(", ") || "—"}</dd></div>
              <div><dt className="text-xs text-[#6d6075]">{copy(lang, "No disponibles", "Blocked")}</dt><dd>{quote?.blockedMoveDates?.map(dateLabel).filter(Boolean).join(", ") || "—"}</dd></div>
            </dl>
            <p className="mt-3 flex items-start gap-2 rounded-lg bg-white p-2 text-xs text-[#6d6075]"><Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#ff6c00]" />{copy(lang, "La fecha y el horario final requieren confirmación con el cliente.", "The final date and time still require customer confirmation.")}</p>
          </div>
        </section>

        <section className="rounded-xl border border-[#d9d0df] bg-white p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="flex items-center gap-2 text-sm font-bold text-[#24152e]"><Package className="h-4 w-4 text-[#ff6c00]" />{copy(lang, "Inventario guardado", "Saved inventory")}</h3><p className="mt-1 text-xs text-[#6d6075]">{inventory.length} {copy(lang, "registros", "records")} · {totalItems} {copy(lang, "unidades", "units")}{quote?.homeSize ? ` · ${quote.homeSize}` : ""}</p></div>
            <div className="flex gap-2 text-right"><div className="rounded-lg bg-[#f7f1f8] px-3 py-2"><p className="text-[10px] font-bold uppercase text-[#6d6075]">{copy(lang, "Volumen requerido", "Required volume")}</p><p className="font-semibold text-[#4e2069]">{numberText(quote?.requiredVehicleVolumeM3, lang)} m³</p></div><div className="rounded-lg bg-[#f7f1f8] px-3 py-2"><p className="text-[10px] font-bold uppercase text-[#6d6075]">{copy(lang, "Peso requerido", "Required weight")}</p><p className="font-semibold text-[#4e2069]">{numberText(quote?.requiredVehicleWeightKg, lang)} kg</p></div></div></div>
          {!inventory.length ? <p className="mt-3 rounded-md bg-[#fbf9f6] p-3 text-sm text-[#6d6075]">{copy(lang, "El cliente no guardó artículos individuales.", "No individual inventory items were saved.")}</p> : <div className="mt-3 divide-y divide-[#eee8ef]">{inventory.map((item, index) => <div key={item.id || `${item.itemName}-${index}`} className="grid gap-1 py-2 text-sm sm:grid-cols-[1.3fr_.7fr_.6fr_2fr]"><span className="font-medium">{item.itemName}</span><span className="text-[#6d6075]">{field(item.room || item.category)}</span><span>{copy(lang, "Cantidad", "Qty")}: {item.quantity}</span><span className="whitespace-pre-wrap text-[#6d6075]">{item.notes || "—"}</span></div>)}</div>}
        </section>

        {quote && <StorageMoveContext quote={quote as any} lang={lang} compact />}
        {existingStorage && <ExistingStorageAssessment readOnly isSpanish={lang === "es"} area={String(quote?.storageExistingAreaM2 ?? "")} height={String(quote?.storageExistingHeightM ?? "")} volume={inventoryVolume} options={[]} loading={false} onChange={() => undefined} onRetry={() => undefined} />}
        <div className="grid gap-3 md:grid-cols-2">
          <section className="rounded-xl border border-[#d9d0df] bg-white p-4">
            <h3 className="text-sm font-bold text-[#24152e]">{copy(lang, "Alcance solicitado", "Requested scope")}</h3>
            <p className="mt-2 text-sm">{quote?.quoteServices?.map((item: any) => lang === "es" ? item.service?.nameEs : item.service?.nameEn).filter(Boolean).join(", ") || copy(lang, "Sin servicios registrados", "No services recorded")}</p>
            <div className="mt-3 flex flex-wrap gap-2">{([
              ["needsPacking", copy(lang, "Empaque", "Packing")],
              ["needsUnpacking", copy(lang, "Desempaque", "Unpacking")],
              ["needsInsurance", copy(lang, "Seguro", "Insurance")],
              ["needsBox", copy(lang, "Cajas", "Boxes")],
            ] as Array<[string, string]>).filter(([key]) => !!quote?.[key]).map(([key, label]) => <Badge key={key} variant="secondary">{label}</Badge>)}
              {!quote?.needsPacking && !quote?.needsUnpacking && !quote?.needsInsurance && !quote?.needsBox && <span className="text-xs text-muted-foreground">{copy(lang, "Sin servicios adicionales indicados.", "No additional needs indicated.")}</span>}
            </div>
          </section>
          <section className="rounded-xl border border-[#d9d0df] bg-white p-4">
            <h3 className="text-sm font-bold text-[#24152e]">{copy(lang, "Almacenaje solicitado", "Storage requested")}</h3>
            <p className="mt-2 text-sm">{field(quote?.storageOption || quote?.storageContractStatus || quote?.storageRentalIntent)}</p>
            <p className="mt-2 rounded-md bg-[#fff4e9] p-2 text-xs text-[#77502e]">{copy(lang, "La opción guardada no confirma disponibilidad ni reserva una bodega.", "The saved option does not confirm availability or reserve a storage unit.")}</p>
          </section>
          <section className="rounded-xl border border-[#d9d0df] bg-white p-4">
            <h3 className="mb-2 text-sm font-bold text-[#24152e]">{copy(lang, "Servicios adicionales seleccionados", "Selected ancillary services")}</h3>
            <AncillarySelectionSummary quote={quote || {}} isSpanish={lang === "es"} includeUnavailable />
          </section>
        </div>
        {(quote?.estimatedCost != null || quote?.estimatedCostHigh != null) && <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e6c8a9] bg-[#fff8ef] p-4">
          <div><p className="text-xs font-bold uppercase tracking-wide text-[#765438]">{copy(lang, "Rango estimado · referencia", "Estimated range · reference")}</p><p className="mt-1 text-xl font-bold text-[#4e2069]">{quote?.estimatedCurrency || "MXN"} {numberText(quote?.estimatedCost, lang)} – {numberText(quote?.estimatedCostHigh, lang)}</p></div>
          <p className="max-w-md text-xs text-[#765438]">{copy(lang, "Este rango es una estimación y no representa un precio final acordado ni una oferta aceptada.", "This is an estimate—not a final agreed price or an accepted offer.")}</p>
        </section>}
        <section className="rounded-xl border border-[#d9d0df] bg-white p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#24152e]"><FileText className="h-4 w-4 text-[#ff6c00]" />{copy(lang, "Notas del cliente", "Customer notes")}</h3>
          <p className="mt-2 whitespace-pre-wrap text-sm">{quote?.clientNotes || copy(lang, "Sin notas registradas.", "No notes saved.")}</p>
        </section>
        <section className="rounded-xl border border-[#d9d0df] bg-white p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#24152e]"><Paperclip className="h-4 w-4 text-[#ff6c00]" />{copy(lang, "Archivos adjuntos del cliente", "Customer attachments")}</h3>
          {files.isLoading ? <p className="mt-3 text-sm text-muted-foreground">{copy(lang, "Cargando archivos…", "Loading attachments…")}</p> : files.isError ? <p role="alert" className="mt-3 text-sm text-destructive">{copy(lang, "No se pudieron cargar los archivos.", "Attachments could not be loaded.")} <Button variant="link" className="h-auto p-1" onClick={() => files.refetch()}>{copy(lang, "Reintentar", "Retry")}</Button></p> : !files.data?.length ? <p className="mt-3 text-sm text-muted-foreground">{copy(lang, "No hay archivos guardados.", "No saved attachments.")}</p> : <ul className="mt-3 divide-y">{files.data.map(file => {
            const url = `/api/admin/quotes/${quoteId}/attachments/${file.id}/content`;
            return <li key={file.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2"><div className="min-w-0"><p className="truncate text-sm font-medium">{file.fileName}</p><p className="text-xs text-muted-foreground">{file.mimeType} · {(file.fileSize / 1024).toFixed(1)} KB · {dateLabel(file.createdAt)}</p></div><div className="flex shrink-0 gap-1"><Button variant="ghost" size="icon" aria-label={copy(lang, "Vista previa", "Preview")} onClick={() => window.open(url, "_blank", "noopener,noreferrer")}><Eye className="h-4 w-4" /></Button><Button variant="ghost" size="icon" aria-label={copy(lang, "Descargar", "Download")} onClick={() => window.open(`${url}?download=1`, "_blank", "noopener,noreferrer")}><Download className="h-4 w-4" /></Button></div></li>;
          })}</ul>}
        </section>
      </CardContent>
    </Card>

    <Card className="border-[#4e2069]/20 bg-[#fffdfa]" data-testid="intake-availability">
      <CardHeader className="pb-3"><div className="flex flex-wrap items-center justify-between gap-2"><CardTitle className="text-base text-[#24152e]">{copy(lang, "Coincidencias de disponibilidad", "Availability candidates")}</CardTitle><Button variant="ghost" size="sm" onClick={() => availability.refetch()} disabled={availability.isFetching}><RefreshCw className={`mr-2 h-3.5 w-3.5 ${availability.isFetching ? "animate-spin" : ""}`} />{copy(lang, "Actualizar", "Refresh")}</Button></div><p className="text-xs text-[#6d6075]">{copy(lang, "Ventanas de mañana/tarde para orientar la revisión; no verifican cobertura del rango completo.", "Morning/afternoon windows guide review; they do not verify coverage across the full requested range.")}</p></CardHeader>
      <CardContent className="space-y-3">
        {availability.isLoading ? <div className="space-y-2" aria-label={copy(lang, "Cargando candidatos", "Loading candidates")}><div className="h-10 animate-pulse rounded bg-[#f2edf3]" /><div className="h-10 animate-pulse rounded bg-[#f2edf3]" /></div> : availability.isError ? <div role="alert" className="text-sm text-destructive">{copy(lang, "No se pudo consultar la disponibilidad.", "Availability could not be loaded.")} <Button variant="link" className="h-auto p-1" onClick={() => availability.refetch()}>{copy(lang, "Reintentar", "Retry")}</Button></div> : availability.data?.status !== "results" ? <div className="rounded-lg bg-[#fbf9f6] p-3 text-sm text-[#6d6075]"><p>{availability.data?.status === "no_matching_results" ? copy(lang, "No hay coincidencias en las ventanas consultadas.", "No candidates matched the checked windows.") : copy(lang, "Aún no hay resultados verificables.", "No verified results are available yet.")}</p>{availability.data?.reason && <p className="mt-1">{({
          missing_or_invalid_dates: copy(lang, "Faltan fechas válidas para consultar.", "Valid requested dates are missing."),
          city_timezone_review: copy(lang, "Revisa la ciudad de origen en la preparación de la oferta y su zona IANA en Configuración → Ciudades. No se puede verificar disponibilidad con una zona supuesta.", "Review the origin city in offer preparation and its IANA zone in Settings → Cities. Availability cannot be verified with an assumed timezone."),
          all_dates_blocked: copy(lang, "Todas las fechas del rango están bloqueadas.", "Every date in the requested range is blocked."),
        } as Record<string, string>)[availability.data.reason] || copy(lang, "La evidencia disponible no permite verificar candidatos.", "Available evidence cannot verify candidates.")}</p>}</div> : availability.data.windows.map(window => <div key={`${window.date}-${window.startsAt}`} className="rounded-lg border border-[#e7e0e8] p-3"><div className="flex flex-wrap items-center gap-2"><p className="font-semibold text-[#24152e]">{dateLabel(window.date)} · {windowTime(window.startsAt)}–{windowTime(window.endsAt)}</p>{window.preferred && <Badge variant="secondary">{copy(lang, "Preferida", "Preferred")}</Badge>}</div>{window.candidates.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{copy(lang, "Sin candidatos para esta ventana.", "No candidates for this window.")}</p> : <div className="mt-2 grid gap-2 md:grid-cols-2">{window.candidates.map((candidate, index) => <div key={`${candidate.partnerName}-${candidate.vehicleName}-${index}`} className="min-w-0 break-words rounded-md bg-[#fbf9f6] p-3 text-sm"><p className="font-semibold">{candidate.partnerName} · {candidate.vehicleName}</p><p className="mt-1 text-xs text-[#6d6075]">{copy(lang, "Disponibilidad", "Availability")}: {candidateState(candidate.availability)} · {copy(lang, "Capacidad", "Capacity")}: {numberText(candidate.capacityM3, lang)} m³ / {numberText(candidate.capacityKg, lang)} kg</p><p className="mt-1 text-xs text-[#6d6075]">{copy(lang, "Adecuación de capacidad", "Capacity suitability")}: {candidateState(candidate.suitability)}{candidate.evidenceUpdatedAt ? ` · ${copy(lang, "Evidencia actualizada", "Evidence updated")} ${new Date(candidate.evidenceUpdatedAt).toLocaleString(lang === "es" ? "es-MX" : "en-US")}` : ` · ${copy(lang, "Antigüedad de evidencia desconocida", "Evidence freshness unknown")}`}</p></div>)}</div>}</div>)}
        <p className="text-xs text-[#6d6075]">{copy(lang, "La adecuación solo compara capacidad estimada. No valida ruta, cuadrilla ni accesos.", "Suitability compares estimated capacity only. Route, crew, and access are not validated.")}</p>
        {availability.data?.checkedAt && <p className="text-xs text-muted-foreground">{copy(lang, "Consulta", "Checked")} {new Date(availability.data.checkedAt).toLocaleString(lang === "es" ? "es-MX" : "en-US")} · {availability.data.timezone}{availability.data.truncated ? ` · ${copy(lang, "Resultados limitados", "Results truncated")}` : ""}</p>}
        <p className="flex items-start gap-2 border-t pt-3 text-xs text-[#6d6075]"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{copy(lang, "Esta vista es solo de lectura. La coincidencia no confirma una reserva, una asignación ni contacto con un Mover.", "Read-only view. A match does not confirm a booking, assignment, or Mover contact.")}</p>
      </CardContent>
    </Card>

    <Card className="border-[#ff6c00]/30 bg-[#fff8f1]">
      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div><p className="font-semibold text-[#24152e]">{copy(lang, "Tomar responsabilidad de revisión", "Take review ownership")}</p><p className="mt-1 text-sm text-[#6d6075]">{copy(lang, "La acción asigna esta solicitud a tu usuario y la mueve a revisión.", "This assigns the request to your user and moves it into review.")}</p></div>
        <Button disabled={commercial.isLoading || commercial.isError || commercial.data?.stage !== "submitted_new" || !!commercial.data?.intakeBlockedReason || claim.isPending} onClick={() => { setConfirmed(false); setConflictOwner(undefined); setClaimOpen(true); }}>
          <Check className="mr-2 h-4 w-4" />{claim.isPending ? copy(lang, "Asignando…", "Claiming…") : copy(lang, "Pasar a Revisión", "Move to review")}
        </Button>
      </CardContent>
      {commercial.isError && <p role="alert" className="px-4 pb-4 text-sm text-destructive">{copy(lang, "No se pudo verificar la etapa comercial.", "Could not verify commercial stage.")}</p>}
      {commercial.data?.intakeBlockedReason && <p role="status" className="px-4 pb-4 text-sm">{copy(lang, "Los compromisos comerciales, fondos o servicios existentes bloquean la revisión de entrada. Consulta Finanzas y Actividad para revisar la evidencia sin modificarla.", "Existing commitments, funds or services block intake review. Check Finance and Activity to review the evidence without changing it.")}</p>}
      {claim.error && <p role="alert" className="px-4 pb-4 text-sm text-destructive">{claim.error.message}<span className="mt-1 block text-[#6d6075]">{copy(lang, "Responsable actual", "Current owner")}: {currentOwnerName}{currentOwner?.email && currentOwner?.fullName ? ` · ${currentOwner.email}` : ""}</span></p>}
    </Card>
    <Dialog open={claimOpen} onOpenChange={open => { setClaimOpen(open); if (!open) setConfirmed(false); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{copy(lang, "Confirmar responsable de revisión", "Confirm review ownership")}</DialogTitle><DialogDescription>{copy(lang, "Esta acción asigna la solicitud a tu usuario y la etapa pasa a “En revisión”. El responsable anterior puede cambiar.", "This assigns the request to your user and moves it to “Under review.” The current owner may change.")}</DialogDescription></DialogHeader>
        <div className="rounded-lg border bg-muted/40 p-3 text-sm"><p className="font-medium">{copy(lang, "Responsable registrado", "Current owner")}</p><p>{currentOwnerName}</p>{currentOwner?.email && currentOwner.fullName && <p className="text-muted-foreground">{currentOwner.email}</p>}</div>
        <label className="flex cursor-pointer items-start gap-3 text-sm"><Checkbox checked={confirmed} onCheckedChange={value => setConfirmed(value === true)} /><span>{copy(lang, "Entiendo que esta acción me asignará la revisión y cambiará la etapa comercial.", "I understand this will assign the review to me and change the commercial stage.")}</span></label>
        {claim.error && <p role="alert" className="text-sm text-destructive">{claim.error.message}<span className="mt-1 block text-[#6d6075]">{copy(lang, "Responsable actual", "Current owner")}: {currentOwnerName}</span></p>}
        <DialogFooter><Button variant="outline" onClick={() => setClaimOpen(false)}>{copy(lang, "Cancelar", "Cancel")}</Button><Button disabled={!confirmed || claim.isPending || commercial.isError || !!commercial.data?.intakeBlockedReason || commercial.data?.stage !== "submitted_new"} onClick={() => claim.mutate()}>{claim.isPending ? copy(lang, "Asignando…", "Claiming…") : copy(lang, "Confirmar y reclamar", "Confirm and claim")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

export default NuevaIntake;
