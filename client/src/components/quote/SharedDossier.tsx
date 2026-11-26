import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FileText, Image as ImageIcon, LockKeyhole, Paperclip, RefreshCw, Upload } from "lucide-react";
import type { DossierItem, DossierPage, DossierProvenance } from "@shared/dossier";
import { DOSSIER_SECTIONS } from "@shared/dossier";
import { SERVICE_LIFECYCLE } from "@shared/serviceLifecycle";
import { COMMERCIAL_LABELS } from "@shared/quoteLifecycle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PlatformSelect } from "@/components/ui/platform-select";

type Lang = "es" | "en";
type Props = {
  quoteId: string;
  accessKey: string;
  serviceId?: string;
  lang: Lang;
  active?: boolean;
  section?: "history" | "inventory";
  expectedReviewVersion?: number;
  onChanged?: () => void;
};
type Filters = { type: string; origin: string; stage: string; section: string; module: string; kind: "files" | "documents" };
const defaultFilters: Filters = { type: "", origin: "", stage: "", section: "", module: "", kind: "files" };
const MAX_FILE_SIZE = 10 * 1024 * 1024;

function makeKey() {
  return crypto.randomUUID();
}

function bytesLabel(bytes: number | null, lang: Lang) {
  if (bytes == null) return lang === "es" ? "Tamaño no disponible" : "Size unavailable";
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function DossierThumbnail({ src, name, lang }: { src: string; name: string; lang: Lang }) {
  const [failed, setFailed] = useState(false);
  return failed ? <span role="status" className="p-3 text-sm text-[#776a79]">{lang === "es" ? "Miniatura no disponible. Abre el archivo original." : "Thumbnail unavailable. Open the original file."}</span>
    : <img src={src} alt={name} loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-contain" />;
}

function safeContentHref(value: string, download = false) {
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    if (download) url.searchParams.set("download", "1");
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return null; }
}

function Provenance({ provenance, historicalActorId, lang }: { provenance: DossierProvenance | null; historicalActorId?: string | null; lang: Lang; section: "history" | "inventory" }) {
  const es = lang === "es";
  if (!provenance) return <div className="mt-2 space-y-1 text-xs text-[#776a79]">
    <p>{es ? "Origen histórico no registrado" : "Historical origin not recorded"}</p>
    {historicalActorId && <p>{es ? "Autor histórico" : "Historical uploader"}: {historicalActorId}</p>}
  </div>;
  const stageLabel = provenance.commercialStage
    ? COMMERCIAL_LABELS[provenance.commercialStage as keyof typeof COMMERCIAL_LABELS]?.[lang] || provenance.commercialStage
    : (es ? "Origen histórico no registrado" : "Historical origin not recorded");
  const serviceStage = provenance.serviceStage
    ? SERVICE_LIFECYCLE.find(item => item.key === provenance.serviceStage)?.[lang] || provenance.serviceStage
    : null;
  const actor = provenance.operation === "generation" && provenance.system
    ? provenance.actorName || provenance.actorId
      ? `${es ? "Sistema, solicitado por" : "System, requested by"} ${provenance.actorName || provenance.actorId}`
      : (es ? "Sistema" : "System")
    : provenance.actorName || provenance.actorId || historicalActorId || (provenance.system ? (es ? "Sistema" : "System") : (es ? "Autor histórico no registrado" : "Historical uploader not recorded"));
  const materialOrigin = provenance.materialOrigin || (provenance.operation === "upload"
    ? (es ? "No declarado" : "Undeclared")
    : (es ? "Origen histórico no registrado" : "Historical origin not recorded"));
  const fields: Array<[string, string | null]> = [
    [es ? "Operación" : "Operation", provenance.operation === "upload" ? (es ? "Carga" : "Upload") : (es ? "Generación" : "Generation")],
    [es ? "Módulo" : "Module", provenance.module === "quote" ? (es ? "Cotización" : "Quote") : (es ? "Servicio" : "Service")],
    [es ? "Etapa comercial almacenada" : "Stored commercial stage", stageLabel],
    ...(provenance.workQueueStage && provenance.workQueueStage !== provenance.commercialStage
      ? [[es ? "Etapa de cola de trabajo" : "Work queue stage", provenance.workQueueStage] as [string, string]] : []),
    ...(serviceStage ? [[es ? "Etapa de servicio" : "Service stage", serviceStage] as [string, string]] : []),
    [es ? "Sección" : "Section", DOSSIER_SECTIONS[provenance.section as keyof typeof DOSSIER_SECTIONS]?.[lang] || provenance.section || (es ? "Origen histórico no registrado" : "Historical origin not recorded")],
    [es ? "Actor" : "Actor", actor],
    [es ? "Hora registrada" : "Recorded at", provenance.createdAt ? `${new Date(provenance.createdAt).toLocaleString(es ? "es-MX" : "en-US", { timeZone: provenance.timezone || undefined })} · ${provenance.timezone}` : "—"],
    [es ? "Origen material" : "Material origin", materialOrigin],
  ];
  const sourceHref = provenance.module === "quote"
    ? `/admin/dashboard/quotes/${encodeURIComponent(provenance.originRecordId)}`
    : `/admin/dashboard/services/${encodeURIComponent(provenance.originRecordId)}`;
  return <>
    <dl className="mt-2 grid gap-x-4 gap-y-1 border-t border-[#eee7ef] pt-2 text-xs sm:grid-cols-2">
      {fields.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-[#827684]">{label}</dt><dd className="break-words font-medium text-[#493d4d]">{value || "—"}</dd></div>)}
    </dl>
    <a href={sourceHref} className="mt-2 inline-flex min-h-9 items-center rounded-md px-2 text-xs font-semibold text-[#60496a] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]">
      {es ? "Abrir registro de origen" : "Open source record"}
    </a>
  </>;
}

function accessScope(value: string) {
  let hash = 0;
  for (const character of value || "") hash = Math.imul(hash, 31) + character.charCodeAt(0) | 0;
  return hash.toString(36);
}

export function SharedDossier(props: Props) {
  return <Dossier key={`${props.quoteId}:${accessScope(props.accessKey)}`} {...props} />;
}

function Dossier({ quoteId, accessKey, serviceId, lang, active = true, section = "history", expectedReviewVersion, onChanged }: Props) {
  const es = lang === "es";
  const queryClient = useQueryClient();
  const storageKey = `shared-dossier-filters:${quoteId}:${accessScope(accessKey)}`;
  const [filters, setFilters] = useState<Filters>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      return saved ? { ...defaultFilters, ...JSON.parse(saved) } : defaultFilters;
    } catch { return defaultFilters; }
  });
  const [storageUnavailable, setStorageUnavailable] = useState(() => {
    try { void sessionStorage.getItem(storageKey); return false; } catch { return true; }
  });
  const kind = filters.kind;
  const [offset, setOffset] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [materialOrigin, setMaterialOrigin] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [requestKey, setRequestKey] = useState("");
  const [fileInputKey, setFileInputKey] = useState(0);
  const base = section === "inventory" ? `/api/admin/quotes/${encodeURIComponent(quoteId)}/dossier/review`
    : serviceId ? `/api/admin/services/${encodeURIComponent(serviceId)}/dossier`
      : `/api/admin/quotes/${encodeURIComponent(quoteId)}/dossier`;
  const params = new URLSearchParams({ kind, offset: String(offset), limit: "24" });
  if (filters.type) params.set("type", filters.type);
  if (filters.origin) params.set("origin", filters.origin);
  if (filters.stage) params.set("stage", filters.stage);
  if (filters.section) params.set("section", filters.section);
  if (filters.module) params.set("module", filters.module);
  const queryKey = [base, accessKey, params.toString()];
  const query = useQuery<DossierPage>({
    queryKey,
    enabled: active && !!quoteId && (!serviceId || section === "history"),
    queryFn: async () => {
      const response = await fetch(`${base === `/api/admin/quotes/${encodeURIComponent(quoteId)}/dossier/review` ? `/api/admin/quotes/${encodeURIComponent(quoteId)}/dossier` : base}?${params}`, {
        credentials: "include", headers: { Accept: "application/json" },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || (es ? "No se pudo cargar el expediente." : "Could not load the dossier."));
      if (!Array.isArray(body.items) || !Array.isArray(body.unavailable) || typeof body.canUpload !== "boolean")
        throw new Error(es ? "La respuesta del expediente no es válida. Reintenta." : "The dossier response is invalid. Please retry.");
      return body as DossierPage;
    },
  });
  const items = query.data?.items || [];
  const stages = useMemo(() => [...new Set([...Object.keys(COMMERCIAL_LABELS), ...SERVICE_LIFECYCLE.map(s => s.key),
    ...items.flatMap(item => [item.provenance?.commercialStage, item.provenance?.serviceStage]).filter((value): value is string => !!value)])], [items]);
  const origins = useMemo(() => [...new Set(items.map(item => item.provenance?.materialOrigin).filter((value): value is string => !!value))], [items]);
  const sections = Object.keys(DOSSIER_SECTIONS);

  const updateFilters = (next: Filters) => {
    setFilters(next);
    setOffset(0);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
      setStorageUnavailable(false);
    } catch { setStorageUnavailable(true); }
  };
  const chooseFile = (next: File | null) => {
    setFile(next);
    setRequestKey(next ? makeKey() : "");
    setUploadError("");
  };
  const upload = async () => {
    const pageData = query.data;
    if (!file || !pageData?.canUpload) return;
    if (file.size > MAX_FILE_SIZE) {
      setUploadError(es ? "El archivo supera el límite de 10 MB." : "The file exceeds the 10 MB limit.");
      return;
    }
    setUploading(true);
    setUploadError("");
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error(es ? "No se pudo leer el archivo." : "Could not read the file."));
        reader.onload = () => {
          const result = String(reader.result || "");
          resolve(result.slice(result.indexOf(",") + 1));
        };
        reader.readAsDataURL(file);
      });
      const payload: Record<string, unknown> = {
        fileName: file.name, mimeType: file.type || "application/octet-stream", fileSize: file.size, dataBase64,
        key: requestKey || makeKey(),
      };
      if (!serviceId || section === "inventory") payload.expectedReviewVersion = expectedReviewVersion ?? pageData.quoteReviewVersion;
      if (materialOrigin.trim()) payload.materialOrigin = materialOrigin.trim();
      const response = await fetch(base, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || (es ? "No se pudo guardar el archivo." : "Could not save the file."));
      chooseFile(null);
      setMaterialOrigin("");
      setFileInputKey(value => value + 1);
      await queryClient.invalidateQueries({ predicate: query => typeof query.queryKey[0] === "string" &&
        (query.queryKey[0].includes("/dossier") || query.queryKey[0] === `/api/admin/quotes/${quoteId}/timeline`) });
      if (!serviceId) await queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      onChanged?.();
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : (es ? "No se pudo guardar el archivo." : "Could not save the file."));
    } finally { setUploading(false); }
  };
  const shownItems = items;
  const filter = (label: string, value: string, options: string[], onValue: (value: string) => void) => (
    <label className="grid min-w-0 gap-1 text-xs font-medium text-[#625765]">
      <span>{label}</span>
      <PlatformSelect className="h-10 min-w-0 rounded-md border border-[#d9ced9] bg-white px-2 text-sm text-[#342b36] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]" value={value} onChange={event => onValue(event.target.value)}>
        <option value="">{es ? "Todos" : "All"}</option>
        {[...new Set([...options, ...(value && !options.includes(value) ? [value] : [])])].map(option => <option key={option} value={option}>{DOSSIER_SECTIONS[option as keyof typeof DOSSIER_SECTIONS]?.[lang] || COMMERCIAL_LABELS[option as keyof typeof COMMERCIAL_LABELS]?.[lang] || SERVICE_LIFECYCLE.find(s => s.key === option)?.[lang] || ({ image: es ? "Imágenes" : "Images", other: es ? "Otros archivos" : "Other files" } as Record<string, string>)[option] || option}</option>)}
      </PlatformSelect>
    </label>
  );

  return <section className="min-w-0 space-y-4 rounded-xl border border-[#d9ced9] bg-[#fffdfa] p-4 shadow-sm [overflow-wrap:anywhere] [&_button]:h-auto [&_button]:min-h-10 [&_button]:max-w-full [&_button]:whitespace-normal sm:p-5" aria-label={es ? "Expediente compartido" : "Shared dossier"} data-testid="shared-dossier">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#f1eaf2] text-[#684d70]"><LockKeyhole className="h-5 w-5" /></span>
        <div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-[.15em] text-[#78687b]">{es ? "Evidencia con procedencia" : "Evidence with provenance"}</p>
          <h2 className="mt-1 text-lg font-semibold text-[#342b36]">{es ? "Expediente compartido" : "Shared dossier"}</h2>
          <p className="mt-1 max-w-2xl text-sm text-[#776a79]">{es ? "Cada archivo conserva quién lo registró, cuándo y en qué contexto; el origen no se infiere desde el navegador." : "Every file keeps who recorded it, when, and in which context; origin is never inferred in the browser."}</p>
        </div>
      </div>
    </header>
    <div className="flex flex-wrap gap-2" role="tablist" aria-label={es ? "Tipo de evidencia" : "Evidence type"}>
      <Button type="button" role="tab" aria-selected={kind === "files"} variant={kind === "files" ? "default" : "outline"} onClick={() => updateFilters({ ...filters, kind: "files" })}><ImageIcon className="mr-2 h-4 w-4" />{es ? "Fotos y archivos" : "Photos & files"}</Button>
      <Button type="button" role="tab" aria-selected={kind === "documents"} variant={kind === "documents" ? "default" : "outline"} onClick={() => updateFilters({ ...filters, kind: "documents" })}><FileText className="mr-2 h-4 w-4" />{es ? "Documentos" : "Documents"}</Button>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {filter(es ? "Tipo" : "Type", filters.type, ["image", "other"], value => updateFilters({ ...filters, type: value }))}
      {filter(es ? "Origen material" : "Material origin", filters.origin, origins, value => updateFilters({ ...filters, origin: value }))}
      {filter(es ? "Etapa almacenada" : "Stored stage", filters.stage, stages, value => updateFilters({ ...filters, stage: value }))}
      {filter(es ? "Sección registrada" : "Recorded section", filters.section, sections, value => updateFilters({ ...filters, section: value }))}
      <label className="grid min-w-0 gap-1 text-xs font-medium text-[#625765]">
        <span>{es ? "Módulo" : "Module"}</span>
        <PlatformSelect className="h-10 rounded-md border border-[#d9ced9] bg-white px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]" value={filters.module} onChange={event => updateFilters({ ...filters, module: event.target.value })}>
          <option value="">{es ? "Todos" : "All"}</option><option value="quote">{es ? "Cotización" : "Quote"}</option><option value="service">{es ? "Servicio" : "Service"}</option>
        </PlatformSelect>
      </label>
    </div>
    {storageUnavailable && <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950">{es ? "El almacenamiento de sesión no está disponible; los filtros solo se conservarán mientras esta vista permanezca abierta." : "Session storage is unavailable; filters will only persist while this view remains open."}</p>}
    {query.isLoading ? <div aria-label={es ? "Cargando expediente" : "Loading dossier"} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {[0, 1, 2].map(value => <div key={value} className="h-36 animate-pulse rounded-lg bg-[#f1eaf2]" />)}
    </div> : query.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#e7c5bd] bg-[#fbefeb] p-4 text-sm text-[#713b33]">
      <p className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{query.error instanceof Error ? query.error.message : (es ? "No se pudo cargar el expediente." : "Could not load the dossier.")}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{es ? "Reintentar" : "Retry"}</Button>
    </div> : <>
      {!!query.data?.unavailable.length && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{es ? "Parte del historial no está disponible en este entorno (no equivale a una carpeta vacía): " : "Some history is unavailable in this environment (not the same as an empty folder): "}{query.data.unavailable.join(", ")}</p>}
      {shownItems.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shownItems.map((item: DossierItem) => {
          const image = ["image/jpeg", "image/png", "image/webp"].includes(item.mimeType.toLowerCase());
          const contentHref = safeContentHref(item.contentUrl);
          const downloadHref = safeContentHref(item.contentUrl, true);
          const thumbnail = image && item.thumbnailUrl ? safeContentHref(item.thumbnailUrl) : null;
          return <article key={item.id} className={`min-w-0 overflow-hidden rounded-lg border border-[#e1d9e2] bg-white p-3 ${image ? "" : "sm:col-span-2 xl:col-span-3"}`} data-testid={`dossier-item-${item.id}`}>
            {image && <div className="mb-3 grid h-40 place-items-center overflow-hidden rounded-md bg-[#f6f2f6]">
              {thumbnail && contentHref ? <a href={contentHref} target="_blank" rel="noreferrer" aria-label={`${es ? "Ampliar" : "View full size"}: ${item.fileName}`} className="grid h-full w-full place-items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#714e79]"><DossierThumbnail src={thumbnail} name={item.fileName} lang={lang} /></a> : <ImageIcon className="h-8 w-8 text-[#8b7b8f]" />}
            </div>}
            <div className="flex min-w-0 items-start gap-2">
              {image ? <ImageIcon className="mt-0.5 h-4 w-4 shrink-0 text-[#755f7b]" /> : <Paperclip className="mt-0.5 h-4 w-4 shrink-0 text-[#755f7b]" />}
              <div className="min-w-0 flex-1"><h3 className="break-words text-sm font-semibold text-[#342b36]">{item.fileName}</h3><p className="mt-1 text-xs text-[#776a79]">{bytesLabel(item.fileSize, lang)}{item.createdAt ? ` · ${new Date(item.createdAt).toLocaleString(es ? "es-MX" : "en-US", { timeZone: item.provenance?.timezone || "UTC" })} · ${item.provenance?.timezone || "UTC"}` : ""}{item.version ? ` · v${item.version}` : ""}</p></div>
            </div>
            {item.documentState && <p className="mt-2 text-xs text-[#776a79]">{es ? "Estado" : "State"}: {({
              historical_pdf: { es: "PDF histórico", en: "Historical PDF" },
              prepared_original: { es: "Preparación original, antes del vínculo de pago", en: "Original preparation, before payment binding" },
              prepared: { es: "Preparado · no acredita envío", en: "Prepared · not proof of sending" },
              sent: { es: "Enviado", en: "Sent" }, superseded: { es: "Sustituido", en: "Superseded" },
              historical: { es: "Histórico", en: "Historical" },
            } as Record<string, Record<Lang, string>>)[item.documentState]?.[lang] || item.documentState}</p>}
            <Provenance provenance={item.provenance} historicalActorId={item.historicalActorId} lang={lang} section={section} />
            <div className="mt-3 flex flex-wrap gap-2">
              {contentHref && <a className="inline-flex min-h-10 items-center rounded-md border border-[#d9ced9] px-3 text-sm font-medium text-[#55435c] hover:bg-[#f7f1f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]" href={contentHref} target="_blank" rel="noreferrer">{es ? "Abrir" : "Open"}</a>}
              {downloadHref && <a className="inline-flex min-h-10 items-center rounded-md border border-[#d9ced9] px-3 text-sm font-medium text-[#55435c] hover:bg-[#f7f1f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]" href={downloadHref}>{es ? "Descargar" : "Download"}</a>}
            </div>
          </article>;
        })}
      </div> : <div className="flex min-h-36 flex-col items-center justify-center rounded-lg border border-dashed border-[#d9ced9] bg-[#fbf9fb] px-5 py-7 text-center">
        <FileText className="h-7 w-7 text-[#806f85]" /><p className="mt-2 font-semibold text-[#493d4d]">{es ? "No hay evidencia en esta vista" : "No evidence in this view"}</p>
        <p className="mt-1 max-w-lg text-sm text-[#776a79]">{es ? "Una lista vacía es distinta de los elementos históricos que no están disponibles." : "An empty list is different from historical items that are unavailable."}</p>
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eee7ef] pt-3">
        <p className="text-xs text-[#776a79]">{es ? "Versión de revisión" : "Review version"}: {query.data?.quoteReviewVersion ?? "—"}</p>
        <div className="flex gap-2"><Button type="button" variant="outline" size="sm" onClick={() => setOffset(Math.max(0, offset - 24))} disabled={!offset}>{es ? "Anterior" : "Previous"}</Button><Button type="button" variant="outline" size="sm" onClick={() => setOffset(query.data?.nextOffset ?? offset)} disabled={query.data?.nextOffset == null}>{es ? "Siguiente" : "Next"}</Button></div>
      </div>
    </>}
    {query.data?.canUpload && <div className="rounded-lg border border-[#d9ced9] bg-[#fbf9fb] p-4">
      <h3 className="font-semibold text-[#493d4d]">{es ? "Agregar evidencia" : "Add evidence"}</h3>
      <p className="mt-1 text-xs text-[#776a79]">{es ? "Un archivo de hasta 10 MB. El servidor valida el formato y registra la procedencia." : "One file up to 10 MB. The server validates its format and records provenance."}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium text-[#493d4d]">{es ? "Archivo" : "File"}
          <Input key={fileInputKey} type="file" disabled={uploading} accept="image/jpeg,image/png,image/webp,application/pdf,text/plain,text/csv,.docx,.xlsx" onChange={event => chooseFile(event.target.files?.[0] || null)} />
        </label>
        <label className="grid gap-1 text-sm font-medium text-[#493d4d]">{es ? "Origen material (opcional)" : "Material origin (optional)"}
          <Input value={materialOrigin} disabled={uploading} maxLength={120} onChange={event => { setMaterialOrigin(event.target.value); setRequestKey(makeKey()); }} placeholder={es ? "Ej. fotos recibidas por correo" : "e.g. photos received by email"} />
        </label>
      </div>
      {file && <p className="mt-2 break-words text-xs text-[#776a79]">{file.name} · {bytesLabel(file.size, lang)}</p>}
      {uploadError && <div role="alert" className="mt-3 rounded-md border border-[#e7c5bd] bg-[#fbefeb] p-3 text-sm text-[#713b33]">{uploadError}</div>}
      <Button type="button" className="mt-3" onClick={() => void upload()} disabled={!file || uploading || ((!serviceId || section === "inventory") && expectedReviewVersion == null && query.data?.quoteReviewVersion == null)}>
        {uploading ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}{uploading ? (es ? "Guardando…" : "Saving…") : (es ? "Guardar archivo" : "Save file")}
      </Button>
    </div>}
  </section>;
}

export default SharedDossier;
