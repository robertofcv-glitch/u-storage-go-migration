import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, FileText, Film, Image as ImageIcon, LockKeyhole, Paperclip, Play, RefreshCw, Upload, X } from "lucide-react";
import type { DossierItem, DossierPage, DossierProvenance } from "@shared/dossier";
import { DOSSIER_SECTIONS } from "@shared/dossier";
import { SERVICE_LIFECYCLE } from "@shared/serviceLifecycle";
import { COMMERCIAL_LABELS } from "@shared/quoteLifecycle";
import { Button } from "@/components/ui/button";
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
  compact?: boolean;
  readOnly?: boolean;
  onOpenHistory?: () => void;
};
type Filters = { type: string; origin: string; stage: string; section: string; module: string; kind: "files" | "documents" };
const defaultFilters: Filters = { type: "", origin: "", stage: "", section: "", module: "", kind: "files" };
const MAX_FILE_SIZE = 10 * 1024 * 1024;
function uploadMime(file: File) {
  const extensions: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
    mp4: "video/mp4", webm: "video/webm",
    pdf: "application/pdf", txt: "text/plain", csv: "text/csv",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  return file.type || extensions[file.name.split(".").pop()?.toLowerCase() || ""] || "application/octet-stream";
}
const allowedMimes = new Set(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm", "application/pdf", "text/plain", "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
const MAX_QUEUE_FILES = 10;
const MAX_QUEUE_SIZE = 50 * 1024 * 1024;
type QueuedFile = { id: string; file: File; previewUrl?: string; progress: number; status: "ready" | "uploading" | "done" | "failed" | "invalid"; error?: string };
type VideoUploadConfig = { enabled: boolean; inputBytes: number; outputBytes: number; legacyBytes: number; durationSeconds: number; reason: string };
type VideoJobState = "receiving" | "processing" | "ready" | "saving" | "saved" | "failed" | "cancelled";
type VideoJob = { jobId?: string; state: VideoJobState; progress: number; resultBytes?: number; message?: string };
type VideoJobResponse = { jobId: string; state: VideoJobState; sourceBytes?: number; resultBytes?: number; message?: string; quoteReviewVersion?: number };
const VIDEO_MIMES = new Set(["video/mp4", "video/webm"]);

function makeKey() {
  return crypto.randomUUID();
}

function bytesLabel(bytes: number | null, lang: Lang) {
  if (bytes == null) return lang === "es" ? "Tamaño no disponible" : "Size unavailable";
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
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

function uploadBinary(base: string, entry: QueuedFile, expectedReviewVersion: number | undefined, onProgress: (value: number) => void) {
  return new Promise<{ quoteReviewVersion?: number }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", base);
    xhr.withCredentials = true;
    xhr.timeout = 120_000;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("X-Dossier-Metadata", encodeURIComponent(JSON.stringify({
      fileName: entry.file.name, mimeType: uploadMime(entry.file), fileSize: entry.file.size,
      key: entry.id, expectedReviewVersion,
    })));
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100));
    };
    xhr.onerror = () => reject(new Error("NETWORK"));
    xhr.ontimeout = () => reject(new Error("NETWORK"));
    xhr.onabort = () => reject(new Error("NETWORK"));
    xhr.onload = () => {
      let body: Record<string, unknown> = {};
      try { body = JSON.parse(xhr.responseText || "{}"); } catch { /* response may be empty */ }
      if (xhr.status < 200 || xhr.status >= 300) {
        const error = new Error(typeof body.message === "string" ? body.message : xhr.statusText);
        (error as Error & { status?: number }).status = xhr.status;
        reject(error);
      } else resolve({ quoteReviewVersion: typeof body.quoteReviewVersion === "number" ? body.quoteReviewVersion : undefined });
    };
    xhr.send(entry.file);
  });
}

function sendVideoBinary(url: string, file: File, onProgress: (value: number) => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.open("PUT", url);
    xhr.withCredentials = true;
    xhr.timeout = 0;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-Dossier-Metadata", "video");
    xhr.setRequestHeader("Accept", "application/json");
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100)); };
    xhr.onerror = () => reject(new Error("NETWORK"));
    xhr.ontimeout = () => reject(new Error("NETWORK"));
    xhr.onabort = () => reject(new Error("CANCELLED"));
    xhr.onload = () => {
      if (xhr.status !== 202) {
        let body: Record<string, unknown> = {};
        try { body = JSON.parse(xhr.responseText || "{}"); } catch { /* malformed error response */ }
        reject(new Error(typeof body.message === "string" ? body.message : `HTTP_${xhr.status}`));
      } else resolve();
    };
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    xhr.send(file);
  });
}

async function readVideoJob(url: string, signal: AbortSignal): Promise<VideoJobResponse> {
  const response = await fetch(url, { credentials: "include", headers: { Accept: "application/json" }, signal });
  const body = await response.json().catch(() => ({})) as VideoJobResponse;
  if (!response.ok) throw new Error(body.message || `HTTP_${response.status}`);
  return body;
}

export function SharedDossier(props: Props) {
  return <Dossier key={`${props.quoteId}:${props.serviceId || "quote"}:${props.section || "history"}:${!!props.compact}:${accessScope(props.accessKey)}`} {...props} />;
}

function Dossier({ quoteId, accessKey, serviceId, lang, active = true, section = "history", expectedReviewVersion, onChanged, compact = false, readOnly = false, onOpenHistory }: Props) {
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
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [queueNotice, setQueueNotice] = useState("");
  const [uploading, setUploading] = useState(false);
  const [videoJobs, setVideoJobs] = useState<Record<string, VideoJob>>({});
  const [videoConsent, setVideoConsent] = useState<Record<string, boolean>>({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [playingItemId, setPlayingItemId] = useState<string | null>(null);
  const [playbackFailedId, setPlaybackFailedId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const videoJobsRef = useRef(videoJobs);
  videoJobsRef.current = videoJobs;
  const videoAborters = useRef(new Map<string, { abort: () => void }>());
  const reviewVersionRef = useRef<number | undefined>(expectedReviewVersion);
  const base = section === "inventory" ? `/api/admin/quotes/${encodeURIComponent(quoteId)}/dossier/review`
    : serviceId ? `/api/admin/services/${encodeURIComponent(serviceId)}/dossier`
      : `/api/admin/quotes/${encodeURIComponent(quoteId)}/dossier`;
  useEffect(() => () => {
    queueRef.current.forEach(entry => entry.previewUrl && URL.revokeObjectURL(entry.previewUrl));
    videoAborters.current.forEach(task => task.abort());
    Object.values(videoJobsRef.current).forEach(job => {
      if (job.jobId && job.state !== "saved" && job.state !== "cancelled") {
        void fetch(`${base}/video/${encodeURIComponent(job.jobId)}`, {
          method: "DELETE", credentials: "include", headers: { "Content-Type": "application/json" }, body: "{}",
        }).catch(() => undefined);
      }
    });
  }, []);
  const pageSize = compact ? 6 : 24;
  const params = new URLSearchParams({ offset: String(offset), limit: String(pageSize) });
  if (!compact) params.set("kind", kind);
  if (filters.type) params.set("type", filters.type);
  if (filters.origin) params.set("origin", filters.origin);
  if (filters.stage) params.set("stage", filters.stage);
  if (filters.section) params.set("section", filters.section);
  if (filters.module) params.set("module", filters.module);
  const mediaScope = `${base}?${params}`;
  useEffect(() => { setPlayingItemId(null); setPlaybackFailedId(null); }, [mediaScope, active]);
  const queryKey = [base, accessKey, params.toString()];
  const query = useQuery<DossierPage>({
    queryKey,
    enabled: active && !!quoteId && (!serviceId || section === "history"),
    retry: false,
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
  const videoUpload = (query.data as (DossierPage & { videoUpload?: VideoUploadConfig }) | undefined)?.videoUpload;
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
  const addFiles = (files: FileList | File[]) => {
    const legacyLimit = videoUpload?.legacyBytes ?? MAX_FILE_SIZE;
    const incoming = Array.from(files);
    const current = queueRef.current;
    const room = Math.max(0, MAX_QUEUE_FILES - current.length);
    const accepted = incoming.slice(0, room);
    let legacyTotal = current.filter(entry => entry.file.size <= legacyLimit).reduce((sum, entry) => sum + entry.file.size, 0);
    let videoTotal = current.filter(entry => entry.file.size > legacyLimit && VIDEO_MIMES.has(uploadMime(entry.file))).reduce((sum, entry) => sum + entry.file.size, 0);
    let allTotal = current.reduce((sum, entry) => sum + entry.file.size, 0);
    const additions = accepted.map(file => {
        const mime = uploadMime(file);
        const largeVideo = file.size > legacyLimit && (mime.startsWith("video/") || /\.(mp4|webm|mov)$/i.test(file.name));
        const issue = /\.(mov)$/i.test(file.name) || /hevc/i.test(mime)
          ? (es ? "Los videos MOV/HEVC de teléfono no son compatibles. Exporta una copia MP4 H.264/AAC o WebM VP8/VP9 con Opus/Vorbis antes de cargar." : "Phone MOV/HEVC videos are not supported. Export an MP4 H.264/AAC or WebM VP8/VP9 with Opus/Vorbis copy before uploading.")
          : !allowedMimes.has(mime) && !(largeVideo && VIDEO_MIMES.has(mime))
          ? (es ? "Formato no compatible. Usa JPG, PNG, WebP, MP4, WebM, PDF, DOCX, XLSX, TXT o CSV." : "Unsupported format. Use JPG, PNG, WebP, MP4, WebM, PDF, DOCX, XLSX, TXT or CSV.")
          : !file.size ? (es ? "El archivo está vacío." : "The file is empty.")
          : largeVideo && !videoUpload?.enabled
          ? (es ? "La carga de video grande no está habilitada; el límite actual es 10 MiB por archivo." : "Large-video upload is not enabled; the current limit is 10 MiB per file.")
          : largeVideo && file.size > (videoUpload?.inputBytes || 0)
          ? (es ? `Supera el límite de ${bytesLabel(videoUpload?.inputBytes || 0, lang)} por video.` : `Exceeds the ${bytesLabel(videoUpload?.inputBytes || 0, lang)} per-video limit.`)
          : largeVideo && !VIDEO_MIMES.has(mime)
          ? (es ? "Usa MP4 (H.264/AAC) o WebM (VP8/VP9, Opus/Vorbis)." : "Use MP4 (H.264/AAC) or WebM (VP8/VP9, Opus/Vorbis).")
          : !largeVideo && file.size > legacyLimit
          ? (es ? `Supera el límite de ${bytesLabel(legacyLimit, lang)} por archivo.` : `Exceeds the ${bytesLabel(legacyLimit, lang)} per-file limit.`)
          : largeVideo && videoTotal + file.size > (videoUpload?.inputBytes || 0) + MAX_QUEUE_SIZE
          ? (es ? "La cola de videos supera el límite total de 300 MiB." : "Video queue exceeds the 300 MiB total limit.")
          : videoUpload?.enabled && allTotal + file.size > videoUpload.inputBytes + MAX_QUEUE_SIZE
          ? (es ? "La cola supera el límite total de 300 MiB." : "Queue exceeds the 300 MiB total limit.")
          : !largeVideo && legacyTotal + file.size > MAX_QUEUE_SIZE
          ? (es ? "La cola supera el límite total de 50 MiB." : "Queue exceeds the 50 MiB total limit.")
            : undefined;
        if (largeVideo) videoTotal += file.size;
        else legacyTotal += file.size;
        allTotal += file.size;
        const previewUrl = !issue && file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
        return { id: makeKey(), file, previewUrl, progress: 0, status: issue ? "invalid" as const : "ready" as const, error: issue };
    });
    setQueue([...current, ...additions]);
    setQueueNotice(incoming.length > room ? (es ? "La cola admite hasta 10 archivos. Se omitieron los archivos adicionales." : "The queue holds up to 10 files. Additional files were skipped.") : "");
    if (fileInput.current) fileInput.current.value = "";
  };
  const removeFile = (id: string) => setQueue(current => {
    const entry = current.find(item => item.id === id);
    if (entry?.previewUrl) URL.revokeObjectURL(entry.previewUrl);
    return current.filter(item => item.id !== id);
  });
  const setEntry = (id: string, patch: Partial<QueuedFile>) => setQueue(current => current.map(entry => entry.id === id ? { ...entry, ...patch } : entry));
  const setVideoJob = (id: string, patch: Partial<VideoJob>) => setVideoJobs(current => {
    const next = { ...current, [id]: { ...(current[id] || { state: "receiving", progress: 0 }), ...patch } };
    videoJobsRef.current = next;
    return next;
  });
  const cancelVideo = async (entryId: string) => {
    if (videoJobsRef.current[entryId]?.state === "saving") return;
    const task = videoAborters.current.get(entryId);
    task?.abort();
    videoAborters.current.delete(entryId);
    const job = videoJobsRef.current[entryId];
    if (job?.jobId && job.state !== "saved") {
      try {
        const response = await fetch(`${base}/video/${encodeURIComponent(job.jobId)}`, {
          method: "DELETE", credentials: "include", headers: { "Content-Type": "application/json" }, body: "{}",
        });
        if (!response.ok) throw new Error("Cancellation not confirmed; check the dossier and retry cancellation.");
      } catch {
        setVideoJob(entryId, { state: "failed", message: es ? "Cancelación sin confirmar. Reintenta cancelar; el trabajo temporal caduca automáticamente." : "Cancellation not confirmed. Retry cancellation; temporary work expires automatically." });
        return;
      }
    }
    setVideoJob(entryId, { state: "cancelled", message: undefined });
  };
  const runVideo = async (entry: QueuedFile) => {
    const config = videoUpload;
    if (!config?.enabled || entry.status !== "ready" || !videoConsent[entry.id] || videoAborters.current.has(entry.id)) return;
    const version = reviewVersionRef.current ?? expectedReviewVersion ?? query.data?.quoteReviewVersion;
    if (version == null) return;
    const controller = new AbortController();
    videoAborters.current.set(entry.id, { abort: () => controller.abort() });
    setVideoJob(entry.id, { state: "receiving", progress: 0, message: undefined });
    try {
      const createResponse = await fetch(`${base}/video`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          fileName: entry.file.name, mimeType: uploadMime(entry.file), fileSize: entry.file.size,
          key: entry.id, expectedReviewVersion: version, consent: true,
        }),
      });
      const createBody = await createResponse.json().catch(() => ({})) as { jobId?: string; state?: VideoJobState; message?: string };
      if (!createResponse.ok || !createBody.jobId) throw new Error(createBody.message || `HTTP_${createResponse.status}`);
      const jobId = createBody.jobId;
      const jobUrl = `${base}/video/${encodeURIComponent(jobId)}`;
      setVideoJob(entry.id, { jobId, state: createBody.state || "receiving" });
      if (createBody.state === "saved") {
        setVideoJob(entry.id, { state: "saved", progress: 100 });
        setEntry(entry.id, { status: "done", progress: 100 });
        return;
      }
      if (!["processing", "ready", "saving"].includes(createBody.state || "")) {
        await sendVideoBinary(jobUrl, entry.file, progress => setVideoJob(entry.id, { state: "receiving", progress }), controller.signal);
      }
      while (!controller.signal.aborted) {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(resolve, 1000);
          controller.signal.addEventListener("abort", () => { window.clearTimeout(timer); reject(new Error("CANCELLED")); }, { once: true });
        });
        const status = await readVideoJob(jobUrl, controller.signal);
        setVideoJob(entry.id, { jobId, state: status.state, resultBytes: status.resultBytes, message: status.message });
        if (status.state === "ready" || status.state === "failed" || status.state === "cancelled" || status.state === "saved") {
          if (status.state === "saved") {
            setEntry(entry.id, { status: "done", progress: 100 });
            if (status.quoteReviewVersion != null) reviewVersionRef.current = status.quoteReviewVersion;
          }
          break;
        }
      }
    } catch (error) {
      if (!(error instanceof Error && error.message === "CANCELLED") && !controller.signal.aborted) {
        setVideoJob(entry.id, { state: "failed", message: error instanceof Error && error.message !== "NETWORK"
          ? error.message : (es ? "No se pudo completar la carga. Reintenta para continuar con la misma identidad." : "Upload could not be completed. Retry to continue with the same identity.") });
      }
    } finally {
      videoAborters.current.delete(entry.id);
    }
  };
  const commitVideo = async (entry: QueuedFile) => {
    const job = videoJobs[entry.id];
    if (!job?.jobId || job.state !== "ready") return;
    const version = reviewVersionRef.current ?? expectedReviewVersion ?? query.data?.quoteReviewVersion;
    if (version == null) return;
    setVideoJob(entry.id, { state: "saving", message: undefined });
    try {
      const response = await fetch(`${base}/video/${encodeURIComponent(job.jobId)}/commit`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ expectedReviewVersion: version }),
      });
      const body = await response.json().catch(() => ({})) as { message?: string; quoteReviewVersion?: number; version?: number };
      if (!response.ok) throw new Error(body.message || `HTTP_${response.status}`);
      const nextVersion = typeof body.quoteReviewVersion === "number" ? body.quoteReviewVersion
        : typeof body.version === "number" ? body.version : version + 1;
      reviewVersionRef.current = nextVersion;
      setVideoJob(entry.id, { state: "saved", message: undefined });
      setEntry(entry.id, { status: "done", progress: 100 });
      await queryClient.invalidateQueries({ predicate: cached => typeof cached.queryKey[0] === "string" &&
        (cached.queryKey[0].includes("/dossier") || cached.queryKey[0] === `/api/admin/quotes/${quoteId}/timeline`
          || cached.queryKey[0] === `/api/admin/services/${serviceId}`) });
      if (!serviceId) await queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      onChanged?.();
    } catch (error) {
      setVideoJob(entry.id, { state: "ready", message: error instanceof Error ? error.message : (es ? "No se pudo guardar el video optimizado." : "Could not save the optimized video.") });
      const refreshed = await query.refetch();
      if (refreshed.data?.quoteReviewVersion != null) reviewVersionRef.current = refreshed.data.quoteReviewVersion;
    }
  };
  const upload = async (retryOnlyFailed = false) => {
    if (!query.data?.canUpload || uploading) return;
    const candidates = queueRef.current.filter(entry => entry.file.size <= MAX_FILE_SIZE && (retryOnlyFailed ? entry.status === "failed" : entry.status === "ready"));
    if (!candidates.length) return;
    setUploading(true);
    let savedAny = false;
    let version = reviewVersionRef.current ?? expectedReviewVersion ?? query.data.quoteReviewVersion;
    for (const entry of candidates) {
      setEntry(entry.id, { status: "uploading", progress: 0, error: undefined });
      try {
        const result = await uploadBinary(base, entry, version,
          progress => setEntry(entry.id, { progress }));
        setEntry(entry.id, { status: "done", progress: 100 });
        savedAny = true;
        if (result.quoteReviewVersion != null) version = result.quoteReviewVersion;
        else if (version != null) version += 1;
        reviewVersionRef.current = version;
      } catch (error) {
        const status = (error as Error & { status?: number }).status;
        const message = error instanceof Error && error.message && error.message !== "NETWORK"
          ? error.message : (es ? "No se pudo guardar el archivo. Reintenta este archivo." : "Could not save this file. Retry this file.");
        setEntry(entry.id, { status: "failed", error: message });
        if (status === 409 || status === 412) {
          const refreshed = await query.refetch();
          if (refreshed.data?.quoteReviewVersion != null) reviewVersionRef.current = refreshed.data.quoteReviewVersion;
          break;
        }
      }
    }
    setUploading(false);
    if (savedAny) {
      await queryClient.invalidateQueries({ predicate: cached => typeof cached.queryKey[0] === "string" &&
        (cached.queryKey[0].includes("/dossier") || cached.queryKey[0] === `/api/admin/quotes/${quoteId}/timeline`
          || cached.queryKey[0] === `/api/admin/services/${serviceId}`) });
      if (!serviceId) await queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      onChanged?.();
    }
  };
  const shownItems = items;
  const filter = (label: string, value: string, options: string[], onValue: (value: string) => void) => (
    <label className="grid min-w-0 gap-1 text-xs font-medium text-[#625765]">
      <span>{label}</span>
      <PlatformSelect className="h-10 min-w-0 rounded-md border border-[#d9ced9] bg-white px-2 text-sm text-[#342b36] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]" value={value} onChange={event => onValue(event.target.value)}>
        <option value="">{es ? "Todos" : "All"}</option>
       {[...new Set([...options, ...(value && !options.includes(value) ? [value] : [])])].map(option => <option key={option} value={option}>{DOSSIER_SECTIONS[option as keyof typeof DOSSIER_SECTIONS]?.[lang] || COMMERCIAL_LABELS[option as keyof typeof COMMERCIAL_LABELS]?.[lang] || SERVICE_LIFECYCLE.find(s => s.key === option)?.[lang] || ({ image: es ? "Imágenes" : "Images", video: es ? "Videos" : "Videos", document: es ? "Documentos" : "Documents", other: es ? "Otros archivos" : "Other files" } as Record<string, string>)[option] || option}</option>)}
      </PlatformSelect>
    </label>
  );

  return <section className={`min-w-0 ${compact ? "space-y-3 p-3" : "space-y-4 p-4"} rounded-xl border border-[#d9ced9] bg-[#fffdfa] shadow-sm [overflow-wrap:anywhere] [&_button]:h-auto [&_button]:min-h-10 [&_button]:max-w-full [&_button]:whitespace-normal sm:p-5`} aria-label={es ? "Expediente compartido" : "Shared dossier"} data-testid="shared-dossier">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#f1eaf2] text-[#684d70]"><LockKeyhole className="h-5 w-5" /></span>
        <div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-[.15em] text-[#78687b]">{es ? "Evidencia con procedencia" : "Evidence with provenance"}</p>
          <h2 className="mt-1 text-lg font-semibold text-[#342b36]">{es ? "Expediente compartido" : "Shared dossier"}</h2>
          {!compact && <p className="mt-1 max-w-2xl text-sm text-[#776a79]">{es ? "Cada archivo conserva quién lo registró, cuándo y en qué contexto; el origen no se infiere desde el navegador." : "Every file keeps who recorded it, when, and in which context; origin is never inferred in the browser."}</p>}
        </div>
      </div>
      {compact && onOpenHistory && <Button type="button" variant="outline" onClick={onOpenHistory}>{es ? "Actividad e historial" : "Activity & history"}</Button>}
    </header>
    {!compact && <div className="flex flex-wrap gap-2" role="tablist" aria-label={es ? "Tipo de evidencia" : "Evidence type"}>
      <Button type="button" role="tab" aria-selected={kind === "files"} variant={kind === "files" ? "default" : "outline"} onClick={() => updateFilters({ ...filters, kind: "files" })}><ImageIcon className="mr-2 h-4 w-4" />{es ? "Fotos y videos" : "Photos & videos"}</Button>
      <Button type="button" role="tab" aria-selected={kind === "documents"} variant={kind === "documents" ? "default" : "outline"} onClick={() => updateFilters({ ...filters, kind: "documents" })}><FileText className="mr-2 h-4 w-4" />{es ? "Documentos" : "Documents"}</Button>
    </div>}
    {!readOnly && query.data?.canUpload && <section className="rounded-lg border border-[#d9ced9] bg-[#fbf9fb] p-4" aria-labelledby="dossier-upload-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h3 id="dossier-upload-title" className="font-semibold text-[#493d4d]">{es ? "Agregar evidencia" : "Add evidence"}</h3>
          <p className="mt-1 text-xs text-[#776a79]">{es ? `Hasta 10 archivos · archivos normales de ${bytesLabel(videoUpload?.legacyBytes ?? MAX_FILE_SIZE, lang)} cada uno y 50 MiB en total. Videos: MP4 (H.264/AAC) o WebM (VP8/VP9, Opus/Vorbis), hasta ${Math.floor((videoUpload?.durationSeconds ?? 300) / 60)} minutos. MOV/HEVC de teléfono no es compatible; exporta una copia en un formato admitido. El servidor valida el contenido y registra la procedencia.` : `Up to 10 files · regular files up to ${bytesLabel(videoUpload?.legacyBytes ?? MAX_FILE_SIZE, lang)} each and 50 MiB total. Videos: MP4 (H.264/AAC) or WebM (VP8/VP9, Opus/Vorbis), up to ${Math.floor((videoUpload?.durationSeconds ?? 300) / 60)} minutes. Phone MOV/HEVC is not supported; export a copy in a supported format. The server validates content and records provenance.`}</p></div>
        <span className="rounded-full bg-[#f1eaf2] px-2.5 py-1 text-xs font-semibold text-[#60496a]">{queue.length}/10</span>
      </div>
      <p className="mt-3 rounded-md border-l-2 border-[#9c829f] bg-white px-3 py-2 text-xs leading-relaxed text-[#625765]">
        {es ? "El contexto de origen se registra desde la cotización, el usuario y la hora del servidor. No es editable desde esta vista." : "Origin context is recorded from the quote, staff member, and server time. It cannot be edited from this view."}
      </p>
      <p className="mt-2 rounded-md border-l-2 border-[#9c829f] bg-white px-3 py-2 text-xs leading-relaxed text-[#625765]">
        {videoUpload?.enabled
          ? (es ? `Videos grandes habilitados: hasta ${bytesLabel(videoUpload.inputBytes, lang)} por video, resultado optimizado de hasta ${bytesLabel(videoUpload.outputBytes, lang)} y ${bytesLabel(videoUpload.inputBytes + MAX_QUEUE_SIZE, lang)} en cola. La optimización del servidor no ahorra ancho de banda en la carga inicial; conserva el original en tu dispositivo.` : `Large videos enabled: up to ${bytesLabel(videoUpload.inputBytes, lang)} per video, optimized output up to ${bytesLabel(videoUpload.outputBytes, lang)}, and ${bytesLabel(videoUpload.inputBytes + MAX_QUEUE_SIZE, lang)} in the queue. Server optimization does not save initial upload bandwidth; keep your original on your device.`)
          : (es ? `Los videos también se pueden cargar aquí. La carga grande no está habilitada: el límite actual es ${bytesLabel(videoUpload?.legacyBytes ?? MAX_FILE_SIZE, lang)} por archivo y 50 MiB en total. ${videoUpload?.reason || ""}` : `Videos can be uploaded here too. Large-video upload is not enabled; the current limit is ${bytesLabel(videoUpload?.legacyBytes ?? MAX_FILE_SIZE, lang)} per file and 50 MiB total. ${videoUpload?.reason || ""}`)}
      </p>
      {videoUpload?.enabled && <p className="mt-2 text-xs leading-relaxed text-[#625765]">
        {es ? "Entrada admitida: hasta 1080p/60 fps. Se guarda una copia MP4 H.264/AAC de hasta 720p/30 fps, sin ampliar, recortar ni quitar audio. No todos los videos pueden cumplir el tamaño máximo." : "Supported input: up to 1080p/60 fps. Saves an MP4 H.264/AAC copy up to 720p/30 fps, without upscaling, trimming or removing audio. Not every video can meet the maximum saved size."}
      </p>}
      {queueNotice && <p role="alert" className="mt-2 rounded-md border border-[#e7c5bd] bg-[#fbefeb] p-2 text-sm text-[#713b33]">{queueNotice}</p>}
      <div
        className="mt-3 grid min-h-28 place-items-center rounded-lg border border-dashed border-[#a995aa] bg-[#fffdfa] px-4 py-5 text-center transition-colors hover:bg-[#f7f1f8] focus-within:ring-2 focus-within:ring-[#714e79]"
        onDragOver={event => { event.preventDefault(); }}
        onDrop={event => { event.preventDefault(); if (!uploading) addFiles(event.dataTransfer.files); }}
        data-testid="dossier-dropzone"
      >
        <div><Upload className="mx-auto h-5 w-5 text-[#755f7b]" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-[#493d4d]">{es ? "Arrastra fotos, videos y archivos aquí" : "Drop photos, videos & files here"}</p>
          <p className="mt-1 text-xs text-[#776a79]">{es ? "o selecciónalos desde tu dispositivo" : "or choose them from your device"}</p>
          <input ref={fileInput} className="sr-only" type="file" multiple disabled={uploading || queue.length >= MAX_QUEUE_FILES}
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,.mp4,.webm,.mov,application/pdf,text/plain,text/csv,.docx,.xlsx"
            aria-label={es ? "Archivos para cargar" : "Files to upload"}
            onChange={event => { if (event.target.files) addFiles(event.target.files); }} />
          <Button type="button" variant="outline" className="mt-3" disabled={uploading || queue.length >= MAX_QUEUE_FILES}
            onClick={() => fileInput.current?.click()}>{es ? "Seleccionar archivos" : "Select files"}</Button>
        </div>
      </div>
      {!!queue.length && <div className="mt-3 space-y-2" aria-label={es ? "Cola de archivos" : "File queue"}>
        {queue.map(entry => {
          const esStatus = entry.status === "done" ? "Guardado" : entry.status === "uploading" ? "Subiendo" : entry.status === "failed" ? "Falló" : entry.status === "invalid" ? "No válido" : "Listo";
          const enStatus = entry.status === "done" ? "Saved" : entry.status === "uploading" ? "Uploading" : entry.status === "failed" ? "Failed" : entry.status === "invalid" ? "Invalid" : "Ready";
          return <article key={entry.id} className="flex min-w-0 items-center gap-3 rounded-md border border-[#e1d9e2] bg-white p-2.5" data-testid={`upload-queue-${entry.id}`}>
            {entry.previewUrl ? <img src={entry.previewUrl} alt="" className="h-11 w-11 shrink-0 rounded object-cover" /> : <span className="grid h-11 w-11 shrink-0 place-items-center rounded bg-[#f1eaf2] text-[#755f7b]"><FileText className="h-5 w-5" /></span>}
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2"><p className="min-w-0 break-all text-sm font-semibold text-[#493d4d]">{entry.file.name}</p><span className="text-xs text-[#776a79]">{bytesLabel(entry.file.size, lang)}</span></div>
              <p role={entry.status === "failed" || entry.status === "invalid" ? "alert" : "status"} className={`mt-0.5 text-xs ${entry.status === "failed" || entry.status === "invalid" ? "text-[#8a4338]" : "text-[#776a79]"}`}>{es ? esStatus : enStatus}{entry.error ? ` · ${entry.error}` : ""}</p>
              {entry.status === "uploading" && <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#eee7ef]" role="progressbar" aria-label={`${entry.file.name} ${es ? "progreso de carga" : "upload progress"}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={entry.progress}><div className="h-full rounded-full bg-[#715279] transition-[width]" style={{ width: `${entry.progress}%` }} /></div>}
              {entry.status !== "invalid" && entry.file.size > MAX_FILE_SIZE && VIDEO_MIMES.has(uploadMime(entry.file)) && (() => {
                const job = videoJobs[entry.id];
                const stateLabels: Record<VideoJobState, string> = {
                  receiving: es ? "Subiendo original" : "Uploading original",
                  processing: es ? "Procesando video" : "Processing video",
                  ready: es ? "Optimizado, listo para guardar" : "Optimized, ready to save",
                  saving: es ? "Guardando video optimizado" : "Saving optimized video",
                  saved: es ? "Video optimizado guardado" : "Optimized video saved",
                  failed: es ? "Falló" : "Failed",
                  cancelled: es ? "Carga cancelada" : "Upload cancelled",
                };
                return <div className="mt-2 space-y-2 rounded-md bg-[#fbf9fb] p-2.5">
                  {!job && <label className="flex items-start gap-2 text-xs leading-relaxed text-[#625765]">
                    <input type="checkbox" className="mt-0.5 accent-[#715279]" checked={!!videoConsent[entry.id]} onChange={event => setVideoConsent(current => ({ ...current, [entry.id]: event.target.checked }))} />
                    <span>{es ? "Acepto optimizar una copia de este video. El original permanece en mi dispositivo; el servidor no puede ahorrar el ancho de banda de la carga inicial." : "I consent to optimizing a copy of this video. The original stays on my device; server compression cannot save initial upload bandwidth."}</span>
                  </label>}
                  {job && <div>
                    <p role={job.state === "failed" ? "alert" : "status"} className={`text-xs ${job.state === "failed" ? "text-[#8a4338]" : "text-[#625765]"}`}>{stateLabels[job.state]}{job.message ? ` · ${job.message}` : ""}</p>
                    {job.state === "receiving" && <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#eee7ef]" role="progressbar" aria-label={es ? "Progreso de carga del video" : "Video upload progress"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.progress}><div className="h-full rounded-full bg-[#715279] transition-[width]" style={{ width: `${job.progress}%` }} /></div>}
                    {(job.state === "processing" || job.state === "saving") && <p className="mt-1 text-xs text-[#776a79]">{es ? "El servidor está trabajando. El progreso de procesamiento no se estima." : "The server is working. Processing progress is not estimated."}</p>}
                    {job.state === "ready" && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#625765]">
                      <span>{es ? `Original ${bytesLabel(entry.file.size, lang)} → optimizado ${bytesLabel(job.resultBytes ?? null, lang)}` : `Original ${bytesLabel(entry.file.size, lang)} → optimized ${bytesLabel(job.resultBytes ?? null, lang)}`}</span>
                      <Button type="button" onClick={() => void commitVideo(entry)}>{es ? "Guardar video optimizado" : "Save optimized video"}</Button>
                    </div>}
                  </div>}
                  {!job && <Button type="button" variant="outline" disabled={entry.status !== "ready" || !videoConsent[entry.id] || !videoUpload?.enabled || (( !serviceId || section === "inventory") && expectedReviewVersion == null && query.data?.quoteReviewVersion == null)} onClick={() => void runVideo(entry)}>{es ? "Iniciar carga de video" : "Start video upload"}</Button>}
                  {job && job.state !== "saved" && <div className="flex flex-wrap gap-2">
                    {(job.state === "failed" || job.state === "cancelled") && <Button type="button" variant="outline" disabled={!videoConsent[entry.id]} onClick={() => void runVideo(entry)}>{es ? "Reintentar video" : "Retry video"}</Button>}
                    <Button type="button" variant="ghost" disabled={job.state === "saving"} onClick={() => void cancelVideo(entry.id)}>{es ? "Cancelar video" : "Cancel video"}</Button>
                  </div>}
                </div>;
              })()}
            </div>
            {entry.status === "done" && <Check className="h-4 w-4 shrink-0 text-[#4f725d]" aria-label={es ? "Guardado" : "Saved"} />}
            <Button type="button" variant="ghost" size="sm" aria-label={`${es ? "Quitar" : "Remove"} ${entry.file.name}`} disabled={uploading || entry.status === "uploading" || (videoJobs[entry.id] != null && !["saved", "failed", "cancelled"].includes(videoJobs[entry.id].state))} onClick={() => removeFile(entry.id)}><X className="h-4 w-4" /></Button>
          </article>;
        })}
      </div>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => void upload()} disabled={uploading || !queue.some(entry => entry.status === "ready" && entry.file.size <= MAX_FILE_SIZE) || ((!serviceId || section === "inventory") && expectedReviewVersion == null && query.data?.quoteReviewVersion == null)}>
          {uploading ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}{uploading ? (es ? "Subiendo…" : "Uploading…") : (es ? "Subir archivos listos" : "Upload ready files")}
        </Button>
        {queue.some(entry => entry.status === "failed" && entry.file.size <= MAX_FILE_SIZE) && <Button type="button" variant="outline" disabled={uploading} onClick={() => void upload(true)}><RefreshCw className="mr-2 h-4 w-4" />{es ? "Reintentar fallidos" : "Retry failed"}</Button>}
      </div>
    </section>}
    <section className="rounded-lg border border-[#e1d9e2] bg-white" aria-labelledby="dossier-filter-title">
      <div className="flex flex-wrap items-center justify-between gap-2 p-3">
        <div><h3 id="dossier-filter-title" className="font-semibold text-[#493d4d]">{compact ? (es ? "Filtrar evidencia" : "Filter evidence") : (es ? "Filtrar archivos" : "Filter files")}</h3>
          <p className="mt-0.5 text-xs text-[#776a79]">{es ? "Los filtros solo afectan los resultados de abajo." : "Filters only affect the results below."}</p></div>
        <Button type="button" variant="outline" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen(open => !open)}><ChevronDown className={`mr-2 h-4 w-4 transition-transform ${advancedOpen ? "rotate-180" : ""}`} />{es ? "Filtros avanzados" : "Advanced filters"}<span className="ml-2 rounded-full bg-[#f1eaf2] px-2 py-0.5 text-xs">{[filters.type, filters.origin, filters.stage, filters.section, filters.module].filter(Boolean).length}</span></Button>
      </div>
      {advancedOpen && <div className="grid gap-3 border-t border-[#eee7ef] p-3 sm:grid-cols-2 lg:grid-cols-4">
         {filter(es ? "Tipo" : "Type", filters.type, ["image", "video", "document", "other"], value => updateFilters({ ...filters, type: value }))}
        {filter(es ? "Origen material" : "Material origin", filters.origin, origins, value => updateFilters({ ...filters, origin: value }))}
        {filter(es ? "Etapa almacenada" : "Stored stage", filters.stage, stages, value => updateFilters({ ...filters, stage: value }))}
        {filter(es ? "Sección registrada" : "Recorded section", filters.section, sections, value => updateFilters({ ...filters, section: value }))}
        <label className="grid min-w-0 gap-1 text-xs font-medium text-[#625765]">
          <span>{es ? "Módulo" : "Module"}</span>
          <PlatformSelect className="h-10 rounded-md border border-[#d9ced9] bg-white px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]" value={filters.module} onChange={event => updateFilters({ ...filters, module: event.target.value })}>
            <option value="">{es ? "Todos" : "All"}</option><option value="quote">{es ? "Cotización" : "Quote"}</option><option value="service">{es ? "Servicio" : "Service"}</option>
          </PlatformSelect>
        </label>
        <Button type="button" variant="ghost" className="self-end sm:col-span-2 lg:col-span-4 lg:justify-self-start" disabled={!filters.type && !filters.origin && !filters.stage && !filters.section && !filters.module} onClick={() => updateFilters({ ...filters, type: "", origin: "", stage: "", section: "", module: "" })}>{es ? "Restablecer filtros" : "Reset filters"}</Button>
      </div>}
    </section>
    {storageUnavailable && <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950">{es ? "El almacenamiento de sesión no está disponible; los filtros solo se conservarán mientras esta vista permanezca abierta." : "Session storage is unavailable; filters will only persist while this view remains open."}</p>}
    {query.isLoading ? <div aria-label={es ? "Cargando expediente" : "Loading dossier"} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {[0, 1, 2].map(value => <div key={value} className="h-36 animate-pulse rounded-lg bg-[#f1eaf2]" />)}
    </div> : query.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#e7c5bd] bg-[#fbefeb] p-4 text-sm text-[#713b33]">
      <p className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{query.error instanceof Error ? query.error.message : (es ? "No se pudo cargar el expediente." : "Could not load the dossier.")}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{es ? "Reintentar" : "Retry"}</Button>
    </div> : <>
      {!!query.data?.unavailable.length && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{es ? "Parte del historial no está disponible en este entorno (no equivale a una carpeta vacía): " : "Some history is unavailable in this environment (not the same as an empty folder): "}{query.data.unavailable.join(", ")}</p>}
      {!!query.data?.denied?.length && <p role="status" className="rounded-lg border border-[#d9ced9] bg-[#faf7f8] p-3 text-sm text-[#625765]">{es ? "Tu acceso actual no permite consultar estas fuentes; esto no indica que estén vacías: " : "Your current access does not allow reading these sources; this does not mean they are empty: "}{query.data.denied.join(", ")}</p>}
      {!!query.data?.failed?.length && <div role="alert" className="rounded-lg border border-[#e7c5bd] bg-[#fbefeb] p-3 text-sm text-[#713b33]">
        <p>{es ? "No se pudieron consultar estas fuentes; los demás archivos siguen disponibles: " : "These sources could not be read; other files remain available: "}{query.data.failed.join(", ")}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>{es ? "Reintentar fuentes" : "Retry sources"}</Button>
      </div>}
      {shownItems.length ? <div className={`grid gap-3 ${compact ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-3"}`}>
        {shownItems.map((item: DossierItem) => {
          const mimeType = item.mimeType.toLowerCase();
          const image = ["image/jpeg", "image/png", "image/webp"].includes(mimeType);
          const video = mimeType === "video/mp4" || mimeType === "video/webm";
          const playbackSupported = item.playbackSupported === true;
          const contentHref = safeContentHref(item.contentUrl);
          const downloadHref = safeContentHref(item.contentUrl, true);
          const thumbnail = image && item.thumbnailUrl ? safeContentHref(item.thumbnailUrl) : null;
          return <article key={item.id} className={`min-w-0 overflow-hidden rounded-lg border border-[#e1d9e2] bg-white p-3 ${image || video ? "" : compact ? "" : "sm:col-span-2 xl:col-span-3"}`} data-testid={`dossier-item-${item.id}`}>
            {image && <div className="mb-3 grid h-40 place-items-center overflow-hidden rounded-md bg-[#f6f2f6]">
              {thumbnail && contentHref ? <a href={contentHref} target="_blank" rel="noreferrer" aria-label={`${es ? "Ampliar" : "View full size"}: ${item.fileName}`} className="grid h-full w-full place-items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#714e79]"><DossierThumbnail src={thumbnail} name={item.fileName} lang={lang} /></a> : <ImageIcon className="h-8 w-8 text-[#8b7b8f]" />}
            </div>}
            {video && <div className="mb-3 overflow-hidden rounded-md bg-[#f6f2f6]">
              {active && playingItemId === item.id && playbackSupported && contentHref && playbackFailedId !== item.id
                ? <video className="max-h-56 w-full bg-[#342b36]" controls preload="none" src={contentHref} onError={() => setPlaybackFailedId(item.id)} aria-label={`${es ? "Reproductor de" : "Player for"} ${item.fileName}`} />
                : <div className="grid min-h-24 place-items-center px-4 py-3 text-center">
                  {playbackFailedId === item.id
                    ? <p role="status" className="text-xs text-[#713b33]">{es ? "No se pudo reproducir este video. Descarga el archivo original." : "This video could not be played. Download the original file."}</p>
                    : playbackSupported
                      ? <Button type="button" variant="outline" onClick={() => { setPlayingItemId(item.id); setPlaybackFailedId(null); }}><Play className="mr-2 h-4 w-4" />{es ? "Cargar reproductor" : "Load player"}</Button>
                      : <p className="text-xs text-[#776a79]">{es ? "Reproducción no verificada; solo descarga del original." : "Playback is unverified; download the original only."}</p>}
                </div>}
            </div>}
            <div className="flex min-w-0 items-start gap-2">
              {image ? <ImageIcon className="mt-0.5 h-4 w-4 shrink-0 text-[#755f7b]" /> : video ? <Film className="mt-0.5 h-4 w-4 shrink-0 text-[#755f7b]" /> : <Paperclip className="mt-0.5 h-4 w-4 shrink-0 text-[#755f7b]" />}
              <div className="min-w-0 flex-1"><h3 className="break-words text-sm font-semibold text-[#342b36]">{item.fileName}</h3><p className="mt-1 text-xs text-[#776a79]">{bytesLabel(item.fileSize, lang)}{item.createdAt ? ` · ${new Date(item.createdAt).toLocaleString(es ? "es-MX" : "en-US", { timeZone: item.provenance?.timezone || "UTC" })} · ${item.provenance?.timezone || "UTC"}` : ""}{item.version ? ` · v${item.version}` : ""}</p></div>
            </div>
            {item.provenance?.optimization && <p className="mt-2 text-xs text-[#625765]">
              {es ? "Copia optimizada" : "Optimized copy"} · {bytesLabel(item.provenance.optimization.sourceBytes, lang)} → {bytesLabel(item.provenance.optimization.resultBytes, lang)}.
              {" "}{es ? "El original no se conserva en el servidor." : "The source original is not retained on the server."}
            </p>}
            {item.documentState && <p className="mt-2 text-xs text-[#776a79]">{es ? "Estado" : "State"}: {({
              historical_pdf: { es: "PDF histórico", en: "Historical PDF" },
              prepared_original: { es: "Preparación original, antes del vínculo de pago", en: "Original preparation, before payment binding" },
              prepared: { es: "Preparado · no acredita envío", en: "Prepared · not proof of sending" },
              sent: { es: "Enviado", en: "Sent" }, superseded: { es: "Sustituido", en: "Superseded" },
              historical: { es: "Histórico", en: "Historical" },
            } as Record<string, Record<Lang, string>>)[item.documentState]?.[lang] || item.documentState}</p>}
            <Provenance provenance={item.provenance} historicalActorId={item.historicalActorId} lang={lang} section={section} />
            <details className="mt-2 rounded-md border border-[#eee7ef] bg-[#fcfafc] px-3 py-2 text-xs text-[#625765]">
              <summary className="cursor-pointer font-semibold text-[#60496a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]">
                {es ? "Metadatos completos" : "Full metadata"}
              </summary>
              <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
                <div><dt className="text-[#827684]">{es ? "Tipo MIME declarado" : "Declared MIME type"}</dt><dd className="break-all font-mono">{item.mimeType}</dd></div>
                <div><dt className="text-[#827684]">{es ? "Fuente" : "Source"}</dt><dd className="break-words">{item.source} · {item.sourceId}</dd></div>
                <div><dt className="text-[#827684]">{es ? "Identificador del elemento" : "Evidence ID"}</dt><dd className="break-all font-mono">{item.id}</dd></div>
                {item.provenance?.verifiedMime && <div><dt className="text-[#827684]">{es ? "MIME verificado" : "Verified MIME"}</dt><dd className="break-all font-mono">{item.provenance.verifiedMime}</dd></div>}
                {item.provenance?.byteSize != null && <div><dt className="text-[#827684]">{es ? "Tamaño verificado" : "Verified byte size"}</dt><dd>{item.provenance.byteSize}</dd></div>}
                {item.provenance?.sha256 && <div className="sm:col-span-2"><dt className="text-[#827684]">SHA-256</dt><dd className="break-all font-mono">{item.provenance.sha256}</dd></div>}
                {item.provenance?.variants && Object.entries(item.provenance.variants).map(([name, variant]) => <div key={name} className="sm:col-span-2">
                  <dt className="text-[#827684]">{es ? "Variante verificada" : "Verified variant"}: {name}</dt>
                  <dd className="break-all font-mono">{variant.verifiedMime} · {variant.byteSize} bytes · SHA-256 {variant.sha256}</dd>
                </div>)}
                {video && <div><dt className="text-[#827684]">{es ? "Estado de reproducción" : "Playback status"}</dt><dd>{playbackSupported ? (es ? "Validado por el servidor" : "Server validated") : (es ? "No verificado; descarga original" : "Unverified; original download only")}</dd></div>}
              </dl>
            </details>
            <div className="mt-3 flex flex-wrap gap-2">
              {contentHref && <a className="inline-flex min-h-10 items-center rounded-md border border-[#d9ced9] px-3 text-sm font-medium text-[#55435c] hover:bg-[#f7f1f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]" href={contentHref} target="_blank" rel="noreferrer">{es ? "Abrir" : "Open"}</a>}
              {downloadHref && <a className="inline-flex min-h-10 items-center rounded-md border border-[#d9ced9] px-3 text-sm font-medium text-[#55435c] hover:bg-[#f7f1f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]" href={downloadHref}>{es ? "Descargar" : "Download"}</a>}
            </div>
          </article>;
        })}
      </div> : <div className="flex min-h-36 flex-col items-center justify-center rounded-lg border border-dashed border-[#d9ced9] bg-[#fbf9fb] px-5 py-7 text-center">
       <FileText className="h-7 w-7 text-[#806f85]" /><p className="mt-2 font-semibold text-[#493d4d]">{query.data?.denied?.length
          ? (es ? "No hay evidencia visible con el acceso actual" : "No evidence is visible with the current access")
          : (es ? "No hay evidencia en esta vista" : "No evidence in this view")}</p>
        <p className="mt-1 max-w-lg text-sm text-[#776a79]">{query.data?.denied?.length
          ? (es ? "Las fuentes denegadas no pueden interpretarse como carpetas vacías." : "Denied sources cannot be interpreted as empty folders.")
          : [filters.type, filters.origin, filters.stage, filters.section, filters.module].some(Boolean)
            ? (es ? "Ningún elemento coincide con los filtros actuales. Restablece filtros para revisar todo el expediente." : "No items match the current filters. Reset filters to review the full dossier.")
            : (es ? "Una lista vacía es distinta de los elementos históricos que no están disponibles." : "An empty list is different from historical items that are unavailable.")}</p>
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eee7ef] pt-3">
         <p className="text-xs text-[#776a79]">{!compact && <>{es ? "Versión de revisión" : "Review version"}: {query.data?.quoteReviewVersion ?? "—"}</>}</p>
         <div className="flex gap-2"><Button type="button" variant="outline" size="sm" onClick={() => setOffset(Math.max(0, offset - pageSize))} disabled={!offset}>{es ? "Anterior" : "Previous"}</Button><Button type="button" variant="outline" size="sm" onClick={() => setOffset(query.data?.nextOffset ?? offset)} disabled={query.data?.nextOffset == null}>{es ? "Siguiente" : "Next"}</Button></div>
      </div>
    </>}
  </section>;
}

export default SharedDossier;
