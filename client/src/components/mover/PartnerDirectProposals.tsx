import { useEffect, useState } from "react";
import { formatQuantity, formatAmount } from "@shared/numberPresentation";
import { sourcingLabel } from "@shared/sourcing";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AlertCircle, ArrowRight, Check, Clock3, MapPin, Package, RefreshCw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useSearch } from "wouter";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { useOperationalSetup } from "@/hooks/useOperationalSetup";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { PartnerBidInvitations } from "./PartnerBidInvitations";
import { PartnerCapacityAssessment } from "./PartnerCapacityAssessment";
import type { CapacityAssessment } from "@shared/partnerCapacity";
import { utcToWallClockInput } from "@shared/timezone";
import { usePartnerResponseJournal } from "@/hooks/usePartnerResponseJournal";
import { OperationalSetupNotice } from "./OperationalSetupNotice";
import { Link } from "wouter";

type DirectProposal = {
  capacity?: CapacityAssessment | null;
  method?: string;
  id: string; quoteId: string; moverProfileId: string; status: string; version: number; current?: boolean;
  expectedVersion: number; expectedReviewVersion: number; expectedCommercialVersion: number;
  packet?: { quote?: Record<string, any>; inventory?: Array<{ itemName: string; quantity: number }>; services?: unknown[]; addOns?: unknown[]; details?: Record<string, unknown>; ancillarySelections?: unknown[]; preliminaryRange?: { low?: string; high?: string; currency?: string } };
  terms?: string; compensation?: string; currency?: string; startsAt?: string; endsAt?: string; timezone?: string;
  validUntil?: string; validityEvidence?: string; responseNote?: string; respondedAt?: string; respondedBy?: string; issue?: string | null;
};
type Command = { key: string; body: Record<string, unknown>; choice: "accepted" | "declined"; note: string; uncertain?: boolean };
const keyForCommand = () => crypto.randomUUID();

export function PartnerDirectProposals({ showBids = true }: { showBids?: boolean } = {}) {
  const { active } = usePartnerCompany();
  const access = useOperationalSetup();
  const scope = `${active?.company.id}:${active?.membership?.id}:${active?.membership?.role}:${access.canRead}:${access.can("dispatch:manage")}`;
  if (!access.canRead) return <OperationalSetupNotice access={access} destination="jobs" />;
  return <div key={scope} className="min-w-0 space-y-6 [overflow-wrap:anywhere]">{showBids && <PartnerBidInvitations />}<PartnerSourcingCommitments /></div>;
}
function PartnerSourcingCommitments() {
  const dispatchRequest = usePartnerRequest();
  const { i18n } = useTranslation();
  const { active } = usePartnerCompany();
  const access = useOperationalSetup();
  const companyId = active?.company.id;
  const canRespond = access.can("dispatch:manage");
  const es = i18n.language.startsWith("es");
  const t = (esText: string, enText: string) => es ? esText : enText;
  const locale = es ? "es-MX" : "en-US";
  const qc = useQueryClient();
  const commitmentFilter = new URLSearchParams(useSearch()).get("commitmentId");
  const [commands, setCommands] = usePartnerResponseJournal<Record<string, Command>>(`direct:${companyId}:${active?.membership?.id}`, {});
  const [notes, setNotes] = useState<Record<string, string>>({});
  useEffect(() => { setNotes({}); }, [companyId, canRespond]);
  const proposals = useQuery({
     queryKey: ["partner-direct-sourcing-proposals", companyId, commitmentFilter],
    enabled: !!companyId && access.canRead,
    staleTime: 0, gcTime: 0, refetchOnMount: "always",
    retry: false, refetchInterval: 30_000,
     queryFn: ({ signal }) => dispatchRequest<{ proposals: DirectProposal[] }>("/api/partner/sourcing/proposals", { signal }),
  });
  useEffect(() => {
    const restricted = proposals.data?.proposals.filter(proposal => proposal.issue === "partner_ineligible").map(proposal => proposal.id) || [];
    if (restricted.length) setNotes(current => Object.fromEntries(Object.entries(current).filter(([id]) => !restricted.includes(id))));
  }, [proposals.data]);
  const respond = useMutation({
    mutationFn: ({ proposalId, command }: { proposalId: string; command: Command }) =>
      dispatchRequest(`/api/partner/sourcing/proposals/${proposalId}/respond`, {
        method: "POST", body: JSON.stringify(command.body),
      }),
    onSuccess: (_, variables) => {
      setCommands(current => { const next = { ...current }; delete next[variables.proposalId]; return next; });
      qc.invalidateQueries({ queryKey: ["partner-direct-sourcing-proposals", companyId] });
      qc.invalidateQueries({ queryKey: ["partner-assignments"] });
      qc.invalidateQueries({ queryKey: ["mover-work", companyId] });
    },
    onError: (error: Error & { status?: number }, variables) => {
      // Only a definitive rejection releases the frozen command. Transport,
      // timeout and server failures retain its original identity and payload.
      const definitive = [400, 403, 404, 409, 422, 423].includes(error.status || 0);
      if (!definitive) {
        variables.command.uncertain = true;
        setCommands(current => ({ ...current, [variables.proposalId]: variables.command }));
      }
      if (definitive && !variables.command.uncertain) {
        setCommands(current => { const next = { ...current }; delete next[variables.proposalId]; return next; });
      }
      if (definitive) void qc.invalidateQueries({ queryKey: ["partner-direct-sourcing-proposals", companyId] });
    },
  });
  const createCommand = (proposal: DirectProposal, choice: "accepted" | "declined") => {
    const note = (notes[proposal.id] || "").trim();
    const body = {
      key: keyForCommand(), expectedVersion: proposal.expectedVersion,
      expectedReviewVersion: proposal.expectedReviewVersion, expectedCommercialVersion: proposal.expectedCommercialVersion,
      commitmentId: proposal.id, response: choice, ...(note ? { note } : {}), expectedCompanyId: companyId,
    };
    const command = { key: String(body.key), body, choice, note };
    setCommands(current => ({ ...current, [proposal.id]: command }));
    respond.mutate({ proposalId: proposal.id, command });
  };
  const retry = (proposal: DirectProposal) => {
    const command = commands[proposal.id];
    if (command) respond.mutate({ proposalId: proposal.id, command });
  };
  const filtered = (proposals.data?.proposals || []).filter(item => !commitmentFilter || item.id === commitmentFilter);
  const actionable = filtered.filter(item => item.status === "pending" && item.current !== false);
  const history = filtered.filter(item => item.status !== "pending" || item.current === false);

  return <section className="space-y-4" aria-label={t("Propuestas de compromiso de mudanza", "Mover commitment proposals")} data-testid="partner-direct-proposals">
    <header className="flex flex-wrap items-start justify-between gap-3 border-l-4 border-[#ff6c00] pl-4">
      <div><p className="text-[11px] font-bold uppercase tracking-[.18em] text-[#ff6c00]">{t("Despacho · aceptación de términos", "Dispatch · terms acceptance")}</p>
        <h2 className="mt-1 text-xl font-semibold text-[#24152e]">{t("Propuestas para tu empresa", "Proposals for your company")}</h2>
        <p className="mt-1 max-w-3xl text-sm text-[#6d6075]">{t("Tu respuesta es evidencia a nivel de socio. No reserva recursos ni crea pago, reserva o asignación. No se envía correo.", "Your response is partner-level evidence. It does not reserve resources or create payment, booking, or assignment. No email is sent.")}</p>
      </div>
      <Badge variant="outline">{t("Sin recursos reservados", "No resources held")}</Badge>
      <Button variant="outline" size="sm" disabled={proposals.isFetching || !access.canRead} onClick={() => void proposals.refetch()}>{t("Actualizar", "Refresh")}</Button>
    </header>
    {!companyId && <Card><CardContent className="py-6 text-sm text-muted-foreground">{t("Selecciona una empresa autorizada para ver sus propuestas.", "Select an authorized company to view its proposals.")}</CardContent></Card>}
    {companyId && proposals.isLoading && <div className="space-y-3 rounded-xl border p-5" aria-label={t("Cargando propuestas", "Loading proposals")}><div className="h-4 w-40 animate-pulse rounded bg-[#eee7ef]" /><div className="h-20 animate-pulse rounded bg-[#f3eef3]" /><div className="h-20 animate-pulse rounded bg-[#f3eef3]" /></div>}
    {companyId && proposals.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e6b4ac] bg-[#fff8f6] p-4 text-sm text-[#8e352c]"><span>{(proposals.error as Error).message}</span><Button variant="outline" size="sm" onClick={() => proposals.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{t("Reintentar", "Retry")}</Button></div>}
    {companyId && access.canRead && proposals.data && !proposals.isError && <>
      {commitmentFilter && !filtered.length && <p role="status" className="text-sm">{t("Esta propuesta no está disponible para la empresa seleccionada.", "This proposal is not available to the selected company.")} <Link href="/mover/dashboard/jobs" className="underline">{t("Abrir trabajos", "Open jobs")}</Link></p>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-[#6d6075]"><Badge variant="secondary">{actionable.length}</Badge>{t("requieren respuesta", "awaiting response")}<span className="mx-1">·</span>{t("La aceptación no confirma el servicio. Comercial prepara el precio final para el cliente.", "Acceptance does not confirm the service. Commercial prepares the final customer price.")}</div>
      {actionable.length ? actionable.map(proposal => <ProposalCard key={`${companyId}:${proposal.id}`} proposal={proposal} lang={es ? "es" : "en"} locale={locale} canRespond={canRespond} command={commands[proposal.id]} note={notes[proposal.id] || ""} busy={respond.isPending && respond.variables?.proposalId === proposal.id} error={respond.isError && respond.variables?.proposalId === proposal.id ? (respond.error as Error).message : ""} onNote={value => setNotes(current => ({ ...current, [proposal.id]: value }))} onRespond={choice => createCommand(proposal, choice)} onRetry={() => retry(proposal)} />)
        : <Card><CardContent className="py-8 text-center text-sm text-muted-foreground"><Check className="mx-auto mb-2 h-6 w-6 text-[#1e6b50]" />{t("No hay propuestas directas pendientes.", "No direct proposals are awaiting a response.")}</CardContent></Card>}
      {history.length > 0 && <details className="rounded-xl border border-[#d9d0df] bg-white p-4"><summary className="cursor-pointer font-semibold text-[#24152e]">{t("Historial de propuestas directas", "Direct proposal history")} <Badge variant="secondary" className="ml-2">{history.length}</Badge></summary><div className="mt-3 space-y-3">{history.map(proposal => <ProposalCard key={`${companyId}:${proposal.id}`} proposal={proposal} lang={es ? "es" : "en"} locale={locale} canRespond={false} compact />)}</div></details>}
    </>}
  </section>;
}

function ProposalCard({ proposal, lang, locale, canRespond, command, note, busy, error, onNote, onRespond, onRetry, compact = false }: {
  proposal: DirectProposal; lang: "es" | "en"; locale: string; canRespond: boolean; command?: Command;
  note?: string; busy?: boolean; error?: string; compact?: boolean; onNote?: (value: string) => void;
  onRespond?: (choice: "accepted" | "declined") => void; onRetry?: () => void;
}) {
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const q = proposal.packet?.quote || {};
  const format = (value?: string) => {
    if (!value) return "—";
    try { return new Date(value).toLocaleString(locale, { timeZone: proposal.timezone || "UTC", dateStyle: "medium", timeStyle: "short" }); }
    catch { return value; }
  };
  const serviceLabels = [...(proposal.packet?.services || []), ...(proposal.packet?.addOns || []), ...(proposal.packet?.ancillarySelections || [])]
    .map((item: any) => typeof item === "string" ? item : item.name || item.serviceName || item.addOnName || item.id || item.serviceId || item.addOnId).filter(Boolean);
  return <Card className="overflow-hidden border-[#d9d0df] bg-white shadow-sm" data-testid={`card-direct-proposal-${proposal.id}`}><CardContent className={`space-y-4 ${compact ? "p-3" : "p-4 sm:p-5"}`}>
    <p className="text-xs font-semibold">{proposal.method === "bidding" ? t("Selección de licitación · aceptar términos", "Bidding selection · accept terms") : t("Propuesta directa · aceptar términos", "Direct proposal · accept terms")}</p>
    <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{proposal.status === "pending" ? <Clock3 className="mr-1 h-3 w-3" /> : proposal.status === "accepted" ? <Check className="mr-1 h-3 w-3" /> : <X className="mr-1 h-3 w-3" />}{proposal.status}</Badge><span className="text-xs text-[#6d6075]">#{q.quoteNumber || proposal.quoteId}</span></div>
      <p className="mt-2 flex flex-wrap items-center gap-2 text-sm font-medium"><MapPin className="h-4 w-4 shrink-0 text-[#4e2069]" />{q.fromAddress || "—"}<ArrowRight className="h-4 w-4 shrink-0" />{q.toAddress || "—"}</p></div><Badge variant="secondary">v{proposal.version}</Badge></div>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm"><p className="flex items-center gap-2 font-semibold"><Package className="h-4 w-4 text-[#4e2069]" />{t("Inventario", "Inventory")}</p>{proposal.packet?.inventory?.length ? <ul className="mt-1 space-y-1">{proposal.packet.inventory.map((item, index) => <li key={`${item.itemName}-${index}`}>{item.itemName} × {item.quantity}</li>)}</ul> : <p className="mt-1 text-muted-foreground">—</p>}<p className="mt-2 text-xs text-muted-foreground">{q.requiredCrewCount ? `${q.requiredCrewCount} ${t("personas requeridas", "crew required")}` : ""}</p></div>
      <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm"><p className="font-semibold">{t("Rango preliminar (no final)", "Preliminary range (not final)")}</p><p className="mt-1">{proposal.packet?.preliminaryRange ? `${formatQuantity(proposal.packet.preliminaryRange.low, locale)} – ${formatQuantity(proposal.packet.preliminaryRange.high, locale)} ${proposal.packet.preliminaryRange.currency || ""}` : "—"}</p><p className="mt-2 font-semibold">{t("Servicios y adicionales", "Services & add-ons")}</p><p className="mt-1">{serviceLabels.join(" · ") || "—"}</p></div>
      <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm"><p className="font-semibold">{t("Términos de la propuesta", "Proposal terms")}</p><p className="mt-1 whitespace-pre-wrap">{proposal.terms || "—"}</p><p className="mt-2 font-semibold">{t("Compensación al socio", "Partner compensation")}</p><p>{proposal.compensation == null ? "—" : `${formatAmount(proposal.compensation, locale)} ${proposal.currency || ""}`}</p></div>
      <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm"><p className="flex items-center gap-2 font-semibold"><Clock3 className="h-4 w-4 text-[#4e2069]" />{t("Ventana propuesta", "Proposed window")}</p><p className="mt-1">{format(proposal.startsAt)} — {format(proposal.endsAt)}</p><p className="text-xs text-muted-foreground">{proposal.timezone || "UTC"}</p><p className="mt-2 text-xs">{t("Vigencia", "Expires")}: {format(proposal.validUntil)}</p><p className="mt-1 text-xs text-muted-foreground">{t("Evidencia", "Evidence")}: {proposal.validityEvidence || "—"}</p></div>
    </div>
    {proposal.issue && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><AlertCircle className="mr-2 inline h-4 w-4" />{t("No es posible responder por ahora", "A response is not available right now")}: {sourcingLabel(proposal.issue, lang)}</div>}
    {proposal.respondedAt && <div className="rounded-lg border border-[#c8dfd1] bg-[#f1f8f3] p-3 text-sm text-[#355b43]"><p className="font-semibold">{t("Tu evidencia de respuesta", "Your response evidence")}</p><p>{proposal.status} · {format(proposal.respondedAt)}</p><p>{proposal.responseNote || t("Sin nota", "No note")}</p></div>}
    {!compact && <PartnerCapacityAssessment companyId={proposal.moverProfileId} scope={proposal.id} es={lang === "es"} quoteId={proposal.quoteId}
      lockedWindow lockedMethod={proposal.method === "bidding" ? "bidding" : "directAllocation"} suppliedAssessment={proposal.capacity || null}
      initialWindow={{ startsAt: proposal.startsAt && proposal.timezone ? utcToWallClockInput(proposal.startsAt, proposal.timezone) : "", endsAt: proposal.endsAt && proposal.timezone ? utcToWallClockInput(proposal.endsAt, proposal.timezone) : "", timezone: proposal.timezone }} />}
    {proposal.status === "pending" && canRespond && !compact && <div className="space-y-3 border-t border-[#e8e1e9] pt-3">
      <label className="block text-xs font-semibold text-[#6d6075]">{t("Nota opcional para el registro", "Optional note for the record")}
        <Textarea className="mt-1.5" maxLength={2000} disabled={!!command || busy} value={note || ""} onChange={event => onNote?.(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">{command ? <Button variant="outline" disabled={busy || !!proposal.issue && !proposal.issue.startsWith("capacity_")} onClick={onRetry}>{busy ? t("Enviando…", "Sending…") : t(`Reintentar respuesta: ${command.choice === "accepted" ? "aceptar" : "rechazar"}`, `Retry response: ${command.choice}`)}<RefreshCw className="ml-2 h-4 w-4" /></Button> : <>
        <Button disabled={busy || !!proposal.issue} onClick={() => onRespond?.("accepted")}><Check className="mr-2 h-4 w-4" />{t("Aceptar términos", "Accept terms")}</Button>
        <Button variant="outline" disabled={busy || !!proposal.issue && !proposal.issue.startsWith("capacity_")} onClick={() => onRespond?.("declined")}><X className="mr-2 h-4 w-4" />{t("Rechazar propuesta", "Decline proposal")}</Button>
      </>}</div>
      {error && <p role="alert" className="rounded-lg border border-[#e6b4ac] bg-[#fff8f6] p-3 text-sm text-[#8e352c]">{error} {command ? t("Se conserva la misma clave y respuesta para un reintento exacto.", "The same key and response are retained for an exact retry.") : t("Actualiza y revisa la propuesta antes de responder.", "Refresh and review the proposal before responding.")}</p>}
      {!canRespond && <p className="text-xs text-muted-foreground">{t("Acceso de solo lectura.", "Read-only access.")}</p>}
    </div>}
    {proposal.packet?.details && Object.values(proposal.packet.details).some(Boolean) && <details className="text-xs text-[#6d6075]"><summary className="cursor-pointer font-semibold">{t("Detalles de alcance", "Scope details")}</summary><p className="mt-2 whitespace-pre-wrap">{Object.entries(proposal.packet.details).filter(([, value]) => value).map(([key, value]) => `${key}: ${String(value)}`).join(" · ")}</p></details>}
    <p className="text-xs text-[#6d6075]">{t("Esta aceptación no bloquea capacidad y no genera pago, reserva ni asignación.", "Acceptance does not hold capacity or generate payment, booking, or assignment.")}</p>
  </CardContent></Card>;
}
