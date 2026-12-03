import { PlatformSelect } from "@/components/ui/platform-select";
import { formatQuantity, formatAmount } from "@shared/numberPresentation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { utcToWallClockInput, wallClockToUTC } from "@shared/timezone";
import { sourcingLabel } from "@shared/sourcing";
import { AlertCircle, ArrowRight, Clock3, MapPin, Package, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { QuoteBiddingPanel } from "./QuoteBiddingPanel";
import { PartnerCapacityAssessment } from "@/components/mover/PartnerCapacityAssessment";
import { RequestedScheduleContext } from "./RequestedScheduleContext";
import { SourcingRouteChoice, type RouteChoiceSummary } from "./SourcingRouteChoice";
import type RequestedSchedule from "@shared/requestedSchedule";
import { formatAppointment } from "@shared/cityTime";
import { ManualSourcingPanel } from "./ManualSourcingPanel";
import { OperationsVehicleSelection } from "@/components/dispatch/OperationsVehicleSelection";

type Lang = "es" | "en";
type Commitment = {
  method?: string;
  id: string; quoteId: string; moverProfileId: string; status: string; version: number;
  packet?: { partner?: { companyName?: string; isInternal?: boolean }; quote?: Record<string, any>; inventory?: Array<{ itemName: string; quantity: number }>; services?: unknown[]; addOns?: unknown[]; details?: Record<string, unknown>; ancillarySelections?: unknown[]; preliminaryRange?: { low?: string; high?: string; currency?: string; preliminary?: boolean } };
  terms?: string; compensation?: string; currency?: string; startsAt?: string; endsAt?: string; timezone?: string;
  validUntil?: string; validityEvidence?: string; responseNote?: string; respondedAt?: string; respondedBy?: string;
  confirmation?: { confirmedAt?: string; actorId?: string; authorityBasis?: string; companyId?: string; note?: string } | null;
};
type Summary = RouteChoiceSummary & {
  availability?: "setup_required";
  requestedSchedule?: RequestedSchedule | null;
  finalAppointment?: { instant: string; timezone: string | null } | null;
  canConfirmInternal?: boolean;
  customerPrice?: { amount: string; currency: string } | null;
  readiness?: string[];
  activeRoundId?: string | null;
  enabled: boolean; required: boolean; version: number; reviewVersion: number; commercialVersion: number;
  editable: boolean; current: Commitment | null; issue: string | null; holdsEnabled: false;
  resourceReadiness: string; state: string; history: Commitment[];
  fulfillment?: { serviceId: string; offerRevisionId: string; startsAt?: string; timezone?: string } | null;
  fulfillmentBlocker?: string | null;
};
type Partner = { id: string; companyName: string; isInternal: boolean; operatingTimezone?: string | null; eligibleDirectAllocation?: boolean };
type VehicleSelection = { version: number; selection: { vehicleIds: string[]; moverProfileId: string; startsAt: string; endsAt: string; jobKey: string; actorId: string; at: string } | null; canSelect: boolean };
const text = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;
const localStamp = (value?: string, timezone?: string, locale = "en-US") => {
  if (!value) return "—";
  try { return new Date(value).toLocaleString(locale, { timeZone: timezone || "UTC", dateStyle: "medium", timeStyle: "short" }); }
  catch { return new Date(value).toLocaleString(locale); }
};
const initialsKey = () => crypto.randomUUID();
const readDraft = (quoteId: string) => {
  try { return JSON.parse(sessionStorage.getItem(`sourcing-proposal-draft:${quoteId}`) || "{}"); }
  catch { return {}; }
};

export function QuoteSourcingPanel({ quoteId, lang, editable = true, serviceId }: { quoteId: string; lang: Lang; editable?: boolean; serviceId?: string }) {
  const qc = useQueryClient();
  const [assignmentEditsPending, setAssignmentEditsPending] = useState(false);
  const summary = useQuery<Summary>({
    queryKey: ["/api/admin/quotes", quoteId, "sourcing"],
    refetchOnMount: "always", refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const r = await fetch(`/api/admin/quotes/${quoteId}/sourcing`, { credentials: "include", signal });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.message ||
        (lang === "es" ? "No se pudo verificar la asignación." : "Allocation could not be verified."));
      return r.json();
    },
  });
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["/api/admin/quotes", quoteId, "sourcing"] }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/sourcing`] }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/manual-sourcing`] }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
  ]);
  if (summary.isError) return <div role="alert">{summary.error.message}
    <Button variant="outline" onClick={() => void summary.refetch()}>{text(lang, "Reintentar", "Retry")}</Button></div>;
  if (!summary.data) return <p role="status">{text(lang, "Verificando métodos…", "Checking methods…")}</p>;
  const data = summary.data;
  if (serviceId) return <div className="space-y-4" data-testid="service-fulfillment">
    <p className="rounded-lg border p-3 text-sm">{text(lang, "Método comercial original", "Original commercial method")}: {data.route || "—"}. {text(lang, "Solo lectura; la asignación operativa no cambia el acuerdo original.", "Read only; operational assignment does not change the original agreement.")}</p>
    {data.fulfillmentBlocker && <p role="status" className="rounded-lg border border-amber-300 p-3 text-sm">{data.fulfillmentBlocker}</p>}
    {data.fulfillment && data.fulfillment.serviceId !== serviceId
      ? <p role="alert">{text(lang, "La asignación corresponde a otro servicio. Actualiza antes de continuar.", "Assignment belongs to another service. Refresh before continuing.")}</p>
      : <MoverSourcingPanel key={`${serviceId}:${quoteId}`} quoteId={quoteId} lang={lang} editable={editable} serviceContext />}
  </div>;
  // Older read-only fixtures omitted route; current responses explicitly use null.
  const route = data.route === undefined ? (data.current?.method === "bidding" ? "bidding" : "direct") : data.route;
  return <div className="space-y-4" data-testid="quote-assignment">
    {data.route !== undefined && <SourcingRouteChoice key={quoteId} quoteId={quoteId} data={data}
      editable={editable && data.editable} lang={lang} refresh={refresh} onPendingChange={setAssignmentEditsPending} />}
    {!route && <p role="status">{text(lang, "Elige y confirma un método para continuar con la asignación.", "Choose and confirm a method to continue allocation.")}</p>}
    {route === "manual" && <>
      <ManualSourcingPanel key={quoteId} quoteId={quoteId} lang={lang} editable={editable} assignmentEditsPending={assignmentEditsPending} />
    </>}
    {(route === "direct" || route === "bidding" || !!data.fulfillment) &&
      <MoverSourcingPanel key={quoteId} quoteId={quoteId} lang={lang} editable={editable} />}
  </div>;
}
function MoverSourcingPanel({ quoteId, lang, editable = true, historyOnly = false, serviceContext = false }: { quoteId: string; lang: Lang; editable?: boolean; historyOnly?: boolean; serviceContext?: boolean }) {
  const qc = useQueryClient();
  const locale = lang === "es" ? "es-MX" : "en-US";
  const tr = (es: string, en: string) => text(lang, es, en);
  const [savedDraft] = useState(() => readDraft(quoteId));
  const [draftFulfillmentKey, setDraftFulfillmentKey] = useState(savedDraft.fulfillmentKey || "");
  const [partnerId, setPartnerId] = useState(savedDraft.partnerId || "");
  const [reason, setReason] = useState(savedDraft.reason || "");
  const [terms, setTerms] = useState(savedDraft.terms || "");
  const [compensation, setCompensation] = useState(savedDraft.compensation || "");
  const [currency, setCurrency] = useState(savedDraft.currency || "MXN");
  const [startsAt, setStartsAt] = useState(savedDraft.startsAt || "");
  const [endsAt, setEndsAt] = useState(savedDraft.endsAt || "");
  const [timezone, setTimezone] = useState(savedDraft.timezone || "");
  const [validUntil, setValidUntil] = useState(savedDraft.validUntil || "");
  const [validityEvidence, setValidityEvidence] = useState(savedDraft.validityEvidence || "");
  const [timeError, setTimeError] = useState("");
  const [selectKey, setSelectKey] = useState(savedDraft.selectKey || "");
  const [cancelKey, setCancelKey] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [pendingSelection, setPendingSelection] = useState<Record<string, unknown> | null>(savedDraft.pendingSelection || null);
  const [vehicleCommandPending, setVehicleCommandPending] = useState(false);
  const [pendingCancel, setPendingCancel] = useState<Record<string, unknown> | null>(null);
  const [confirmNote, setConfirmNote] = useState("");
  const [confirmAcknowledged, setConfirmAcknowledged] = useState(false);
  const [confirmKey, setConfirmKey] = useState("");
  const [pendingConfirmation, setPendingConfirmation] = useState<Record<string, unknown> | null>(null);
  const [assessmentGate, setAssessmentGate] = useState<{ state: string; windowKey: string }>({ state: "missing", windowKey: "" });
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);
  const seededFulfillment = useRef("");
  useEffect(() => {
    if (historyOnly) return;
    try { sessionStorage.setItem(`sourcing-proposal-draft:${quoteId}`, JSON.stringify({
      partnerId, reason, terms, compensation, currency, startsAt, endsAt, timezone, validUntil, validityEvidence, selectKey, pendingSelection,
      fulfillmentKey: draftFulfillmentKey,
    })); } catch { /* In-memory edits and exact retry remain available. */ }
  }, [quoteId, historyOnly, partnerId, reason, terms, compensation, currency, startsAt, endsAt, timezone, validUntil, validityEvidence, selectKey, pendingSelection, draftFulfillmentKey]);
  const summaryKey = ["/api/admin/quotes", quoteId, "sourcing"];
  const summary = useQuery({
    queryKey: summaryKey,
    enabled: !!quoteId,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/sourcing`, { credentials: "include", signal });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || "Could not load partner sourcing");
      return response.json() as Promise<Summary>;
    },
  });
  const partners = useQuery({
    queryKey: ["/api/admin/quotes", quoteId, "sourcing", "partners"],
     enabled: !!quoteId && summary.isSuccess && summary.data.availability !== "setup_required" &&
      (summary.data.route === "direct" || summary.data.route === undefined || !!summary.data.fulfillment),
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/sourcing/partners`, { credentials: "include", signal });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || "Could not load partners");
      const data = await response.json();
       const allPartners = data.partners as Partner[];
       return { partners: allPartners.filter(partner => partner.eligibleDirectAllocation === true), allPartners };
    },
  });
  const selectedPartner = partners.data?.partners.find(partner => partner.id === partnerId);
  const vehicleSelectionQuery = useQuery<VehicleSelection>({
    queryKey: ["/api/admin/dispatch/quotes", quoteId, "vehicle-selection", partnerId],
    enabled: !!partnerId,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/dispatch/quotes/${encodeURIComponent(quoteId)}/vehicle-selection?companyId=${encodeURIComponent(partnerId)}`, { credentials: "include", signal });
      if (!response.ok) throw Object.assign(new Error((await response.json().catch(() => null))?.message || tr("No se pudo cargar la selección de unidades.", "Could not load the vehicle selection.")), { status: response.status });
      return response.json();
    },
  });
  useEffect(() => {
    if (partners.isSuccess && partnerId && !selectedPartner && !pendingSelection) {
      setPartnerId(""); setSelectKey("");
    }
    // An uncertain command retains its exact payload/key even if eligibility
    // changes. Only a definitive response may retire that retry evidence.
  }, [partners.isSuccess, partnerId, selectedPartner, pendingSelection]);
  useEffect(() => { setVehicleIds([]); }, [partnerId]);
  const assessmentPartnerId = selectedPartner?.id || summary.data?.current?.moverProfileId;
  const assessmentPartnerName = selectedPartner?.companyName || summary.data?.current?.packet?.partner?.companyName;
  const assessmentTimezone = timezone || selectedPartner?.operatingTimezone || summary.data?.current?.timezone || "";
  const assessmentStart = selectedPartner ? startsAt : summary.data?.current?.startsAt && assessmentTimezone ? utcToWallClockInput(summary.data.current.startsAt, assessmentTimezone) : "";
  const assessmentEnd = selectedPartner ? endsAt : summary.data?.current?.endsAt && assessmentTimezone ? utcToWallClockInput(summary.data.current.endsAt, assessmentTimezone) : "";
  const assessmentWindowKey = [assessmentPartnerId || "", assessmentStart, assessmentEnd, assessmentTimezone].join("|");
  const receiveAssessment = useCallback((result: { state: string; windowKey: string }) => {
    setAssessmentGate(result);
  }, []);
  useEffect(() => {
    if (summary.data?.route === "manual" && summary.data?.fulfillment?.startsAt && summary.data.fulfillment.timezone) {
      const fulfillment = summary.data.fulfillment;
      const seedKey = [quoteId, fulfillment.serviceId, fulfillment.offerRevisionId, fulfillment.startsAt, fulfillment.timezone].join("|");
      if (seededFulfillment.current !== seedKey) {
        seededFulfillment.current = seedKey;
        if (pendingSelection) return; // Never rebase an uncertain command.
        if (draftFulfillmentKey !== seedKey) {
          setPartnerId(""); setReason(""); setTerms(""); setCompensation("");
          setEndsAt(""); setValidUntil(""); setValidityEvidence(""); setSelectKey("");
          setDraftFulfillmentKey(seedKey);
        }
        setStartsAt(utcToWallClockInput(fulfillment.startsAt, fulfillment.timezone));
        setTimezone(fulfillment.timezone || "");
      }
      return;
    }
    if (selectedPartner?.operatingTimezone) setTimezone(selectedPartner.operatingTimezone);
  }, [quoteId, summary.data?.route, summary.data?.fulfillment?.serviceId, summary.data?.fulfillment?.offerRevisionId, summary.data?.fulfillment?.startsAt, summary.data?.fulfillment?.timezone, selectedPartner?.id, selectedPartner?.operatingTimezone, draftFulfillmentKey, pendingSelection]);
  useEffect(() => {
    // An acknowledgment belongs to one exact pending packet, never its replacement.
    setConfirmNote(""); setConfirmAcknowledged(false); setConfirmKey(""); setPendingConfirmation(null);
  }, [quoteId, editable, summary.data?.canConfirmInternal, summary.data?.current?.id, summary.data?.current?.version]);
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: summaryKey }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/sourcing`] }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/sourcing/bidding`] }),
    qc.invalidateQueries({ queryKey: ["/api/admin/quotes", quoteId, "sourcing", "bidding"] }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/commercial`] }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
    qc.invalidateQueries({ predicate: query => typeof query.queryKey[0] === "string" && query.queryKey[0].startsWith("/api/admin/services") }),
    qc.invalidateQueries({ queryKey: [`/api/admin/dispatch/quotes/${quoteId}/detail`] }),
  ]);
  const request = async (url: string, body: Record<string, unknown>) => {
    const response = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) throw Object.assign(new Error((await response.json().catch(() => null))?.message || "Request failed"), { status: response.status });
    return response.json();
  };
  const select = useMutation({
    mutationFn: (body: Record<string, unknown>) => request(`/api/admin/quotes/${quoteId}/sourcing/select`, body),
    onSuccess: () => { setSelectKey(""); setPendingSelection(null); refresh(); },
    onError: (error: Error & { status?: number }) => {
      if (error.status && error.status >= 400 && error.status < 500 && error.status !== 408) {
        setSelectKey(""); setPendingSelection(null);
        if (error.status === 409) refresh();
      }
    },
  });
  const cancel = useMutation({
    mutationFn: (body: Record<string, unknown>) => request(`/api/admin/quotes/${quoteId}/sourcing/cancel`, body),
    onSuccess: () => { setCancelKey(""); setPendingCancel(null); setCancelReason(""); refresh(); },
    onError: (error: Error & { status?: number }) => {
      if (error.status && error.status >= 400 && error.status < 500 && error.status !== 408) {
        setCancelKey(""); setPendingCancel(null);
        if (error.status === 409) refresh();
      }
    },
  });
  const confirmInternal = useMutation({
    mutationFn: (body: Record<string, unknown>) => request(`/api/admin/quotes/${quoteId}/sourcing/confirm-internal`, body),
    onSuccess: () => { setConfirmKey(""); setPendingConfirmation(null); setConfirmNote(""); setConfirmAcknowledged(false); void refresh(); },
    onError: (error: Error & { status?: number }) => {
      if (error.status && error.status < 500 && error.status !== 408) { setConfirmKey(""); setPendingConfirmation(null); setConfirmAcknowledged(false); void refresh(); }
    },
  });
  const canSelect = !summary.isError && editable && summary.data?.editable && summary.data.enabled && summary.data.holdsEnabled === false &&
    !summary.data.activeRoundId && summary.data.current?.status !== "accepted" && summary.data.current?.status !== "pending";
  const selectedWindow = (() => {
    try {
      if (!startsAt || !endsAt || !timezone) return null;
      return { startsAt: wallClockToUTC(startsAt, timezone).toISOString(), endsAt: wallClockToUTC(endsAt, timezone).toISOString() };
    } catch { return null; }
  })();
  const savedVehicleSelection = vehicleSelectionQuery.data?.selection?.moverProfileId === partnerId ? vehicleSelectionQuery.data?.selection : null;
  const idsMatch = savedVehicleSelection && [...savedVehicleSelection.vehicleIds].sort().join("|") === [...vehicleIds].sort().join("|");
  const selectionMatches = !!selectedPartner && !!vehicleSelectionQuery.data && !!savedVehicleSelection && !!selectedWindow &&
    vehicleSelectionQuery.data.canSelect !== undefined && savedVehicleSelection.moverProfileId === selectedPartner.id && !!idsMatch &&
    savedVehicleSelection.startsAt === selectedWindow.startsAt && savedVehicleSelection.endsAt === selectedWindow.endsAt;
  const loadSavedVehicleSelection = () => {
    if (!selectedPartner || !savedVehicleSelection || savedVehicleSelection.moverProfileId !== selectedPartner.id) return;
    const partnerTimezone = selectedPartner.operatingTimezone || timezone;
    setVehicleIds([...savedVehicleSelection.vehicleIds]);
    setTimezone(partnerTimezone);
    setStartsAt(utcToWallClockInput(savedVehicleSelection.startsAt, partnerTimezone));
    setEndsAt(utcToWallClockInput(savedVehicleSelection.endsAt, partnerTimezone));
  };
  const formReady = !!pendingSelection || (!!selectedPartner && selectionMatches && vehicleIds.length > 0 && !!reason.trim() && !!terms.trim() && !!compensation && !!currency.trim() &&
    !!startsAt && !!endsAt && !!timezone.trim() && !!validUntil && !!validityEvidence.trim());
  const panelTitle = summary.data?.current?.method === "bidding"
    ? tr("Aceptación del socio seleccionado", "Selected partner acceptance")
    : tr("Asignación", "Allocation");
  const issueLabel = (issue?: string | null) => issue ? sourcingLabel(issue, lang) : "";
  const legacyRoute = !!summary.data && summary.data.route === undefined;
  const route = legacyRoute ? (summary.data?.current?.method === "bidding" ? "bidding" : "direct") : summary.data?.route;
  const hasFulfillment = !!summary.data?.fulfillment?.serviceId && !!summary.data?.fulfillment?.offerRevisionId;
  const directControlsAvailable = !historyOnly && (route === "direct" || (route === "manual" && hasFulfillment && !!summary.data?.editable));
  const assessmentReady = assessmentGate.state === "ready" && assessmentGate.windowKey === assessmentWindowKey;
  const packet = summary.data?.current?.packet;
  const history = summary.data?.history || [];
  const submitInternalConfirmation = () => {
    const data = summary.data, current = data?.current;
    if (!data || !current || !confirmNote.trim() || !confirmAcknowledged) return;
    if (pendingConfirmation) { confirmInternal.mutate(pendingConfirmation); return; }
    const key = confirmKey || initialsKey();
    if (!confirmKey) setConfirmKey(key);
    const body = { key, expectedVersion: data.version, expectedReviewVersion: data.reviewVersion,
      expectedCommercialVersion: data.commercialVersion, commitmentId: current.id, note: confirmNote.trim() };
    setPendingConfirmation(body);
    confirmInternal.mutate(body);
  };
  const submitSelection = () => {
    if (pendingSelection) { select.mutate(pendingSelection); return; }
    if (!summary.data || !selectedPartner || !formReady) return;
    let start: string, end: string, valid: string;
    try {
      start = wallClockToUTC(startsAt, timezone).toISOString();
      end = wallClockToUTC(endsAt, timezone).toISOString();
      valid = wallClockToUTC(validUntil, timezone).toISOString();
    } catch {
      setTimeError(tr("Verifica las horas locales y la zona horaria IANA.", "Check the local times and IANA timezone."));
      return;
    }
    setTimeError("");
    const key = selectKey || initialsKey();
    const body = {
      key, expectedVersion: summary.data.version,
      expectedReviewVersion: summary.data.reviewVersion, expectedCommercialVersion: summary.data.commercialVersion,
      moverProfileId: partnerId, reason: reason.trim(), terms: terms.trim(), compensation: compensation.trim(),
      currency: currency.trim().toUpperCase(), startsAt: start, endsAt: end, timezone,
      validUntil: valid, validityEvidence: validityEvidence.trim(), vehicleIds: [...vehicleIds],
      ...(hasFulfillment ? { fulfillment: {
        serviceId: summary.data.fulfillment!.serviceId,
        offerRevisionId: summary.data.fulfillment!.offerRevisionId,
      } } : {}),
    };
    if (!selectKey) setSelectKey(key);
    setPendingSelection(body);
    select.mutate(body);
  };
  const submitCancel = () => {
    if (pendingCancel) { cancel.mutate(pendingCancel); return; }
    const data = summary.data, current = data?.current;
    if (!data || !current || !cancelReason.trim()) return;
    const key = cancelKey || initialsKey();
    if (!cancelKey) setCancelKey(key);
    const body = { key, expectedVersion: data.version, expectedReviewVersion: data.reviewVersion,
      expectedCommercialVersion: data.commercialVersion, commitmentId: current.id, reason: cancelReason.trim() };
    setPendingCancel(body); cancel.mutate(body);
  };
  const proposalCanCancel = summary.data?.current?.status === "pending";
  const packetServices = (packet?.services || []).map((item: any) => item.name || item.serviceName || item.serviceId || item.id).filter(Boolean);
  const packetAddOns = (packet?.addOns || []).map((item: any) => item.name || item.addOnName || item.addOnId || item.id).filter(Boolean);

  if (summary.data?.availability === "setup_required") return <section aria-label={panelTitle} data-testid={`quote-sourcing-${quoteId}`}>
    <div role="status" className="space-y-3 rounded-xl border border-[#d9d0df] bg-[#fbf9fb] p-5 text-sm text-[#4e2069]">
      <h2 className="font-semibold">{tr("Configuración de socios pendiente", "Partner sourcing setup required")}</h2>
      <p>{tr("No se puede verificar la selección de socio ni su historial hasta completar la configuración. Pide al responsable de lanzamiento verificar las migraciones de sourcing y la participación del Mover en Operaciones → Movers; vuelve a intentar aquí. No se modificó la cotización.",
        "Partner selection and history cannot be verified until setup is complete. Ask the release administrator to verify sourcing migrations and Mover participation in Operations → Movers, then retry here. No quote changes were made.")}</p>
      <Button variant="outline" size="sm" onClick={() => summary.refetch()}>{tr("Reintentar", "Retry")}</Button>
    </div>
  </section>;
  return <section className="min-w-0 space-y-4 break-words" aria-label={panelTitle} data-testid={`quote-sourcing-${quoteId}`}>
    <header className="flex flex-wrap items-start justify-between gap-3 border-l-4 border-[#ff6c00] pl-4">
      <div><p className="text-[11px] font-bold uppercase tracking-[.18em] text-[#ff6c00]">{tr("Despacho · selección de socio", "Dispatch · partner selection")}</p>
        <h2 className="mt-1 text-xl font-semibold text-[#24152e]">{panelTitle}</h2>
        <p className="mt-1 max-w-3xl text-sm text-[#6d6075]">{tr("Una aceptación a nivel de socio no reserva recursos ni crea pago, reserva o asignación. No se envía correo.", "Partner-level acceptance reserves no resources and creates no payment, booking, or assignment. No email is sent.")}</p>
      </div>
      <Badge variant="outline" className="border-[#d9d0df]">{tr("Sin retenciones", "No holds")}</Badge>
    </header>
    {(route === "direct" || serviceContext && hasFulfillment) && !historyOnly &&
      !["accepted", "pending"].includes(summary.data?.current?.status || "") && partners.data &&
      <OperationsVehicleSelection quoteId={quoteId} partners={partners.data.partners} lang={lang} enabled={editable}
        companyId={partnerId} onCompanyChange={setPartnerId} onPendingChange={setVehicleCommandPending}
        initialAppointment={serviceContext ? summary.data?.fulfillment : undefined} />}
    {assessmentPartnerId && (route !== "manual" || hasFulfillment) && <PartnerCapacityAssessment
      companyId={assessmentPartnerId}
      companyName={assessmentPartnerName}
      scope={`quote:${quoteId}`}
      es={lang === "es"}
      quoteId={quoteId}
      initialWindow={{ startsAt: assessmentStart, endsAt: assessmentEnd, timezone: assessmentTimezone }}
      lockedWindow
       onAssessment={receiveAssessment}
    />}
    {selectedPartner && <section className="space-y-3 rounded-xl border border-[#d9d0df] bg-[#fffdfa] p-4" aria-label={tr("Unidades exactas del servicio", "Exact service vehicles")}>
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-[#24152e]">{tr("Unidades exactas del servicio", "Exact service vehicles")}</h3><p className="mt-1 text-xs text-[#6d6075]">{tr("Solo se usarán las unidades validadas por Operaciones. Cargar esta selección no crea una reserva.", "Only Operations-validated units can be used. Loading this selection does not create a reservation.")}</p></div>
        {vehicleSelectionQuery.isFetching && <Badge variant="outline">{tr("Actualizando…", "Refreshing…")}</Badge>}
      </div>
      {vehicleSelectionQuery.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900"><span>{(vehicleSelectionQuery.error as Error).message}</span><Button size="sm" variant="outline" onClick={() => void vehicleSelectionQuery.refetch()}>{tr("Reintentar", "Retry")}</Button></div>}
      {vehicleSelectionQuery.data?.selection && <div className="rounded-md border border-[#e7d9c7] bg-[#fffaf4] p-3 text-sm"><p className="font-semibold">{tr("Selección guardada", "Saved selection")} · v{vehicleSelectionQuery.data.version}</p><p className="mt-1 font-mono text-xs">{vehicleSelectionQuery.data.selection.vehicleIds.join(" · ")}</p><p className="mt-1 text-xs text-[#6d6075]">{localStamp(vehicleSelectionQuery.data.selection.startsAt, assessmentTimezone, locale)} – {localStamp(vehicleSelectionQuery.data.selection.endsAt, assessmentTimezone, locale)}</p></div>}
      {vehicleSelectionQuery.data?.selection && !selectionMatches && <p role="status" className="text-sm text-amber-900">{tr("La selección visible no coincide con las unidades o el intervalo seleccionados. Operaciones debe volver a validar.", "The saved selection does not match the selected units or service interval. Operations must validate again.")}</p>}
      {!vehicleSelectionQuery.data?.selection && vehicleSelectionQuery.data && <p role="status" className="text-sm text-amber-900">{tr("Aún no hay unidades validadas por Operaciones.", "Operations has not validated units yet.")}</p>}
      {vehicleSelectionQuery.data?.selection && <Button size="sm" variant="outline" onClick={loadSavedVehicleSelection}>{tr("Cargar selección de Operaciones", "Load Operations selection")}</Button>}
    </section>}
    {summary.isLoading && <div className="space-y-3 rounded-xl border border-[#d9d0df] bg-white p-5" aria-label={tr("Cargando asignación", "Loading sourcing")}><div className="h-4 w-40 animate-pulse rounded bg-[#eee7ef]" /><div className="h-3 w-full animate-pulse rounded bg-[#f3eef3]" /><div className="h-20 animate-pulse rounded-lg bg-[#f7f1f8]" /></div>}
    {summary.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e6b4ac] bg-[#fff8f6] p-4 text-sm text-[#8e352c]"><span>{(summary.error as Error).message}</span><Button variant="outline" size="sm" onClick={() => summary.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{tr("Reintentar", "Retry")}</Button></div>}
    {summary.data && !summary.isError && <>
      <RequestedScheduleContext schedule={summary.data.requestedSchedule} lang={lang} />
      <p className="rounded-lg border border-[#d9d0df] p-3 text-sm" data-testid="sourcing-final-appointment">
        {tr("Cita final guardada", "Saved final appointment")}: {summary.data.finalAppointment
          ? formatAppointment(summary.data.finalAppointment.instant, { timezone: summary.data.finalAppointment.timezone }, lang)
          : tr("Desconocida; se acuerda en Precio y fecha.", "Unknown; agree it in Price and date.")}
        <span className="mt-1 block text-xs text-[#6d6075]">{tr("Es distinta del intervalo propuesto al Mover y de la solicitud original. Su vigencia se revisa en Precio y fecha.", "Separate from the proposed Mover interval and original request. Review its current validity in Price and date.")}</span>
      </p>
      {!serviceContext && route === "bidding" && <QuoteBiddingPanel key={quoteId} quoteId={quoteId} lang={lang} editable={editable && !historyOnly} historyOnly={historyOnly} />}
      {!serviceContext && route === "direct" && <QuoteBiddingPanel key={`history:${quoteId}`} quoteId={quoteId} lang={lang} editable={false} historyOnly />}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-[#d9d0df] bg-[#fbf9fb] p-3"><p className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{tr("Estado", "State")}</p><p className="mt-1 font-semibold text-[#24152e]">{sourcingLabel(summary.data.state, lang)}</p></div>
        <div className="rounded-lg border border-[#d9d0df] bg-[#fbf9fb] p-3"><p className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{tr("Versión de selección", "Selection version")}</p><p className="mt-1 font-mono text-sm">v{summary.data.version} · rev {summary.data.reviewVersion}</p></div>
        <div className="rounded-lg border border-[#d9d0df] bg-[#fbf9fb] p-3"><p className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{tr("Recursos", "Resources")}</p><p className="mt-1 flex items-center gap-2 text-sm"><ShieldCheck className="h-4 w-4 text-[#8e5a21]" />{summary.data.resourceReadiness === "confirmed" ? tr("Reservas confirmadas", "Confirmed reservations") : summary.data.resourceReadiness === "pending_operations" ? tr("Pendiente de Operaciones", "Pending Operations") : tr("No reservados", "Not reserved")}</p></div>
      </div>
      {summary.data.issue && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><AlertCircle className="mr-2 inline h-4 w-4" />{tr("Revisión necesaria", "Review needed")}: {issueLabel(summary.data.issue)}</div>}
      {summary.data.current && <Card className="overflow-hidden border-[#d9d0df] bg-white shadow-sm">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[11px] font-bold uppercase tracking-[.15em] text-[#6d6075]">{tr("Selección vigente", "Current selection")}</p><h3 className="mt-1 text-lg font-semibold text-[#24152e]">{packet?.partner?.companyName} · {sourcingLabel(summary.data.current.status, lang)}</h3><p className="text-xs text-[#6d6075]">#{packet?.quote?.quoteNumber || summary.data.current.quoteId}</p></div><Badge variant="outline">v{summary.data.current.version}</Badge></div>
          <PacketView commitment={summary.data.current} lang={lang} locale={locale} />
          {summary.data.current.respondedAt && <div className="rounded-lg border border-[#c8dfd1] bg-[#f1f8f3] p-3 text-sm text-[#355b43]"><p className="font-semibold">{summary.data.current.confirmation ? tr("Evidencia de confirmación administrativa", "Administrator confirmation evidence") : tr("Evidencia de respuesta del socio", "Partner response evidence")}</p><p className="mt-1">{summary.data.current.status} · {localStamp(summary.data.current.respondedAt, summary.data.current.timezone, locale)}</p><p>{summary.data.current.responseNote || tr("Sin nota", "No note")} {summary.data.current.respondedBy ? `· ${summary.data.current.respondedBy}` : ""}</p></div>}
          {summary.data.current.status === "pending" && <div className="rounded-lg border border-[#ead8bf] bg-[#fffaf1] p-3 text-sm text-[#745321]"><p className="font-semibold">{tr("Pendiente de respuesta del socio", "Awaiting partner response")}</p><p>{serviceContext
            ? summary.data.current.packet?.partner?.isInternal
              ? tr("El personal con autoridad de confirmación interna debe revisar estos términos exactos. Editar preparación no concede esa autoridad.", "Staff with internal-confirmation authority must review these exact terms. Preparation editing does not confer that authority.")
              : tr("El Mover debe responder desde su propia empresa. Ningún empleado puede aceptar por él; después se asignan los recursos abajo.", "The Mover must respond from its own company. Staff cannot accept on its behalf; then assign resources below.")
            : tr("Siguiente paso: el socio responde; después Comercial prepara el precio final para el cliente.", "Next: the partner responds; Commercial then prepares the final customer price.")}</p></div>}
          {summary.data.current.status === "accepted" && <div className="rounded-lg border border-[#c8dfd1] bg-[#f1f8f3] p-3 text-sm text-[#355b43]"><p className="font-semibold">{tr("Aceptada a nivel de socio", "Partner-level acceptance")}</p><p>{serviceContext
            ? tr("Continúa abajo con la asignación de las unidades validadas y del personal individual. Esta aceptación no reserva recursos ni modifica el acuerdo comercial original.", "Continue below with the validated vans and individual personnel. This acceptance reserves no resources and does not change the original commercial agreement.")
            : tr("Comercial prepara el precio final para el cliente. No es una reserva, pago ni asignación.", "Commercial prepares the final customer price. This is not a booking, payment, or assignment.")}</p><p className="mt-1">{tr("Estos términos aceptados no se pueden cancelar con la acción general, incluso si venció su vigencia; requiere resolución controlada de Operaciones.", "These accepted terms cannot be cancelled with the general action, even if their validity has expired; controlled Operations resolution is required.")}</p></div>}
           {summary.data.current.confirmation && <div className="rounded-lg border border-[#c8dfd1] bg-[#f1f8f3] p-3 text-sm text-[#355b43]" data-testid="internal-confirmation-audit">
             <p className="font-semibold">{tr("Confirmación interna auditada", "Audited internal confirmation")}</p>
             <p className="mt-1">{summary.data.current.confirmation.note || tr("Nota no disponible", "Note unavailable")}</p>
             <p className="mt-1 text-xs">{summary.data.current.confirmation.confirmedAt ? localStamp(summary.data.current.confirmation.confirmedAt, summary.data.current.timezone, locale) : ""} · {summary.data.current.confirmation.actorId} · {summary.data.current.confirmation.authorityBasis} · {summary.data.current.confirmation.companyId}</p>
           </div>}
            {directControlsAvailable && summary.data.current.status === "pending" &&
             summary.data.current.packet?.partner?.isInternal === true && summary.data.canConfirmInternal === true && editable &&
             summary.data.editable && !summary.data.issue && <div className="space-y-3 rounded-lg border border-[#ead8bf] bg-[#fffaf1] p-4" data-testid="internal-confirmation-form">
               <div><p className="font-semibold text-[#745321]">{tr("Confirmación administrativa de socio interno", "Administrator confirmation for internal partner")}</p><p className="mt-1 text-xs text-[#745321]">{tr("Confirma explícitamente los términos de esta propuesta directa. Esto no imita una respuesta de membresía ni crea pago o reserva.", "Explicitly confirm these direct proposal terms. This does not impersonate a membership response or create payment or a reservation.")}</p></div>
               <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmAcknowledged} onChange={event => setConfirmAcknowledged(event.target.checked)} className="mt-1" /><span>{tr("Revisé y acepto explícitamente los términos y la compensación mostrados arriba.", "I explicitly reviewed and acknowledge the terms and compensation shown above.")}</span></label>
               <Textarea value={confirmNote} maxLength={2000} onChange={event => setConfirmNote(event.target.value)} aria-label={tr("Nota de confirmación interna", "Internal confirmation note")} placeholder={tr("Nota obligatoria de auditoría", "Required audit note")} />
               <Button onClick={submitInternalConfirmation} disabled={!confirmAcknowledged || confirmNote.trim().length < 10 || confirmInternal.isPending}>{confirmInternal.isPending ? tr("Confirmando…", "Confirming…") : tr("Confirmar términos internos", "Confirm internal terms")}</Button>
               {pendingConfirmation && confirmInternal.isError && <Button variant="outline" size="sm" onClick={() => confirmInternal.mutate(pendingConfirmation)}>{tr("Reintentar comando", "Retry command")}</Button>}
               {confirmInternal.isError && <p role="alert" className="text-sm text-[#8e352c]">{(confirmInternal.error as Error).message}</p>}
             </div>}
          {proposalCanCancel && editable && <div className="grid gap-2 sm:grid-cols-[1fr_auto]"><Textarea value={cancelReason} maxLength={2000} onChange={event => setCancelReason(event.target.value)} placeholder={tr("Motivo obligatorio para cancelar esta propuesta", "Required reason to cancel this proposal")} aria-label={tr("Motivo de cancelación", "Cancellation reason")} /><Button variant="outline" disabled={!cancelReason.trim() || cancel.isPending || !summary.data.editable} onClick={submitCancel}>{cancel.isPending ? tr("Cancelando…", "Cancelling…") : tr("Cancelar propuesta", "Cancel proposal")}</Button></div>}
          {cancel.isError && <p role="alert" className="text-sm text-[#8e352c]">{(cancel.error as Error).message} {tr("La misma clave de comando se conserva para reintentos exactos.", "The same command key is retained for exact retries.")}</p>}
        </CardContent>
      </Card>}
      {editable && directControlsAvailable && !["pending", "accepted"].includes(summary.data.current?.status || "") && <Card className="border-[#d9d0df] bg-[#fffdfa]">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div><h3 className="font-semibold text-[#24152e]">{tr("Proponer términos al socio", "Propose terms to partner")}</h3><p className="mt-1 text-xs text-[#6d6075]">{tr("Introduce vigencia y compensación explícitamente. No se inferirán plazos ni importes.", "Enter validity and compensation explicitly. No timeout or amount is inferred.")}</p></div>
          {!summary.data.enabled && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">{tr("La asignación directa no está habilitada.", "Direct allocation is not enabled.")}</p>}
          {partners.isLoading && <div className="h-10 animate-pulse rounded bg-[#eee7ef]" />}
          {partners.isError && <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-[#e6b4ac] bg-[#fff8f6] p-3 text-sm text-[#8e352c]"><span>{(partners.error as Error).message}</span><Button size="sm" variant="outline" onClick={() => partners.refetch()}>{tr("Reintentar", "Retry")}</Button></div>}
          {partners.data && partners.data.partners.length === 0 && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            <p className="font-semibold">{tr("No hay socios elegibles", "No eligible partners")}</p>
            <p className="mt-1">{tr("Operaciones debe revisar participación y preparación operativa antes de continuar. No se puede proponer ni lanzar una selección.", "Operations must review partner participation and operational readiness before continuing. A proposal cannot be made or launched.")}</p>
          </div>}
          {partners.data && partners.data.partners.length > 0 && <fieldset disabled={!canSelect || !!pendingSelection || vehicleCommandPending} className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor={`partner-${quoteId}`}>{tr("Socio", "Partner")}</Label><PlatformSelect id={`partner-${quoteId}`} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={partnerId} onChange={event => setPartnerId(event.target.value)}><option value="">{tr("Selecciona un socio", "Choose a partner")}</option>{partners.data.partners.map(partner => <option key={partner.id} value={partner.id}>{partner.companyName}{partner.isInternal ? ` · ${tr("interno", "internal")}` : ""}</option>)}</PlatformSelect></div>
            <div className="space-y-1.5"><Label htmlFor={`timezone-${quoteId}`}>{tr("Zona horaria IANA del socio", "Partner IANA timezone")}</Label><Input id={`timezone-${quoteId}`} placeholder="America/Mexico_City" value={timezone} onChange={event => setTimezone(event.target.value)} /><p className="text-xs text-[#6d6075]">{tr("Las horas ingresadas se interpretan en", "Entered times are interpreted in")} <strong>{timezone || "—"}</strong>.</p></div>
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor={`reason-${quoteId}`}>{tr("Razón de selección", "Selection reason")}</Label><Textarea id={`reason-${quoteId}`} value={reason} maxLength={2000} onChange={event => setReason(event.target.value)} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor={`terms-${quoteId}`}>{tr("Términos acordados", "Agreed terms")}</Label><Textarea id={`terms-${quoteId}`} value={terms} maxLength={6000} onChange={event => setTerms(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor={`comp-${quoteId}`}>{tr("Compensación explícita al socio", "Explicit partner compensation")}</Label><Input id={`comp-${quoteId}`} inputMode="decimal" placeholder="0.00" value={compensation} onChange={event => setCompensation(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor={`currency-${quoteId}`}>{tr("Moneda", "Currency")}</Label><Input id={`currency-${quoteId}`} maxLength={3} value={currency} onChange={event => setCurrency(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor={`start-${quoteId}`}>{tr("Inicio propuesto", "Proposed start")}</Label><Input id={`start-${quoteId}`} type="datetime-local" value={startsAt} onChange={event => setStartsAt(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor={`end-${quoteId}`}>{tr("Fin propuesto", "Proposed end")}</Label><Input id={`end-${quoteId}`} type="datetime-local" value={endsAt} onChange={event => setEndsAt(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor={`valid-${quoteId}`}>{tr("Vigencia explícita hasta", "Explicitly valid until")}</Label><Input id={`valid-${quoteId}`} type="datetime-local" value={validUntil} onChange={event => setValidUntil(event.target.value)} /><p className="text-xs text-[#6d6075]">{tr("Ingresa la fecha de vigencia acordada; puede extenderse más allá del fin del servicio.", "Enter the agreed supply-validity deadline; it may extend beyond the service end.")}</p></div>
            <div className="space-y-1.5"><Label htmlFor={`valid-evidence-${quoteId}`}>{tr("Evidencia documentada de vigencia", "Documented validity evidence")}</Label><Input id={`valid-evidence-${quoteId}`} value={validityEvidence} onChange={event => setValidityEvidence(event.target.value)} placeholder={tr("Fuente y referencia documentada", "Documented source and reference")} /></div>
          </fieldset>}
          {select.isError && <p role="alert" className="rounded-lg border border-[#e6b4ac] bg-[#fff8f6] p-3 text-sm text-[#8e352c]">{(select.error as Error).message} {tr("Si el resultado de red es incierto, vuelve a intentar exactamente con la misma clave; no crees un comando nuevo.", "If the network outcome is uncertain, retry exactly with the same key; do not create a new command.")}</p>}
          {timeError && <p role="alert" className="text-sm text-[#8e352c]">{timeError}</p>}
          {summary.data.current?.status === "pending" && !pendingSelection && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{tr("Cancela explícitamente los términos pendientes antes de reemplazarlos.", "Explicitly cancel pending terms before replacing them.")}</p>}
          {directControlsAvailable && <div className="space-y-2">
            <Button onClick={submitSelection} disabled={select.isPending || (!pendingSelection && (!canSelect || !formReady || !assessmentReady || partners.isLoading || partners.isError || !summary.data.editable || summary.data.current?.status === "pending" || !partners.data?.partners.length))}>
              {pendingSelection ? tr("Reintentar propuesta", "Retry proposal") : select.isPending ? tr("Enviando…", "Sending…") : tr("Proponer términos", "Propose terms")}<ArrowRight className="ml-2 h-4 w-4" />
            </Button>
            {!pendingSelection && !!selectedPartner && !assessmentReady && <p role="status" className="text-xs text-[#6d6075]">{assessmentGate.state === "blocked"
              ? tr("Capacidad bloqueada. Operaciones debe revisar flota, horarios y márgenes; revisa también la carga operativa en la cotización.", "Capacity is blocked. Operations should review fleet, schedules, and buffers; also review operational load in the quote.")
              : tr("No hay evidencia lista para esta ventana exacta. Reintenta la evaluación; si sigue desconocida o en conflicto, Operaciones debe revisar flota, horarios y márgenes. Revisa la carga operativa en la cotización.", "There is no ready evidence for this exact window. Retry the assessment; if it remains unknown or conflicting, Operations should review fleet, schedules, and buffers. Review operational load in the quote.")}</p>}
          </div>}
          {!summary.data.editable && <p className="text-xs text-[#6d6075]">{tr("La cotización ya no está en revisión. La selección es de solo lectura.", "Quote is no longer under review. Selection is read-only.")}</p>}
        </CardContent>
      </Card>}
      {history.length > 0 && <details className="rounded-xl border border-[#d9d0df] bg-white p-4"><summary className="cursor-pointer font-semibold text-[#24152e]">{tr("Historial de sourcing", "Sourcing history")} <Badge variant="secondary" className="ml-2">{history.length}</Badge></summary><div className="mt-3 space-y-3">{history.map(item => <div key={item.id} className="rounded-lg border border-[#e8e1e9] p-3"><div className="flex flex-wrap justify-between gap-2"><strong>{item.status} · v{item.version}</strong><span className="text-xs text-[#6d6075]">{localStamp(item.respondedAt || item.validUntil, item.timezone, locale)}</span></div><PacketView commitment={item} lang={lang} locale={locale} compact />{item.respondedAt && <p className="mt-2 text-xs text-[#6d6075]">{tr("Respuesta", "Response")}: {item.responseNote || item.status} · {localStamp(item.respondedAt, item.timezone, locale)}</p>}</div>)}</div></details>}
    </>}
  </section>;
}

function PacketView({ commitment, lang, locale, compact = false }: { commitment: Commitment; lang: Lang; locale: string; compact?: boolean }) {
  const tr = (es: string, en: string) => text(lang, es, en);
  const packet = commitment.packet || {};
  const q = packet.quote || {};
  const inventory = packet.inventory || [];
  const range = packet.preliminaryRange;
  const labels = (list: unknown[] = []) => list.map((entry: any) => typeof entry === "string" ? entry : entry.name || entry.serviceName || entry.addOnName || entry.id || entry.serviceId || entry.addOnId).filter(Boolean);
  return <div className={`grid gap-3 ${compact ? "mt-3" : "sm:grid-cols-2"}`}>
    <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm sm:col-span-2"><p className="flex items-center gap-2 font-semibold"><MapPin className="h-4 w-4 text-[#4e2069]" />{tr("Ruta", "Route")}</p><p className="mt-1 break-words">{q.fromAddress || "—"} <ArrowRight className="mx-1 inline h-3 w-3" /> {q.toAddress || "—"}</p><p className="mt-1 text-xs text-[#6d6075]">#{q.quoteNumber || commitment.quoteId} · {q.requiredCrewCount ? `${q.requiredCrewCount} ${tr("personas", "crew")}` : ""}</p></div>
    <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm"><p className="flex items-center gap-2 font-semibold"><Package className="h-4 w-4 text-[#4e2069]" />{tr("Inventario", "Inventory")}</p>{inventory.length ? <ul className="mt-1 space-y-1">{inventory.map((item, index) => <li key={`${item.itemName}-${index}`}>{item.itemName} <span className="text-[#6d6075]">× {item.quantity}</span></li>)}</ul> : <p className="mt-1 text-[#6d6075]">—</p>}</div>
    <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm"><p className="font-semibold">{tr("Rango preliminar", "Preliminary range")}</p><p className="mt-1">{range ? `${formatQuantity(range.low, locale)} – ${formatQuantity(range.high, locale)} ${range.currency || ""}` : "—"} <Badge variant="outline" className="ml-1">{tr("No es precio final", "Not final price")}</Badge></p></div>
    <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm"><p className="font-semibold">{tr("Términos y compensación", "Terms & compensation")}</p><p className="mt-1 whitespace-pre-wrap">{commitment.terms || "—"}</p><p className="mt-2 font-semibold">{commitment.compensation == null ? "—" : `${formatAmount(commitment.compensation, locale)} ${commitment.currency || ""}`}</p></div>
    <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm"><p className="flex items-center gap-2 font-semibold"><Clock3 className="h-4 w-4 text-[#4e2069]" />{tr("Ventana y vigencia", "Window & validity")}</p><p className="mt-1">{localStamp(commitment.startsAt, commitment.timezone, locale)} — {localStamp(commitment.endsAt, commitment.timezone, locale)}</p><p className="text-xs text-[#6d6075]">{commitment.timezone || "UTC"} · {tr("Vence", "Expires")} {localStamp(commitment.validUntil, commitment.timezone, locale)}</p><p className="mt-1 text-xs">{tr("Evidencia", "Evidence")}: {commitment.validityEvidence || "—"}</p></div>
    {(labels(packet.services).length > 0 || labels(packet.addOns).length > 0 || labels(packet.ancillarySelections).length > 0) && <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm"><p className="font-semibold">{tr("Servicios y adicionales", "Services & add-ons")}</p><p className="mt-1">{[...labels(packet.services), ...labels(packet.addOns), ...labels(packet.ancillarySelections)].join(" · ")}</p></div>}
    {packet.details && Object.keys(packet.details).some(key => packet.details?.[key]) && <div className="rounded-lg border border-[#e8e1e9] p-3 text-sm sm:col-span-2"><p className="font-semibold">{tr("Detalles del alcance", "Scope details")}</p><p className="mt-1 whitespace-pre-wrap">{Object.entries(packet.details).filter(([, value]) => value).map(([key, value]) => `${key}: ${String(value)}`).join(" · ")}</p></div>}
  </div>;
}
