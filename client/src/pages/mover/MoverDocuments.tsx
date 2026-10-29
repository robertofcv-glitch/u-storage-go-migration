import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { usePartnerFetch } from "@/hooks/usePartnerRequest";
import { useToast } from "@/hooks/use-toast";
import { DocumentHistory } from "@/components/documents/DocumentHistory";
import { DocumentScope, DocumentType, expiredState, localizedTypeName, PartnerDocument } from "@/components/documents/documentTypes";
import { AlertCircle, Building2, Car, CheckCircle2, Download, Eye, FileCheck2, FileText, Loader2, LockKeyhole, Search, ShieldCheck, Trash2, Upload, Users } from "lucide-react";

interface OwnedVehicle { id: string; name: string; licensePlate?: string | null; isActive: boolean }
interface OwnedPersonnel { id: string; name: string; isActive: boolean }
const MAX_BYTES = 10 * 1024 * 1024;
const allowedTypes = ["application/pdf", "image/jpeg", "image/png"];

export default function MoverDocuments() {
  const fetch = usePartnerFetch();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const { active, can, loading: companyLoading } = usePartnerCompany();
  const { toast } = useToast();
  const client = useQueryClient();
  const canManage = can("company:manage");
  const [typeFilter, setTypeFilter] = useState("all");
  const initialParams = new URLSearchParams(window.location.search);
  const [requestedVehicleId, setRequestedVehicleId] = useState(() => initialParams.get("vehicleId") || "");
  const [requestedCrewId, setRequestedCrewId] = useState(() => initialParams.get("crewId") || "");
  const [documentScope, setDocumentScope] = useState<DocumentScope>(() => initialParams.get("crewId") ? "personnel" : initialParams.get("vehicleId") ? "vehicle" : "company");
  const [targetFilter, setTargetFilter] = useState(() => initialParams.get("crewId") || initialParams.get("vehicleId") || "company");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [uploadType, setUploadType] = useState<DocumentType | null>(null);
  const [uploadVehicle, setUploadVehicle] = useState("");
  const [uploadCrew, setUploadCrew] = useState("");
  const [uploadCompanyId, setUploadCompanyId] = useState("");
  const [expiry, setExpiry] = useState("");
  const [sharingSource, setSharingSource] = useState<PartnerDocument | null>(null);
  const [sharingCompanyId, setSharingCompanyId] = useState("");
  const [reviewType, setReviewType] = useState("");
  const [reviewExpiry, setReviewExpiry] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const scopeId = active?.company.id;
  const permissionScope = `${scopeId || ""}:${active?.membership.id || ""}:${active?.membership.role || ""}:${[...(active?.permissions || [])].sort().join(",")}`;
  const permissionScopeRef = useRef(permissionScope);
  permissionScopeRef.current = permissionScope;
  const previousScope = useRef("");
  useEffect(() => {
    if (!companyLoading && !canManage && documentScope === "personnel") {
      setDocumentScope("company");
      setTargetFilter("company");
      setRequestedCrewId("");
      const params = new URLSearchParams(window.location.search); params.delete("crewId");
      window.history.replaceState({}, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`);
    }
  }, [canManage, companyLoading, documentScope]);
  useEffect(() => {
    if (previousScope.current && previousScope.current !== permissionScope) {
      setRequestedVehicleId(""); setRequestedCrewId(""); setDocumentScope("company"); setTargetFilter("company"); setTypeFilter("all"); setStatusFilter("all"); setSearch("");
      setUploadType(null); setUploadVehicle(""); setUploadCrew(""); setUploadCompanyId(""); setExpiry("");
      setSharingSource(null); setSharingCompanyId(""); setReviewType(""); setReviewExpiry("");
      const params = new URLSearchParams(window.location.search); params.delete("vehicleId"); params.delete("crewId");
      window.history.replaceState({}, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`);
    }
    previousScope.current = permissionScope;
  }, [permissionScope]);
  const queryOptions = { enabled: !!active, retry: 1 };
  const types = useQuery<DocumentType[]>({
    queryKey: ["mover-document-types", scopeId, permissionScope],
    ...queryOptions,
    queryFn: async ({ signal }) => { const r = await fetch("/api/mover/document-types", { signal, credentials: "include" }); if (!r.ok) throw new Error("types"); return r.json(); },
  });
  const docs = useQuery<PartnerDocument[]>({
    queryKey: ["mover-documents", scopeId, permissionScope],
    ...queryOptions,
    queryFn: async ({ signal }) => { const r = await fetch("/api/mover/documents", { signal, credentials: "include" }); if (!r.ok) throw new Error("docs"); return r.json(); },
  });
  const vehicles = useQuery<OwnedVehicle[]>({
    queryKey: ["mover-document-vehicles", scopeId, permissionScope],
    ...queryOptions,
    queryFn: async ({ signal }) => { const r = await fetch("/api/mover/document-vehicles", { signal, credentials: "include" }); if (!r.ok) throw new Error("vehicles"); return r.json(); },
  });
  const personnel = useQuery<OwnedPersonnel[]>({
    queryKey: ["mover-document-personnel", scopeId, permissionScope],
    enabled: !!active && canManage && documentScope === "personnel",
    queryFn: async ({ signal }) => { const r = await fetch("/api/mover/document-personnel", { signal, credentials: "include" }); if (!r.ok) throw new Error("personnel"); return r.json(); },
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["mover-documents", scopeId, permissionScope] });
    void client.invalidateQueries({ queryKey: ["mover-document-types", scopeId, permissionScope] });
  };
  const upload = useMutation({
    mutationFn: async ({ file, type, vehicleId, crewId, expectedCompanyId }: { file: File; type: DocumentType; vehicleId: string | null; crewId: string | null; expectedCompanyId: string }) => {
      if (file.size > MAX_BYTES) throw new Error(es ? "El archivo supera el límite de 10 MB." : "File exceeds the 10 MB limit.");
      if (!allowedTypes.includes(file.type)) throw new Error(es ? "Solo PDF, JPEG o PNG." : "PDF, JPEG or PNG only.");
      if (type.requiresExpiry && !expiry) throw new Error(es ? "Indica la fecha de vencimiento." : "Enter an expiration date.");
      const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.onerror = () => reject(new Error("File read failed")); reader.readAsDataURL(file); });
      const target = type.scope === "personnel" ? { crewId } : { vehicleId };
      const response = await fetch("/api/mover/documents", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedCompanyId, documentTypeId: type.id, ...target, fileName: file.name, fileType: file.type, fileData: data, expiresOn: expiry || null }) });
      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        const reference = typeof errorBody.supportReference === "string" && /^[0-9a-f-]{36}$/i.test(errorBody.supportReference)
          ? ` (${errorBody.supportReference})` : "";
        throw new Error((typeof errorBody.message === "string" ? errorBody.message :
          response.status === 409 ? (es ? "La empresa activa cambió. Vuelve a cargar el archivo." : "The active company changed. Please upload again.") :
          response.status === 413 ? (es ? "El archivo es demasiado grande." : "File is too large.") :
          (es ? "No se pudo subir. Selecciona el archivo para reintentar." : "Upload failed. Select the file to retry.")) + reference);
      }
      return response.json();
    },
    onMutate: () => ({ permissionScope }),
    onSuccess: (_, __, context) => { if (context?.permissionScope !== permissionScopeRef.current) return; refresh(); setUploadType(null); setExpiry(""); toast({ title: es ? "Registro guardado" : "Record saved" }); },
    onError: (error, _, context) => { if (context?.permissionScope === permissionScopeRef.current) toast({ title: es ? "No se pudo subir" : "Upload failed", description: error.message, variant: "destructive" }); },
  });
  const submitCopy = useMutation({
    mutationFn: async () => {
      const requirement = availableTypes.find(t => t.id === reviewType);
      if (!sharingSource || !requirement?.isRequired || requirement.handlingMode !== "review") throw new Error(es ? "Selecciona un requisito de U-Storage." : "Select a U-Storage requirement.");
      if (availableTypes.find(t => t.id === reviewType)?.requiresExpiry && !reviewExpiry) throw new Error(es ? "Indica la fecha de vencimiento." : "Enter an expiration date.");
      const response = await fetch(`/api/mover/documents/${sharingSource.id}/submit-copy`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedCompanyId: sharingCompanyId, documentTypeId: reviewType, confirmSharing: true, ...(reviewExpiry ? { expiresOn: reviewExpiry } : {}) }) });
      if (!response.ok) throw new Error(response.status === 409 ? (es ? "La empresa activa cambió. Vuelve a abrir el envío." : "The active company changed. Reopen the submission.") : "Could not submit copy");
      return response.json();
    },
    onMutate: () => ({ permissionScope }),
    onSuccess: (_, __, context) => { if (context?.permissionScope !== permissionScopeRef.current) return; refresh(); setSharingSource(null); toast({ title: es ? "Copia enviada a revisión" : "Copy submitted for review" }); },
    onError: (_, __, context) => { if (context?.permissionScope === permissionScopeRef.current) toast({ title: es ? "No se pudo enviar" : "Submission failed", variant: "destructive" }); },
  });
  const remove = useMutation({
    mutationFn: async ({ id, expectedCompanyId }: { id: string; expectedCompanyId: string }) => { const r = await fetch(`/api/mover/documents/${id}`, { method: "DELETE", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedCompanyId }) }); if (!r.ok) throw new Error(r.status === 409 ? (es ? "La empresa cambió o este envío compartido se conserva en el historial." : "The company changed or this shared submission is retained in history.") : "Delete failed"); },
    onMutate: () => ({ permissionScope }),
    onSuccess: (_, __, context) => { if (context?.permissionScope === permissionScopeRef.current) refresh(); },
    onError: (error, _, context) => { if (context?.permissionScope === permissionScopeRef.current) toast({ title: error.message, variant: "destructive" }); },
  });
  const allTypes = useMemo(() => {
    const merged = new Map<string, DocumentType>();
    for (const type of types.data || []) merged.set(type.id, type);
    for (const doc of docs.data || []) if (doc.documentType && !merged.has(doc.documentType.id)) merged.set(doc.documentType.id, doc.documentType);
    return Array.from(merged.values());
  }, [types.data, docs.data]);
  const scopedTypes = allTypes.filter(type => type.scope !== "personnel" || canManage);
  const availableTypes = scopedTypes.filter(t => t.isActive && !t.archivedAt);
  const reviewRequirements = availableTypes.filter(t => t.isRequired && t.handlingMode === "review");
  const currentDocs = docs.data || [];
  const displayTypes = scopedTypes.filter(t => t.isActive || currentDocs.some(d => d.documentTypeId === t.id));
  const selectedTargets: OwnedVehicle[] = documentScope === "vehicle"
    ? (vehicles.data || [])
    : documentScope === "personnel"
      ? (personnel.data || []).map(person => ({ ...person }))
      : [];
  const targetIdFor = (doc: PartnerDocument, scope: DocumentScope) => scope === "vehicle" ? doc.vehicleId || null : scope === "personnel" ? doc.crewId || null : null;
  const targetName = (scope: DocumentScope, target: OwnedVehicle | null) => scope === "company"
    ? (es ? "Empresa" : "Company")
    : scope === "personnel"
      ? (target?.name || (es ? "Persona" : "Person"))
      : `${target?.name || ""}${target?.licensePlate ? ` · ${target.licensePlate}` : ""}`;
  const applicableRequired = useMemo(() => {
    const applicable = availableTypes.filter(t => t.scope === documentScope && t.isRequired && t.handlingMode === "review");
    return applicable.flatMap(t => t.scope === "company" ? [{ type: t, vehicle: null as OwnedVehicle | null }] : selectedTargets.filter(target => target.isActive && (targetFilter === "all" || target.id === targetFilter)).map(vehicle => ({ type: t, vehicle })));
  }, [availableTypes, selectedTargets, documentScope, targetFilter]);
  const requiredStatus = applicableRequired.map(item => {
    const current = currentDocs.find(d => d.documentTypeId === item.type.id && targetIdFor(d, item.type.scope) === (item.vehicle?.id || null) && d.isCurrent !== false);
    const state = !current || item.type.requiresExpiry && !current.expiresOn ? "missing" : expiredState(current.expiresOn) === "expired" ? "expired" : current.status === "approved" ? "valid" : "missing";
    return { ...item, document: current, state };
  });
  const requiredComplete = requiredStatus.filter(item => item.state === "valid").length;
  const requiredOutstanding = requiredStatus.filter(item => item.state !== "valid");
  // Catalogue applicability creates targets, not the existence of an upload.
  // Empty/new requirements must have the same upload path as existing versions.
  const documentCards = displayTypes.flatMap(type => {
    if (type.scope !== documentScope) return [];
    if (typeFilter !== "all" && typeFilter !== type.id) return [];
    const targets: Array<OwnedVehicle | null> = type.scope === "company" ? [null] : selectedTargets;
    return targets.flatMap(vehicle => {
      const vehicleId = vehicle?.id || null;
      if (type.scope !== "company" && targetFilter !== "all" && targetFilter !== vehicleId) return [];
      const targetEntries = currentDocs.filter(doc => doc.documentTypeId === type.id && targetIdFor(doc, type.scope) === vehicleId);
      const current = targetEntries.find(doc => doc.isCurrent !== false);
      const acceptsUpload = type.isActive && !type.archivedAt && (!vehicle || vehicle.isActive);
      if (!targetEntries.length && !acceptsUpload) return [];
      if (statusFilter === "missing") {
        if (!requiredOutstanding.some(item => item.type.id === type.id && (item.vehicle?.id || null) === vehicleId)) return [];
      } else if (statusFilter === "expired" || statusFilter === "expiring") {
        if (!current || expiredState(current.expiresOn) !== statusFilter) return [];
      } else if (statusFilter !== "all" && current?.status !== statusFilter) return [];
      const searchable = `${localizedTypeName(type, es)} ${targetName(type.scope, vehicle)} ${targetEntries.map(doc => doc.fileName).join(" ")}`;
      if (!searchable.toLowerCase().includes(search.toLowerCase())) return [];
      return [{ type, vehicle, targetEntries, current, acceptsUpload }];
    });
  });
  const name = (type: DocumentType) => localizedTypeName(type, es);
  const sidebarLinks = [
    { href: "/mover/dashboard", label: es ? "Resumen" : "Overview", icon: Building2 },
    { href: "/mover/dashboard/documents", label: es ? "Documentos" : "Documents", icon: FileCheck2 },
    { href: "/mover/dashboard/fleet", label: es ? "Flota" : "Fleet", icon: Car },
    { href: "/mover/dashboard/company", label: es ? "Empresa y equipo" : "Company & team", icon: Users },
  ];
  const openUpload = (type: DocumentType, vehicleId: string | null = null, crewId: string | null = null) => { setUploadType(type); setUploadVehicle(vehicleId || ""); setUploadCrew(crewId || (type.scope === "personnel" && targetFilter !== "all" ? targetFilter : "")); setUploadCompanyId(scopeId || ""); setExpiry(""); };
  const onFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && uploadType && uploadCompanyId) upload.mutate({ file, type: uploadType, vehicleId: uploadType.scope === "vehicle" ? uploadVehicle || null : null, crewId: uploadType.scope === "personnel" ? uploadCrew || null : null, expectedCompanyId: uploadCompanyId });
    event.target.value = "";
  };
  const historic = (doc: PartnerDocument) => doc.isCurrent === false;
  const changeDocumentScope = (value: string) => {
    setRequestedVehicleId("");
    setRequestedCrewId("");
    const params = new URLSearchParams(window.location.search); params.delete("vehicleId"); params.delete("crewId");
    window.history.replaceState({}, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`);
    setDocumentScope(value as DocumentScope);
    setTargetFilter(value === "company" ? "company" : "all");
    setTypeFilter("all");
    setStatusFilter("all");
    setSearch("");
    setUploadType(null);
    setSharingSource(null);
  };

  return <DashboardLayout links={sidebarLinks} userType="mover"><main className="mx-auto max-w-6xl space-y-6">
    <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div><p className="text-xs font-semibold uppercase tracking-[.2em] text-action">U-Storage Go · {es ? "Documentación de Movers" : "Mover documentation"}</p><h1 className="mt-2 text-3xl font-bold tracking-tight">{es ? "Documentos" : "Documents"}</h1><p className="mt-1 max-w-2xl text-muted-foreground">{es ? "Consulta los documentos que U-Storage requiere para tu empresa y flota, y tus archivos internos." : "View U-Storage's required documents for your company and fleet, alongside your internal records."}</p></div>
      {active && <Badge variant="outline" className="w-fit"><Building2 className="mr-1.5 h-3.5 w-3.5" />{active.company.companyName}</Badge>}
    </header>

    {requestedVehicleId && targetFilter === requestedVehicleId && <div className="rounded-lg border p-3 text-sm"><span>{es ? `Filtrando documentos para ${vehicles.data?.find(v => v.id === requestedVehicleId)?.name || requestedVehicleId}.` : `Showing documents for ${vehicles.data?.find(v => v.id === requestedVehicleId)?.name || requestedVehicleId}.`}</span> <Button variant="link" onClick={() => { setRequestedVehicleId(""); setTargetFilter("all"); const params = new URLSearchParams(window.location.search); params.delete("vehicleId"); window.history.replaceState({}, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`); }}>{es ? "Mostrar todos" : "Show all"}</Button></div>}
    {requestedCrewId && targetFilter === requestedCrewId && documentScope === "personnel" && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e9dfeb] bg-[#faf6fb] p-3 text-sm"><span>{es ? `Filtrando documentos para ${personnel.data?.find(person => person.id === requestedCrewId)?.name || requestedCrewId}.` : `Showing documents for ${personnel.data?.find(person => person.id === requestedCrewId)?.name || requestedCrewId}.`}</span><Button variant="link" onClick={() => { setRequestedCrewId(""); setTargetFilter("all"); const params = new URLSearchParams(window.location.search); params.delete("crewId"); window.history.replaceState({}, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`); }}>{es ? "Mostrar todo el personal" : "Show all personnel"}</Button></div>}
    <Tabs value={documentScope} onValueChange={changeDocumentScope} className="space-y-6">
      <TabsList aria-label={es ? "Categoría de documentos" : "Document category"} className={`grid h-auto w-full ${canManage ? "grid-cols-3" : "grid-cols-2"} sm:w-fit`}>
        <TabsTrigger value="company" className="min-h-11 gap-2 whitespace-normal px-3 py-2 text-xs sm:text-sm"><Building2 className="h-4 w-4 shrink-0" /><span>{es ? "Documentos de empresa" : "Company documents"}</span></TabsTrigger>
        <TabsTrigger value="vehicle" className="min-h-11 gap-2 whitespace-normal px-3 py-2 text-xs sm:text-sm"><Car className="h-4 w-4 shrink-0" /><span>{es ? "Documentos de vehículos" : "Vehicle documents"}</span></TabsTrigger>
        {canManage && <TabsTrigger value="personnel" className="min-h-11 gap-2 whitespace-normal px-3 py-2 text-xs sm:text-sm" data-testid="document-scope-personnel"><Users className="h-4 w-4 shrink-0" /><span>{es ? "Documentos del personal" : "Personnel documents"}</span></TabsTrigger>}
      </TabsList>
      <TabsContent value={documentScope} className="space-y-6">
    <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
      <Card className="border-action/20 bg-action/[0.035]">
         <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-lg"><ShieldCheck className="h-5 w-5 text-action" />{es ? "U-Storage define los requisitos" : "U-Storage sets the requirements"}</CardTitle><CardDescription>{es ? "La clasificación de cada documento la establece U-Storage. Los obligatorios se envían a revisión al cargarlos; los demás se identifican como internos." : "U-Storage determines each document's classification. Required documents enter review when uploaded; other documents are labeled internal."}</CardDescription></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
           <div className="rounded-lg border bg-background p-3"><p className="flex items-center gap-2 font-semibold"><Eye className="h-4 w-4" />{es ? "Obligatorio · revisión de U-Storage" : "Required · U-Storage review"}</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{es ? "U-Storage indica qué documentos debes entregar. Al cargarlos, pasan a validación por nuestro equipo; las versiones y decisiones quedan en el historial." : "U-Storage specifies which documents you must provide. Uploading sends them to our team for validation; versions and decisions remain in history."}</p></div>
           <div className="rounded-lg border bg-background p-3"><p className="flex items-center gap-2 font-semibold"><LockKeyhole className="h-4 w-4" />{es ? "Interno · solo tu empresa" : "Internal · your company only"}</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{es ? "Los documentos internos no son requisitos de U-Storage y no se envían a revisión. Solo los miembros autorizados de tu empresa pueden consultarlos. No es una copia de seguridad permanente ni cifrado de extremo a extremo." : "Internal documents are not U-Storage requirements and are not sent for review. Only authorized company members can access them. Not a permanent backup or end-to-end encrypted."}</p></div>
          {!canManage && <p className="sm:col-span-2 text-xs text-muted-foreground">{es ? "Tienes acceso de consulta. Contacta al administrador de la empresa para gestionar archivos." : "You have read access. Contact your company administrator to manage files."}</p>}
        </CardContent>
      </Card>
      <Card><CardHeader className="pb-2"><CardTitle className="text-lg">{es ? "Requisitos de revisión" : "Review requirements"}</CardTitle><CardDescription>{es ? "Solo tipos obligatorios de revisión; privados y opcionales no cuentan." : "Required review types only; private and optional records do not count."}</CardDescription></CardHeader><CardContent><div className="flex items-baseline justify-between"><span className="text-3xl font-bold">{requiredComplete}<span className="text-lg text-muted-foreground"> / {applicableRequired.length}</span></span><span className="text-sm text-muted-foreground">{es ? "vigentes" : "current"}</span></div><Progress className="mt-3 h-2" value={applicableRequired.length ? requiredComplete / applicableRequired.length * 100 : 100} /><p className="mt-2 text-xs text-muted-foreground">{es ? "Una aprobación vencida no cuenta como vigente." : "An expired approval does not count as current."}</p><div className="mt-3 max-h-36 space-y-1 overflow-y-auto border-t pt-2">{requiredOutstanding.length ? requiredOutstanding.map(item => <div key={`${item.type.id}-${item.vehicle?.id || "company"}`} className="flex items-start justify-between gap-2 text-xs"><span className="min-w-0">{name(item.type)}{item.vehicle ? ` · ${item.vehicle.name}` : ""}</span><Badge variant="outline" className={item.state === "expired" ? "shrink-0 border-red-300 text-red-800" : "shrink-0 border-amber-300 text-amber-800"}>{item.state === "expired" ? (es ? "Vencido" : "Expired") : (es ? "Falta revisión vigente" : "Missing current review")}</Badge></div>) : <p className="text-xs text-muted-foreground">{es ? "No hay requisitos obligatorios pendientes." : "No required documents are outstanding."}</p>}</div></CardContent></Card>
    </section>

    {uploadType && <Card className="border-action/40 shadow-sm">
      {upload.isError && <p role="alert" className="p-4 text-sm text-destructive">{upload.error.message}</p>}
      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
      <div className="flex-1"><p className="font-semibold">{name(uploadType)}</p><p className="text-sm text-muted-foreground">{uploadType.handlingMode === "private" ? (es ? "Interno · sin revisión. Clasificación definida por U-Storage." : "Internal · no review. Classification set by U-Storage.") : (es ? "Revisión de U-Storage · el archivo se envía a validación al cargarlo." : "U-Storage review · uploading sends the file for validation.")}</p></div>
      {uploadType.scope === "vehicle" && <div className="w-full sm:w-64"><Label>{es ? "Vehículo" : "Vehicle"}</Label><Select value={uploadVehicle} onValueChange={setUploadVehicle}><SelectTrigger><SelectValue placeholder={es ? "Elige vehículo" : "Select vehicle"} /></SelectTrigger><SelectContent>{(vehicles.data || []).map(v => <SelectItem key={v.id} value={v.id}>{v.name}{v.licensePlate ? ` · ${v.licensePlate}` : ""}</SelectItem>)}</SelectContent></Select></div>}
      {uploadType.scope === "personnel" && <div className="w-full sm:w-64"><Label>{es ? "Persona" : "Person"}</Label><Select value={uploadCrew} onValueChange={setUploadCrew}><SelectTrigger aria-label={es ? "Selecciona personal" : "Select personnel"} data-testid="document-upload-crew-select"><SelectValue placeholder={es ? "Elige persona" : "Select person"} /></SelectTrigger><SelectContent>{(personnel.data || []).map(person => <SelectItem key={person.id} value={person.id}>{person.name}{!person.isActive ? ` · ${es ? "Inactivo" : "Inactive"}` : ""}</SelectItem>)}</SelectContent></Select></div>}
      <div><Label>{es ? "Vence el" : "Expires on"}{uploadType.requiresExpiry ? " *" : ` · ${es ? "opcional" : "optional"}`}</Label><Input type="date" value={expiry} onChange={e => setExpiry(e.target.value)} /></div>
      <Button variant="outline" onClick={() => setUploadType(null)}>{es ? "Cancelar" : "Cancel"}</Button>
      <Button data-testid="document-upload-submit" disabled={!canManage || upload.isPending || (uploadType.scope === "vehicle" && !uploadVehicle) || (uploadType.scope === "personnel" && !uploadCrew) || (uploadType.requiresExpiry && !expiry)} onClick={() => fileRef.current?.click()}>{upload.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}{es ? "Elegir archivo" : "Choose file"}</Button>
    </CardContent></Card>}
    <input ref={fileRef} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" className="hidden" onChange={onFile} />

    <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={e => setSearch(e.target.value)} placeholder={documentScope === "personnel" ? (es ? "Buscar documento, tipo o persona" : "Search document, type or person") : (es ? "Buscar documento, tipo o vehículo" : "Search document, type or vehicle")} className="pl-9" /></div>
      <Select value={typeFilter} onValueChange={setTypeFilter}><SelectTrigger aria-label={es ? "Tipo de documento" : "Document type"} className="lg:w-52"><SelectValue placeholder={es ? "Tipo" : "Type"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos los tipos" : "All types"}</SelectItem>{allTypes.filter(t => t.scope === documentScope).map(t => <SelectItem key={t.id} value={t.id}>{name(t)}</SelectItem>)}</SelectContent></Select>
      {documentScope === "vehicle" && <Select value={targetFilter} onValueChange={setTargetFilter}><SelectTrigger aria-label={es ? "Vehículo" : "Vehicle"} className="lg:w-52"><SelectValue placeholder={es ? "Vehículo" : "Vehicle"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos los vehículos" : "All vehicles"}</SelectItem>{(vehicles.data || []).map(v => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}</SelectContent></Select>}
       {documentScope === "personnel" && <Select value={targetFilter} onValueChange={setTargetFilter}><SelectTrigger aria-label={es ? "Filtrar por persona" : "Filter by person"} data-testid="document-person-filter" className="lg:w-52"><SelectValue placeholder={es ? "Personal" : "Personnel"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todo el personal" : "All personnel"}</SelectItem>{(personnel.data || []).map(person => <SelectItem key={person.id} value={person.id}>{person.name}{person.isActive ? "" : ` · ${es ? "Inactivo" : "Inactive"}`}</SelectItem>)}</SelectContent></Select>}
          <Select value={statusFilter} onValueChange={setStatusFilter}><SelectTrigger aria-label={es ? "Estado" : "Status"} className="lg:w-48"><SelectValue placeholder={es ? "Estado" : "Status"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos los estados" : "All statuses"}</SelectItem><SelectItem value="missing">{es ? "Requisitos faltantes" : "Missing requirements"}</SelectItem><SelectItem value="saved">{es ? "Interno guardado" : "Internal saved"}</SelectItem><SelectItem value="submitted">{es ? "En revisión" : "Under review"}</SelectItem><SelectItem value="changes_requested">{es ? "Cambios solicitados" : "Changes requested"}</SelectItem><SelectItem value="approved">{es ? "Aprobado" : "Approved"}</SelectItem><SelectItem value="rejected">{es ? "Rechazado" : "Rejected"}</SelectItem><SelectItem value="expired">{es ? "Vencidos" : "Expired"}</SelectItem><SelectItem value="expiring">{es ? "Por vencer · 30 días" : "Expiring · 30 days"}</SelectItem></SelectContent></Select>
    </div>
    {(types.isLoading || docs.isLoading || vehicles.isLoading || (documentScope === "personnel" && personnel.isLoading)) ? <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map(i => <div key={i} className="h-36 animate-pulse rounded-xl bg-muted" />)}</div>
      : (types.isError || docs.isError || vehicles.isError || (documentScope === "personnel" && personnel.isError)) ? <Card><CardContent className="flex flex-col items-center gap-3 py-10 text-center"><AlertCircle className="h-8 w-8 text-destructive" /><p>{es ? "No se pudieron cargar todos tus documentos." : "We could not load all documents."}</p><Button variant="outline" onClick={() => { void types.refetch(); void docs.refetch(); void vehicles.refetch(); void personnel.refetch(); }}>{es ? "Reintentar" : "Retry"}</Button></CardContent></Card>
      : <section className="space-y-6">
        {documentCards.map(({ type, vehicle, targetEntries, current, acceptsUpload }) => {
            return <Card key={`${type.id}-${vehicle?.id || "company"}`} data-testid={`document-target-${type.id}-${vehicle?.id || "company"}`} className="overflow-hidden">
              <CardHeader className="flex flex-row items-start justify-between gap-3 pb-3"><div><CardTitle className="flex flex-wrap items-center gap-2 text-base">{name(type)}{type.isRequired && type.handlingMode === "review" && <Badge variant="outline">{es ? "Obligatorio" : "Required"}</Badge>}<Badge variant="outline">{type.handlingMode === "private" ? (es ? "Interno" : "Internal") : (es ? "Revisión de U-Storage" : "U-Storage review")}</Badge></CardTitle><CardDescription>{targetName(type.scope, vehicle)} {type.requiresExpiry && `· ${es ? "Fecha de vencimiento requerida" : "Expiration date required"}`}</CardDescription></div>
                {canManage && acceptsUpload && <Button size="sm" variant="outline" data-testid={`document-upload-${type.id}-${vehicle?.id || "company"}`} onClick={() => openUpload(type, type.scope === "vehicle" ? vehicle?.id || null : null, type.scope === "personnel" ? vehicle?.id || null : null)}><Upload className="mr-1.5 h-4 w-4" />{current ? (es ? "Renovar versión" : "Renew version") : (es ? "Subir" : "Upload")}</Button>}</CardHeader>
              <CardContent className="space-y-3">
                {!current && <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{es ? "Aún no hay un archivo para este destino." : "No file for this target yet."}{!type.isActive && <p className="mt-1 text-xs">{es ? "Tipo archivado · solo consulta" : "Archived type · view only"}</p>}{type.handlingMode === "review" && type.isRequired && <p className="mt-1 text-xs">{es ? "Requerido para revisión" : "Required for review"}</p>}</div>}
                {current && <div className="rounded-lg bg-muted/50 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2"><div className="flex min-w-0 items-center gap-2"><FileText className="h-5 w-5 shrink-0 text-action" /><div className="min-w-0"><p className="truncate text-sm font-medium">{current.fileName}</p><p className="text-xs text-muted-foreground">{new Date(current.uploadedAt || current.createdAt).toLocaleDateString(es ? "es-MX" : "en-US")} {current.fileSize ? `· ${(current.fileSize / 1024).toFixed(0)} KB` : ""}</p></div></div><div className="flex flex-wrap gap-1.5"><Badge variant={current.handlingMode === "private" || type.handlingMode === "private" ? "secondary" : current.status === "approved" ? "default" : "outline"}>{current.handlingMode === "private" || type.handlingMode === "private" ? (es ? "Guardado · interno" : "Saved · internal") : current.status === "approved" ? (es ? "Aprobado" : "Approved") : current.status === "rejected" ? (es ? "Rechazado" : "Rejected") : current.status === "changes_requested" ? (es ? "Cambios solicitados" : "Changes requested") : current.status === "submitted" ? (es ? "En revisión" : "Under review") : (es ? "Pendiente" : "Pending")}</Badge>
                    {current.expiresOn && <Badge variant="outline" className={expiredState(current.expiresOn) === "expired" ? "border-red-300 text-red-800" : expiredState(current.expiresOn) === "expiring" ? "border-amber-300 text-amber-800" : ""}>{expiredState(current.expiresOn) === "expired" ? (es ? "Vencido" : "Expired") : expiredState(current.expiresOn) === "expiring" ? (es ? "Vence pronto" : "Expiring soon") : `${es ? "Vence" : "Expires"} ${current.expiresOn}`}</Badge>}</div></div>
                  {current.reviewNote && <p className="mt-2 rounded border-l-2 border-destructive bg-background p-2 text-sm">{current.reviewNote}</p>}
                  <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => window.open(`/api/mover/documents/${current.id}/file?partnerCompany=${encodeURIComponent(active?.company.id || "")}`, "_blank", "noopener,noreferrer")}><Eye className="mr-1 h-4 w-4" />{es ? "Ver" : "View"}</Button><Button size="sm" variant="outline" onClick={() => window.open(`/api/mover/documents/${current.id}/file?download=1&partnerCompany=${encodeURIComponent(active?.company.id || "")}`, "_blank", "noopener,noreferrer")}><Download className="mr-1 h-4 w-4" />{es ? "Descargar" : "Download"}</Button>
                {current.handlingMode === "private" && canManage && reviewRequirements.some(t => t.scope === (current.scope || "company")) && <Button size="sm" variant="outline" onClick={() => { setSharingSource(current); setSharingCompanyId(scopeId || ""); setReviewType(""); setReviewExpiry(""); }}><Eye className="mr-1 h-4 w-4" />{es ? "Usar para un requisito" : "Use for a requirement"}</Button>}
                    {current.handlingMode === "private" && canManage && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => { if (window.confirm(es ? "¿Eliminar este registro privado y sus versiones?" : "Delete this private record and its versions?")) remove.mutate({ id: current.id, expectedCompanyId: scopeId || "" }); }}><Trash2 className="h-4 w-4" /></Button>}</div>
                  {current.handlingMode !== "private" && current.status === "rejected" && <p className="mt-2 text-sm text-destructive">{es ? "Revisa la nota y carga una nueva versión." : "Review the note and upload a new version."}</p>}
                  {current.handlingMode !== "private" && current.status === "changes_requested" && <p className="mt-2 text-sm text-amber-800">{es ? "Se solicitaron cambios. Revisa la nota y carga una versión actualizada." : "Changes were requested. Review the note and upload an updated version."}</p>}
                  <DocumentHistory documentId={current.id} isSpanish={es} />
                </div>}
                {targetEntries.filter(historic).map(old => <div key={old.id} className="rounded-lg border p-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><span className="truncate">{old.fileName}</span><Badge variant="outline">{es ? "Versión anterior" : "Previous version"} · {old.status}</Badge></div><div className="mt-2 flex gap-2"><Button size="sm" variant="ghost" onClick={() => window.open(`/api/mover/documents/${old.id}/file?partnerCompany=${encodeURIComponent(active?.company.id || "")}`, "_blank", "noopener,noreferrer")}><Eye className="mr-1 h-4 w-4" />{es ? "Ver" : "View"}</Button><DocumentHistory documentId={old.id} isSpanish={es} /></div></div>)}
              </CardContent>
            </Card>;
        })}
        {documentCards.length === 0 && <Card><CardContent className="py-12 text-center"><FileCheck2 className="mx-auto h-9 w-9 text-muted-foreground" /><h2 className="mt-3 font-semibold">{es ? "Sin registros para estos filtros" : "No records match these filters"}</h2><p className="mt-1 text-sm text-muted-foreground">{es ? "Cambia los filtros para ver los tipos disponibles." : "Adjust filters to see available document types."}</p></CardContent></Card>}
       </section>}
      </TabsContent>
    </Tabs>
    {sharingSource && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true"><Card className="w-full max-w-lg"><CardHeader><CardTitle>{es ? "Cumplir un requisito de U-Storage" : "Fulfill a U-Storage requirement"}</CardTitle><CardDescription>{es ? "Selecciona un requisito definido por U-Storage. Se enviará una copia a revisión; el original interno se conserva. Las decisiones quedarán en el historial." : "Select a requirement defined by U-Storage. A copy will be sent for review; the internal original is retained. Review decisions remain in history."}</CardDescription></CardHeader><CardContent className="space-y-3"><Label>{es ? "Requisito de U-Storage" : "U-Storage requirement"}</Label><Select value={reviewType} onValueChange={setReviewType}><SelectTrigger aria-label={es ? "Requisito de U-Storage" : "U-Storage requirement"}><SelectValue placeholder={es ? "Selecciona requisito" : "Select requirement"} /></SelectTrigger><SelectContent>{reviewRequirements.filter(t => t.scope === (sharingSource.scope || "company")).map(t => <SelectItem value={t.id} key={t.id}>{name(t)}</SelectItem>)}</SelectContent></Select><Label>{es ? "Vencimiento" : "Expiration"}{availableTypes.find(t => t.id === reviewType)?.requiresExpiry ? " *" : ` · ${es ? "opcional" : "optional"}`}</Label><Input type="date" value={reviewExpiry} onChange={e => setReviewExpiry(e.target.value)} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setSharingSource(null)}>{es ? "Cancelar" : "Cancel"}</Button><Button disabled={!reviewRequirements.some(t => t.id === reviewType) || submitCopy.isPending || Boolean(availableTypes.find(t => t.id === reviewType)?.requiresExpiry && !reviewExpiry)} onClick={() => submitCopy.mutate()}>{submitCopy.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}{es ? "Enviar a U-Storage" : "Send to U-Storage"}</Button></div></CardContent></Card></div>}
  </main></DashboardLayout>;
}
