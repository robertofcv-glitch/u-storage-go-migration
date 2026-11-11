import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SuperAdminDelete } from "@/components/admin/SuperAdminDelete";
import { useLocation, useParams } from "wouter";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Check, Loader2, Search, ShieldCheck, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { QuoteWizard, type QuoteFormData } from "@/components/quote/QuoteWizard";
import { useToast } from "@/hooks/use-toast";
import { useAssistedCustomerStart, type AssistedCustomer as Customer } from "@/hooks/useAssistedCustomerStart";
import { assistedQuoteRequest as jsonRequest } from "@/lib/assistedQuoteRequest";
import { CoverageRecoveryDialog } from "@/components/coverage/CoverageRecoveryDialog";
import type { CoverageResult } from "@/components/coverage/coverage-api";
import { SubmittedStorage } from "@/components/quote/SubmittedStorage";
import { captureReturnDestination } from "@/lib/assistedCaptureNavigation";
import "@/components/quote/assisted-capture.css";

type Draft = {
  id: string;
  quoteNumber?: string | null;
  customer?: Customer | null;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  user?: { fullName?: string | null; email?: string | null; phone?: string | null } | null;
  quoteOrigin?: string | null;
  status?: string;
  assistedSessionId?: string;
};

const clearQuoteSession = () => {
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith("ruku_quote_session_id") || key.startsWith("ruku_partial_quote_") || key.startsWith("ruku_assisted_quote_session_id_") || key.startsWith("ruku_customer_") || key.startsWith("assisted_customer_")) sessionStorage.removeItem(key);
  }
};

export default function AdminAssistedQuote() {
  const params = useParams<{ draftId?: string }>();
  return <AssistedQuoteFlow key={params.draftId || "new"} />;
}

function AssistedQuoteFlow() {
  const { i18n } = useTranslation();
  const [, setLocation] = useLocation();
  const params = useParams<{ draftId?: string }>();
  const { toast } = useToast();
  const queries = useQueryClient();
  const isSpanish = i18n.language.startsWith("es");
  const isResume = Boolean(params.draftId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const finishing = useRef(false);
  const goBack = () => setLocation(captureReturnDestination(), { replace: true });
  const [completed, setCompleted] = useState<{ id: string; reference: string } | null>(() => {
    const saved = window.history.state?.assistedStorageReceipt;
    return saved?.path === window.location.pathname && typeof saved.id === "string" &&
      typeof saved.reference === "string" ? saved : null;
  });
  const [started, setStarted] = useState(isResume);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [coverageFailure,setCoverageFailure]=useState<CoverageResult|null>(null);
  const [coverageOpen,setCoverageOpen]=useState(false);
  const customer = useAssistedCustomerStart(isSpanish, value => {
    setDraft(value); setStarted(true);
    setLocation(`/admin/dashboard/quotes/assisted/${encodeURIComponent(value.id)}`, { replace: true });
   }, clearQuoteSession, quoteId => setLocation(`/admin/dashboard/quotes/assisted/${encodeURIComponent(quoteId)}`, { replace: true }), !isResume);
  const { name, phone, email, setName, setPhone, setEmail, setSelected } = customer;
  const complete = (receipt: { id: string; reference: string }) => {
    setCompleted(receipt);
    try {
      window.history.replaceState({ ...window.history.state,
        assistedStorageReceipt: { ...receipt, path: window.location.pathname },
        assistedPendingCompletion: null }, "", window.location.href);
    } catch { /* The successful server response is authoritative even if browser storage is full. */ }
    clearQuoteSession();
  };

  useEffect(() => {
    let active = true;
    if (completed) return;
    const pending = window.history.state?.assistedPendingCompletion;
    const recoverId = params.draftId || (pending?.path === window.location.pathname && typeof pending.id === "string" ? pending.id : null);
    if (!recoverId) {
      clearQuoteSession();
      return;
    }
     setStarted(true); setDraft(null); setUnavailable(false); setError("");
     jsonRequest(`/api/admin/assisted-quotes/drafts/${recoverId}/completion`, { method: "POST" }).then(async status => {
       if (status.submitted) { if (active) complete(status); return null; }
       return jsonRequest(`/api/admin/assisted-quotes/drafts/${recoverId}/resume`, { method: "POST" });
     }).then((data) => {
      if (!active) return;
      if (!data) return;
      const value = data.quote || data.draft || data;
      setDraft(value);
       setName(value.customerName || value.contactName || value.customer?.fullName || value.customer?.name || value.user?.fullName || "");
       setPhone(value.customerPhone || value.contactPhone || value.customer?.phone || value.user?.phone || "");
       setEmail(value.customerEmail || value.contactEmail || value.customer?.email || value.user?.email || "");
      setSelected(value.customer || null);
    }).catch((caught) => {
      if (!active) return;
      setUnavailable(true);
      setError(caught.code === "ASSISTED_DRAFT_DISCARDED"
        ? (isSpanish ? "Esta cotización fue descartada. Su historial se conserva y no puede continuarse." : "This quote was discarded. Its history is retained and it cannot be continued.")
        : (isSpanish ? "Esta cotización no está disponible. Regresa a Cotizaciones para verificar su estado." : "This quote is unavailable. Return to Quotes to check its status."));
    });
    return () => { active = false; };
  }, [params.draftId, isSpanish]);

  const finish = async (data: QuoteFormData) => {
    if (!draft?.id || finishing.current || completed) return;
    finishing.current = true;
    setBusy(true);
    try {
        const status = await jsonRequest(`/api/admin/assisted-quotes/drafts/${draft.id}/completion`, { method: "POST" });
        if (status.submitted) { complete(status); return; }
       // Phone-only leads are valid. The wizard's optional email field is an
       // empty string when unset; the API expects null/absence, not an invalid
       // email. Use the same normalization as the incremental draft saves.
       await jsonRequest(`/api/admin/assisted-quotes/drafts/${draft.id}`, { method: "PATCH", body: JSON.stringify({
         ...data, contactEmail: data.contactEmail?.trim() || null,
       }) });
        window.history.replaceState({ ...window.history.state,
          assistedPendingCompletion: { id: draft.id, path: window.location.pathname } }, "", window.location.href);
        const result = await jsonRequest(`/api/admin/assisted-quotes/drafts/${draft.id}/finalize`, { method: "POST" });
        const saved = result.quote;
        const receipt = { id: saved.id, reference: saved.quoteNumber || saved.id };
        complete(receipt);
        void Promise.all([
         queries.invalidateQueries({ queryKey: ["/api/admin/quotes"], exact: true }),
         queries.invalidateQueries({ queryKey: ["/api/admin/quotes/sales-attribution"], exact: true }),
         queries.invalidateQueries({ queryKey: ["/api/admin/assisted-quotes/drafts"] }),
         queries.invalidateQueries({ queryKey: ["/api/admin/assisted-quotes/metrics"] }),
        ]).catch(() => setError(isSpanish ? "La cotización está guardada. Actualiza Cotizaciones para ver la lista vigente." : "The quote is saved. Refresh Quotes to update the list."));
      toast({
        title: isSpanish ? "Cotización creada" : "Quote created",
        description: isSpanish
          ? "La cotización se guardó correctamente y ya aparece en Cotizaciones."
          : "The quote was saved successfully and now appears in Quotes.",
      });
    } catch (caught: any) {
      if(caught.coverage) {setCoverageFailure({...caught.coverage,ok:false});setCoverageOpen(true);}
      if (caught.code === "ASSISTED_DRAFT_DISCARDED") {
        setUnavailable(true); setDraft(null); clearQuoteSession();
        setError(isSpanish ? "Esta cotización fue descartada. Su historial se conserva y no puede continuarse." : "This quote was discarded. Its history is retained and it cannot be continued.");
        return;
      }
      if (caught.code === "STORAGE_MEASUREMENTS_UNAVAILABLE") {
        const message = isSpanish
          ? "Las medidas de bodega no se guardaron. Este entorno necesita la habilitación de medidas aprobada por separado. Tus valores siguen en el formulario; reintenta cuando esté habilitada. En una salida puedes omitir este dato opcional."
          : "Unit measurements were not saved. This environment needs the separately approved measurement rollout. Your values remain in the form; retry once recording is enabled. For a move-out, you can skip this optional information.";
        setError(message);
        toast({ variant: "destructive", title: isSpanish ? "Medidas sin guardar" : "Measurements not saved", description: message });
        return;
      }
      if (caught.code === "ASSISTED_INVENTORY_REQUIRED") {
        const message = isSpanish
          ? "Agrega al menos un artículo al inventario para poder enviar la precotización. Cada cantidad debe ser un número entero mayor que cero. Tu borrador se conserva; vuelve a Inventario y envía esta misma precotización."
          : "Add at least one item to the inventory to submit the preliminary quote. Each quantity must be a positive whole number. Your draft is retained; return to Inventory and submit this same preliminary quote.";
        setError(message);
        toast({ variant: "destructive", title: isSpanish ? "Completa el inventario" : "Complete inventory", description: message });
        return;
      }
      const message = isSpanish ? "No pudimos confirmar el envío. Reintenta con esta misma cotización; si ya se guardó, recuperaremos su confirmación sin crear otra solicitud." : "We couldn't confirm submission. Retry this same quote; if it was saved, we'll recover its receipt without creating another request.";
      setError(message);
      toast({
        variant: "destructive",
        title: isSpanish ? "Envío sin confirmar" : "Submission not verified",
        description: message,
      });
    }
    finally { finishing.current = false; setBusy(false); }
  };
  const origin = (draft?.quoteOrigin || "").toLowerCase();
  const originLabel = origin.includes("public")
    ? (isSpanish ? "Origen: solicitud pública" : "Origin: public request")
    : origin.includes("assisted")
      ? (isSpanish ? "Origen: captura asistida" : "Origin: assisted capture")
      : (isSpanish ? "Origen original conservado" : "Original origin retained");

  if (completed) return <div className="assisted-capture min-w-0 w-full space-y-4">
    <h1 className="text-xl font-semibold">{isSpanish ? "Solicitud de mudanza guardada" : "Moving request saved"}</h1>
    <p>{isSpanish ? "Referencia" : "Reference"}: <strong>{completed.reference}</strong></p>
    <SubmittedStorage reference={completed.reference} assistedQuoteId={completed.id} isSpanish={isSpanish} />
    {error && <p role="status">{error}</p>}
    <Button onClick={() => {
      window.history.replaceState({ ...window.history.state, assistedStorageReceipt: null, assistedPendingCompletion: null }, "", window.location.href);
      goBack();
    }}>{isSpanish ? "Volver" : "Back"}</Button>
  </div>;

  if (unavailable || (isResume && !draft)) return <div className="assisted-capture min-w-0 w-full space-y-3">
    <Button variant="outline" onClick={goBack}><ArrowLeft className="mr-2 h-4 w-4" />{isSpanish ? "Volver" : "Back"}</Button>
    <p role={unavailable ? "alert" : "status"}>{error || (isSpanish ? "Cargando cotización iniciada…" : "Loading Started quote…")}</p>
  </div>;

  if (started && draft) return (
    <div className="assisted-capture min-w-0 w-full space-y-3">
      <CoverageRecoveryDialog open={coverageOpen} onOpenChange={setCoverageOpen} code={coverageFailure?.code} evidence={coverageFailure}
        onChangeAddress={()=>{setCoverageOpen(false);document.querySelector<HTMLButtonElement>('[data-testid="step-indicator-details"]')?.click();}} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" onClick={goBack}><ArrowLeft className="mr-2 h-4 w-4" />{isSpanish ? "Volver" : "Back"}</Button>
        <div className="flex flex-wrap justify-end gap-2">
          <Badge variant="outline">{isSpanish ? "Iniciada" : "Started"}</Badge>
          <Badge className="bg-[#4e2069]">{originLabel}</Badge>
          <span className="self-center break-all font-mono text-xs text-muted-foreground">{draft.quoteNumber || draft.id}</span>
          <SuperAdminDelete kind="quotes" id={draft.id} compact onDeleted={() => {
            setDraft(null); clearQuoteSession(); goBack();
          }} />
        </div>
      </div>
      <div className="assisted-capture__identity rounded-xl bg-[#4e2069] px-4 py-3 text-[#fbf9f6] shadow-sm">
        <p className="text-xs font-bold uppercase tracking-[.12em] text-[#ffb27d]">{isSpanish ? "Sesión de ventas" : "Sales session"}</p>
        <h1 className="mt-0.5 text-xl font-semibold">{name}</h1>
        <p className="mt-0.5 break-words text-sm text-[#eadff0]">{phone || email} · {isSpanish ? "Cotización iniciada guardada automáticamente; aún no se ha enviado." : "Started quote saved automatically; not submitted yet."}</p>
      </div>
       {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}
         {coverageFailure && <button className="ml-3 underline" onClick={()=>setCoverageOpen(true)}>{isSpanish?"Ver área de servicio":"View service area"}</button>}
       </div>}
       <QuoteWizard skipAccountStep assistedMode isSubmitting={busy} assistedSessionId={draft.id} initialDraftData={draft} initialContactName={name} initialContactPhone={phone} initialContactEmail={email} onSubmit={finish} onCancel={goBack} />
      {busy && <div className="fixed bottom-5 right-5 rounded-full bg-[#24152e] px-4 py-2 text-sm text-white"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />{isSpanish ? "Guardando…" : "Saving…"}</div>}
    </div>
  );

  return (
    <div className="assisted-capture min-w-0 w-full space-y-4">
      <Button variant="ghost" onClick={goBack}><ArrowLeft className="mr-2 h-4 w-4" />{isSpanish ? "Volver" : "Back"}</Button>
      <div className="workspace-hero !p-4"><p className="workspace-kicker text-[#ffb27d]">{isSpanish ? "Ventas / Sales" : "Sales workspace"}</p><h1 className="mt-1 text-2xl">{isSpanish ? "Crear cotización asistida" : "Create assisted quote"}</h1><p className="mt-1 max-w-xl text-xs text-[#eadff0]">{isSpanish ? "Primero identifica al cliente. Después completa la misma ruta, inventario y estimado que ya conoce tu equipo." : "Identify the customer first, then complete the same route, inventory and estimate journey your team already knows."}</p></div>
      <Card className="workspace-card">
        <CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-[#4e2069]" />{isSpanish ? "Identidad del cliente" : "Customer identity"}</CardTitle></CardHeader>
        <CardContent className="space-y-3 !p-4">
          {customer.checking && <p role="status" className="text-sm">{isSpanish ? "Verificando el inicio anterior…" : "Checking the previous start…"}</p>}
          {customer.savedStart && <div role="status" className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <p>{isSpanish ? "Ya existe un inicio guardado" : "A previous start is already saved"}: <strong>{customer.savedStart.quoteNumber || customer.savedStart.quoteId}</strong> · {customer.savedStart.contactName}</p>
            <p>{isSpanish ? "Ábrelo o confirma que lo reconoces antes de iniciar otra cotización." : "Open it, or acknowledge it before starting another quote."}</p>
            <div className="flex flex-wrap gap-2">
              {customer.savedStart.canResume && <Button size="sm" onClick={customer.openSaved}>{isSpanish ? "Abrir cotización iniciada" : "Open Started quote"}</Button>}
              <Button size="sm" variant="outline" onClick={customer.acknowledgeAndStartAnother}>{isSpanish ? "Reconocer cotización e iniciar otra" : "Acknowledge saved quote and start another"}</Button>
            </div>
          </div>}
          {customer.notice && <p role="status" className="text-sm text-muted-foreground">{customer.notice}</p>}
          <div className="grid gap-3 md:grid-cols-3">
            <label className="space-y-1 text-sm font-medium">{isSpanish ? "Nombre completo" : "Full name"} *<Input value={name} disabled={customer.identityLocked} onChange={(e) => customer.edit("name", e.target.value)} placeholder={isSpanish ? "Nombre y apellido" : "Name and surname"} /></label>
            <label className="space-y-1 text-sm font-medium">{isSpanish ? "Teléfono" : "Phone"}<Input value={phone} disabled={customer.identityLocked} onChange={(e) => customer.edit("phone", e.target.value)} placeholder="+52 55..." /></label>
            <label className="space-y-1 text-sm font-medium">Email<Input type="email" value={email} disabled={customer.identityLocked} onChange={(e) => customer.edit("email", e.target.value)} placeholder="cliente@correo.com" /></label>
          </div>
          <p className="text-sm text-muted-foreground">{isSpanish ? "Completa nombre y al menos un contacto válido. Puedes continuar como prospecto sin buscar ni registrar una cuenta." : "Enter a name and at least one valid contact. You can continue as a lead without searching or registering an account."}</p>
          {customer.selected && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#ff6c00] bg-[#fff1e6] p-3 text-sm">
            <span><Check className="mr-2 inline h-4 w-4" />{isSpanish ? "Cliente seleccionado" : "Selected client"}: <strong>{customer.selected.fullName || customer.selected.email || customer.selected.phone}</strong><span className="block text-muted-foreground">{isSpanish ? "Los cambios de contacto solo aplican a esta cotización." : "Contact changes apply only to this quote."}</span></span>
            <Button size="sm" variant="outline" onClick={customer.clearSelection} disabled={customer.identityLocked}>{isSpanish ? "Cambiar cliente / nuevo prospecto" : "Change client / new lead"}</Button>
          </div>}
          <div className="border-t pt-3">
            <p className="mb-2 text-sm font-semibold">{isSpanish ? "Buscar cliente existente (opcional)" : "Search existing customer (optional)"}</p>
            <div className="flex gap-2"><Input aria-label={isSpanish ? "Buscar cliente existente" : "Search existing customer"} value={customer.search} disabled={customer.identityLocked} onChange={(e) => customer.changeSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void customer.searchCustomers(); } }} placeholder={isSpanish ? "Teléfono, email o nombre" : "Phone, email or name"} /><Button variant="outline" onClick={customer.searchCustomers} disabled={customer.searchBusy || customer.identityLocked || customer.search.trim().length < 3}>{customer.searchBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}{isSpanish ? "Buscar" : "Search"}</Button></div>
            {customer.searchError && <p role="alert" className="mt-3 text-sm text-red-700">{customer.searchError}</p>}
            {customer.searched && <div className="mt-3 space-y-2">{customer.matches.length === 0 ? <p role="status" className="text-sm text-muted-foreground">{isSpanish ? "No encontramos clientes. Puedes continuar como prospecto." : "No clients found. You can continue as a lead."}</p> : customer.matches.map((match) => <button type="button" key={match.id} disabled={customer.identityLocked} onClick={() => customer.select(match)} className="flex w-full items-center justify-between rounded-lg border p-3 text-left hover:bg-muted"><span><strong>{match.fullName || match.name || (isSpanish ? "Cliente" : "Client")}</strong><span className="ml-3 text-sm text-muted-foreground">{match.phone || match.email}</span></span></button>)}</div>}
            {customer.needsChoice && <div role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{isSpanish ? "Encontramos una coincidencia exacta. Selecciona el cliente de arriba o confirma un prospecto separado." : "We found an exact match. Select the client above or confirm a separate lead."}<Button size="sm" variant="outline" className="mt-2" onClick={customer.confirmNewLead}>{isSpanish ? "Crear prospecto separado" : "Create separate lead"}</Button></div>}
            {customer.continueAsNew && <p role="status" className="mt-2 text-sm">{isSpanish ? "Continuarás como prospecto separado, sin asociar una cuenta." : "Continuing as a separate lead, without linking an account."}</p>}
          </div>
          {customer.error && <p role="alert" className="text-sm text-red-700">{customer.error}</p>}
          <Button onClick={customer.uncertain ? customer.recover : customer.begin} disabled={(!customer.identityReady && !customer.uncertain) || customer.starting || customer.checking || !!customer.savedStart || customer.needsChoice} className="bg-[#ff6c00] text-[#24152e] hover:bg-[#e85f00]">{customer.starting || customer.checking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UserPlus className="mr-2 h-4 w-4" />}{customer.uncertain ? (isSpanish ? "Recuperar cotización" : "Recover quote") : (isSpanish ? "Empezar cotización" : "Start quote")}</Button>
        </CardContent>
      </Card>
    </div>
  );
}