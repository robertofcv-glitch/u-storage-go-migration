import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowDown, CalendarDays, Check, CircleHelp, Download, RefreshCw, Trophy, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PlatformSelect } from "@/components/ui/platform-select";
import { useContest, contestRequest, contestScopeKey } from "@/hooks/useContest";
import type { Contest, ContestData, ContestDetail, ContestId, ContestSettings, Participant, Standing } from "@shared/contest";
import { isAnzuresOnlyParticipant } from "@shared/contest";

type PhotoMeta = { id: string; label: string; cutAt: string; capturedAt: string; isFinal: boolean };
type ContestPhoto = PhotoMeta & { data: ContestData };

type EmailPreview = {
  previewToken: string;
  expiresAt: string;
  messages: Array<{ recipientId: string; email: string; name: string; subject: string; text: string; html: string; cc: string[] }>;
  readiness: { ready: boolean; reason: string | null };
};

const basePanel = "rounded-2xl border border-[#d7ddd4] bg-[#fffdf8]";
const labelClass = "grid min-w-0 gap-1 text-xs font-medium text-[#657269]";
const inputClass = "h-10 min-w-0 rounded-lg border border-[#cbd4cb] bg-[#fffdf8] px-3 text-sm text-[#293d34] outline-none focus-visible:ring-2 focus-visible:ring-[#a55a37]";
const subtleButton = "border-[#cbd4cb] bg-[#fffdf8] text-[#31463b]";
const fieldNumber = (value: number | null) => value == null ? "" : String(value);

function formatTime(value: string | null | undefined, spanish: boolean) {
  if (!value || !Number.isFinite(Date.parse(value))) return spanish ? "No disponible" : "Unavailable";
  return new Intl.DateTimeFormat(spanish ? "es-MX" : "en-US", {
    dateStyle: "medium", timeStyle: "short", timeZone: "America/Mexico_City",
  }).format(new Date(value));
}

function ErrorNotice({ error, spanish }: { error: unknown; spanish: boolean }) {
  const err = error as { status?: number; reason?: string; messageFromServer?: string; supportReference?: string } | null;
  const title = err?.status === 403
    ? (spanish ? "Tu rol activo no tiene permiso para esta acción." : "Your active role cannot access this action.")
    : (spanish ? "No pudimos completar la solicitud." : "We couldn't complete the request.");
  const info = err?.status === 503 || err?.reason === "schema_or_access_required"
    ? (spanish ? "Se requiere revisar el esquema o el acceso. No mostramos información antigua como si fuera actual." : "Schema or access review is required. Previous data is not presented as current.")
    : err?.status === 403
      ? (spanish ? "Verifica los permisos de tu rol activo. Tus cambios locales se conservaron." : "Check your active-role permissions. Your local edits were preserved.")
      : (err?.messageFromServer || (spanish ? "Intenta de nuevo. Tus cambios locales se conservaron." : "Please retry. Your local edits were preserved."));
  return <section role="alert" className="rounded-xl border border-[#bd7259]/40 bg-[#fff4ef] p-4 text-sm text-[#743c2b]">
    <h3 className="font-semibold">{title}</h3><p className="mt-1 leading-5">{info}</p>
    {err?.supportReference && <p className="mt-2 break-all text-xs">{spanish ? "Referencia de soporte" : "Support reference"}: {err.supportReference}</p>}
  </section>;
}

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="rounded-xl border border-[#d7ddd4] bg-[#f4f6ef] p-4">
    <p className="text-xs font-semibold uppercase tracking-[.1em] text-[#667269]">{label}</p>
    <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#263b33]">{value}</p>
    {note && <p className="mt-1 text-xs text-[#68736d]">{note}</p>}
  </div>;
}

function SettingsEditor({ contest, onSave, busy, spanish }: {
  contest: Contest & { datesPending?: boolean };
  onSave: (id: ContestId, version: number, settings: ContestSettings) => Promise<void>;
  busy: boolean; spanish: boolean;
}) {
  const [settings, setSettings] = useState<ContestSettings>(contest.settings);
  const set = (key: keyof ContestSettings, value: string) => setSettings(old => ({
    ...old,
    [key]: ["startDate", "endDate"].includes(key) ? value || null : value === "" ? null : Number(value),
  }));
  const requiredNumbers = [settings.prize, settings.stretchPrize, settings.goal, settings.stretchGoal];
  const valid = requiredNumbers.every(value => Number.isFinite(value) && value >= 0) &&
    (settings.minLeads == null || settings.minLeads >= 0) &&
    (settings.minPoints == null || settings.minPoints >= 0) &&
    (!settings.startDate || !settings.endDate || settings.startDate <= settings.endDate);
  const fields: Array<{ key: keyof ContestSettings; label: string; type: "date" | "number"; nullable?: boolean }> = [
    { key: "startDate", label: spanish ? "Inicio" : "Start", type: "date" },
    { key: "endDate", label: spanish ? "Cierre" : "End", type: "date" },
    { key: "minLeads", label: spanish ? "Mínimo de leads" : "Minimum leads", type: "number", nullable: true },
    { key: "minPoints", label: spanish ? "Mínimo de puntos" : "Minimum points", type: "number", nullable: true },
    { key: "prize", label: spanish ? "Premio base ($)" : "Base prize ($)", type: "number" },
    { key: "stretchPrize", label: spanish ? "Premio stretch ($)" : "Stretch prize ($)", type: "number" },
    { key: "goal", label: spanish ? "Meta de equipo" : "Team goal", type: "number" },
    { key: "stretchGoal", label: spanish ? "Meta stretch" : "Stretch goal", type: "number" },
  ];
  return <section className="rounded-xl border border-[#dfe4dc] bg-[#f8f8f2] p-4">
    <h3 className="font-semibold text-[#34483e]">{contest.name}</h3>
    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {fields.filter(field => contest.id === "branches" || !["goal", "stretchGoal"].includes(field.key)).map(field => <label key={field.key} className={labelClass}>{field.label}
        <input type={field.type} min={field.type === "number" ? 0 : undefined}
          value={field.type === "date" ? String(settings[field.key] ?? "") : fieldNumber(settings[field.key] as number | null)}
          onChange={event => set(field.key, event.target.value)} className={inputClass} />
      </label>)}
    </div>
    {contest.datesPending && <p className="mt-2 text-xs text-[#8b4629]">{spanish ? "Las fechas aún requieren confirmación." : "Dates still need confirmation."}</p>}
    <Button className="mt-3 bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={busy || !valid}
      onClick={() => void onSave(contest.id, contest.version, settings)}>{spanish ? "Guardar competencia" : "Save competition"}</Button>
  </section>;
}

export default function ContestTab() {
  const { i18n } = useTranslation();
  const spanish = i18n.language.startsWith("es");
  const queryClient = useQueryClient();
  const [openPhotoId, setOpenPhotoId] = useState<string | null>(null);
  const [emailPhotoId, setEmailPhotoId] = useState("");
  const contest = useContest();
  const view = contest.view;
  const snapshotOptions = ([...(view?.snapshots ?? [])] as PhotoMeta[])
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt));
  const latestPhotoId = [...snapshotOptions].sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0]?.id ?? null;
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState<unknown>(null);
  const [selectedDetails, setSelectedDetails] = useState<Standing | null>(null);
  const [selectedContestId, setSelectedContestId] = useState<ContestId | null>(null);
  const [selectedParticipants, setSelectedParticipants] = useState<string[]>([]);
  const [includeAll, setIncludeAll] = useState(true);
  const [cc, setCc] = useState("");
  const [preview, setPreview] = useState<EmailPreview | null>(null);
  const [selectedMessage, setSelectedMessage] = useState("");
  const [sendResult, setSendResult] = useState<string[]>([]);
  const [multipleConfirm, setMultipleConfirm] = useState(false);
  const [multipleReason, setMultipleReason] = useState("");
  const [rosterUser, setRosterUser] = useState("");
  const [rosterTeam, setRosterTeam] = useState("");
  const [rosterName, setRosterName] = useState("");
  const [rosterEmail, setRosterEmail] = useState("");
  const [rosterContest, setRosterContest] = useState<ContestId>("branches");
  const [emailContest, setEmailContest] = useState<ContestId>("branches");
  const [rankingContest, setRankingContest] = useState<ContestId>("branches");
  const [rosterKind, setRosterKind] = useState<Participant["kind"]>("competitor");
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const photoQuery = useQuery<ContestPhoto>({
    queryKey: [...contestScopeKey(contest.identityScope), "photo", openPhotoId],
    enabled: !!openPhotoId && !!view?.canManage,
    queryFn: ({ signal }) => contestRequest<ContestPhoto>(`/snapshots/${encodeURIComponent(openPhotoId!)}`, { signal }),
    staleTime: 0, gcTime: 0, retry: false, refetchOnMount: "always",
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const emailPhotoQuery = useQuery<ContestPhoto>({
    queryKey: [...contestScopeKey(contest.identityScope), "email-photo", emailPhotoId],
    enabled: !!emailPhotoId && !!view?.canManage,
    queryFn: ({ signal }) => contestRequest<ContestPhoto>(`/snapshots/${encodeURIComponent(emailPhotoId)}`, { signal }),
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  useEffect(() => {
    setPreview(null); setOpenPhotoId(null); setEmailPhotoId(""); setSelectedDetails(null);
    setRosterUser(""); setSendResult([]); setActionError(null);
  }, [contest.identityScope]);
  const invalidate = () => {
    setPreview(null);
    setSelectedMessage("");
    setSendResult([]);
    void queryClient.invalidateQueries({ queryKey: contestScopeKey(contest.identityScope) });
  };
  const run = async (key: string, action: () => Promise<unknown>, refresh = true) => {
    setBusy(key); setActionError(null);
    try { await action(); if (refresh) invalidate(); }
    catch (error) { setActionError(error); }
    finally { setBusy(""); }
  };
  const selectedRows = useMemo(() => view?.report?.contests ?? [], [view?.report?.contests]);
  const participants = (view?.report?.participants ?? []).filter(p => p.kind !== "admin");
  const detailAllowed = (row: Standing) => !!view?.canManage || row.userIds.includes(view?.viewerId ?? "");
  const selectedParticipant = participants.find(person => person.id === rosterUser);
  const isPablo = isAnzuresOnlyParticipant(selectedParticipant?.email, selectedParticipant?.name);
  const rosterHasUser = !!(selectedParticipant?.userId ||
    view?.unassigned.some(person => person.userId === rosterUser || person.email === selectedParticipant?.email));

  const saveSettings = (id: ContestId, version: number, settings: ContestSettings) => {
    const { ownerId, ...editable } = settings;
    return run(`settings-${id}`, () => contestRequest(`/${id}/settings`, { method: "PUT", body: JSON.stringify({ version, settings: editable }) }));
  };
  const copyMessage = async (message: EmailPreview["messages"][number]) => {
    try {
      await navigator.clipboard.writeText(`${message.subject}\n\n${message.text}`);
      setSelectedMessage(message.recipientId);
    } catch {
      setActionError(new Error(spanish ? "No fue posible copiar al portapapeles." : "Clipboard access was unavailable."));
    }
  };

  const exportXlsx = async (photoId = emailPhotoId) => {
    if (!photoId || !view?.canManage) return;
    setBusy("export"); setActionError(null);
    try {
      const response = await fetch(`/api/admin/contests/snapshots/${encodeURIComponent(photoId)}.xlsx`, {
        credentials: "include", cache: "no-store",
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw Object.assign(new Error("Contest export failed"), { status: response.status, reason: payload?.reason });
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `foto-ranking-${photoId}.xlsx`;
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    } catch (error) { setActionError(error); }
    finally { setBusy(""); }
  };

  const createPreview = () => {
    if (!view?.report || !emailPhotoId) return;
    setPreview(null); setSelectedMessage(""); setActionError(null);
    void run("email-preview", async () => {
      const result = await contestRequest<EmailPreview>("/emails/preview", {
        method: "POST",
        body: JSON.stringify({
          snapshotId: emailPhotoId,
          contestId: emailContest,
          participantIds: includeAll ? "all" : selectedParticipants,
          cc: cc.split(",").map(email => email.trim()).filter(Boolean),
        }),
      });
      setPreview(result);
      setSelectedMessage(result.messages[0]?.recipientId ?? "");
      return result;
    }, false);
  };

  const emailPreviewFor = async (photoId: string) => contestRequest<EmailPreview>("/emails/preview", {
    method: "POST",
    body: JSON.stringify({
      snapshotId: photoId,
      contestId: emailContest,
      participantIds: includeAll ? "all" : selectedParticipants,
      cc: cc.split(",").map(email => email.trim()).filter(Boolean),
    }),
  });

  const takePhoto = (withEmail: boolean) => {
    void run(withEmail ? "photo-email" : "photo", async () => {
      const id = crypto.randomUUID();
      const created = await contestRequest<{ id: string }>("/snapshots", {
        method: "POST", body: JSON.stringify({ id }),
      });
      const photoId = created.id || id;
      setEmailPhotoId(photoId);
      setOpenPhotoId(photoId);
      setPreview(null);
      void queryClient.invalidateQueries({ queryKey: contestScopeKey(contest.identityScope) });
      if (withEmail) {
        const nextPreview = await emailPreviewFor(photoId);
        setPreview(nextPreview);
        setSelectedMessage(nextPreview.messages[0]?.recipientId ?? "");
        window.setTimeout(() => document.getElementById("contest-email")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
      }
      return created;
    }, false);
  };

  const renamePhoto = (photo: PhotoMeta) => {
    const label = window.prompt(spanish ? "Nuevo nombre para la foto:" : "Rename photo:", photo.label);
    if (!label?.trim() || label.trim() === photo.label) return;
    void run(`rename-${photo.id}`, () => contestRequest(`/snapshots/${encodeURIComponent(photo.id)}`, {
      method: "PATCH", body: JSON.stringify({ label: label.trim() }),
    }));
  };

  const markPhotoFinal = (photo: PhotoMeta) => {
    if (!window.confirm(spanish ? "¿Marcar esta foto como Resultado final? El servidor validará que el reto haya terminado." : "Mark this photo as Final result? The server will verify that the challenge has ended.")) return;
    void run(`final-${photo.id}`, () => contestRequest(`/snapshots/${encodeURIComponent(photo.id)}`, {
      method: "PATCH", body: JSON.stringify({ isFinal: true }),
    }));
  };

  const deletePhoto = (photo: PhotoMeta) => {
    if (!window.confirm(spanish ? `¿Ocultar “${photo.label}”? El historial de correos se conservará.` : `Hide “${photo.label}”? Email history will be retained.`)) return;
    void run(`delete-${photo.id}`, async () => {
      await contestRequest(`/snapshots/${encodeURIComponent(photo.id)}`, { method: "DELETE" });
      if (openPhotoId === photo.id) setOpenPhotoId(null);
      if (emailPhotoId === photo.id) { setEmailPhotoId(""); setPreview(null); }
    });
  };

  const sendEmails = () => {
    if (!preview?.readiness.ready || !preview.previewToken) return;
    if (!window.confirm(spanish ? "¿Enviar estos correos a los destinatarios de la vista previa?" : "Send these emails to the recipients shown in the preview?")) return;
    void run("email-send", async () => {
      const result = await contestRequest<{ results: Array<{ recipientId: string; status: string }> }>("/emails/send", {
        method: "POST",
        body: JSON.stringify({ previewToken: preview.previewToken, key: crypto.randomUUID() }),
      });
      setSendResult(result.results.map(item => `${item.recipientId}: ${item.status}`));
      return result;
    }, false);
  };

  if (contest.isLoading) return <main className="space-y-4 pb-8" aria-label={spanish ? "Cargando reto" : "Loading contest"}>
    <div className="workspace-skeleton h-36 rounded-2xl" /><div className="workspace-skeleton h-56 rounded-2xl" />
  </main>;
  if (contest.isError) return <main className="space-y-4 pb-8"><ErrorNotice error={contest.error} spanish={spanish} />
    <Button variant="outline" className={subtleButton} onClick={() => void contest.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{spanish ? "Reintentar" : "Retry"}</Button>
  </main>;
  if (!view) return null;
  if (!view.initialized) return <main className="space-y-5 pb-8 text-[#293d34]">
    <header className={`${basePanel} bg-[#f4f6ef] p-5 sm:p-7`}>
      <p className="text-xs font-semibold uppercase tracking-[.15em] text-[#a55a37]">U-Storage Go · Diciembre</p>
      <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{spanish ? "Reto de Cierre de Año" : "Year-End Challenge"}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-[#657269]">{spanish ? "Un seguimiento compartido del esfuerzo de sucursales y call center. La evidencia solo aparece cuando está disponible." : "A shared view of branch and call-center effort. Evidence appears only when available."}</p>
      {view.canInitialize
        ? <Button className="mt-4 bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={busy === "initialize"} onClick={() => void run("initialize", () => contestRequest("/initialize", { method: "POST", body: JSON.stringify({}) }))}>{spanish ? "Configurar el reto" : "Initialize challenge"}</Button>
        : <p className="mt-4 text-sm text-[#657269]">{!view.schemaReady
          ? (spanish ? "Falta instalar las cinco tablas nuevas del concurso. Se requiere aprobación para publicarlas; Resumen y las cotizaciones siguen sin cambios." : "The five new contest tables have not been installed. Production release requires approval; Overview and quotes remain unchanged.")
          : (spanish ? "El reto aún no está configurado. Un administrador autorizado puede inicializarlo." : "The challenge is not configured yet. An authorized administrator can initialize it.")}</p>}
    </header>
    {actionError != null ? <ErrorNotice error={actionError} spanish={spanish} /> : null}
  </main>;

  const report = view.report;
  if (!report) return <main className="space-y-4 pb-8"><ErrorNotice error={new Error("Contest report unavailable")} spanish={spanish} /></main>;
  const currentUserRow = report.contests.flatMap(item => item.rows).find(row => row.userIds.includes(view.viewerId));
  const detailItems: ContestDetail[] = report.details.filter(item => selectedDetails?.teamKey === item.teamKey && selectedContestId === item.contestId);
  const winner = report.contests.filter(item => item.id === rankingContest).map(item => ({ contest: item, row: item.rows.find(row => row.winner && row.eligible) })).find(item => item.row);
  const isOwner = report.contests.some(item => item.settings.ownerId === view.viewerId);

  return <main className="space-y-5 pb-10 text-[#293d34]">
    <header className={`${basePanel} overflow-hidden bg-[#f4f6ef]`}>
      <div className="grid min-w-0 gap-5 p-5 sm:p-7 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,.9fr)] xl:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.15em] text-[#a55a37]">U-Storage Go · {spanish ? "Temporada 2026" : "2026 season"}</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{spanish ? "Reto de Cierre de Año" : "Year-End Challenge"}</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#657269]">{spanish ? "El avance visible para todo el equipo; los detalles de leads solo son visibles según tu acceso." : "Progress for the whole team; lead details are shown only when your access permits."}</p>
        </div>
        {view.canManage && <div className="flex flex-wrap gap-2">
          <Button variant="outline" className={subtleButton} disabled={!!busy} onClick={() => takePhoto(false)}><CalendarDays className="mr-2 h-4 w-4" />{spanish ? "Tomar foto" : "Take photo"}</Button>
          <Button className="h-auto max-w-full whitespace-normal bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={!!busy} onClick={() => takePhoto(true)}><ArrowDown className="mr-2 h-4 w-4 shrink-0" />{spanish ? "Tomar foto y enviar al equipo" : "Take photo & email team"}</Button>
          <p className="basis-full text-right text-xs text-[#68736d]">{spanish ? "Abrirá una vista previa; no se envía nada automáticamente." : "This opens a preview; nothing is sent automatically."}</p>
        </div>}
      </div>
      <div className="flex flex-col gap-1 border-t border-[#dfe4dc] bg-[#fffdf8]/70 px-5 py-3 text-xs text-[#647168] sm:flex-row sm:justify-between sm:px-7">
        <p>{spanish ? "Ranking en vivo · Actualizado" : "Live ranking · Updated"}: <strong className="text-[#34483e]">{formatTime(report.asOf, spanish)}</strong> · {spanish ? "Datos capturados" : "Data captured"}: <strong className="text-[#34483e]">{formatTime(report.capturedAt, spanish)}</strong></p>
        <p>{spanish ? "Las fotos guardan el ranking tal como se ve al tomarlas." : "Photos preserve the ranking as it appears when captured."}</p>
      </div>
    </header>

    {actionError != null ? <ErrorNotice error={actionError} spanish={spanish} /> : null}
    {view.canManage && <section className={`${basePanel} p-4 sm:p-5`}>
      <div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">{spanish ? "Fotos del ranking" : "Ranking photos"}</h3><p className="mt-1 text-xs leading-5 text-[#68736d]">{spanish ? "Las fotos guardan una evidencia compartible del ranking en vivo. Eliminar oculta la foto sin borrar el historial de correos." : "Photos preserve shareable evidence from the live ranking. Hiding a photo keeps its email history."}</p></div><span className="rounded-full bg-[#e4ebe1] px-3 py-1 text-xs font-semibold text-[#385444]">{snapshotOptions.length}</span></div>
      {snapshotOptions.length === 0 ? <p className="mt-4 rounded-xl border border-dashed border-[#cbd4cb] bg-[#f8f8f2] p-4 text-sm text-[#68736d]">{spanish ? "Aún no hay fotos. Toma una cuando quieras guardar el ranking." : "No photos yet. Take one whenever you want to save the ranking."}</p>
        : <ul className="mt-4 divide-y divide-[#e3e7df] rounded-xl border border-[#dfe4dc]">
          {snapshotOptions.map(photo => <li key={photo.id} className="flex flex-col gap-3 bg-[#fffdf8] p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0"><p className="break-words font-semibold">{photo.label}{photo.isFinal && <span className="ml-2 rounded-full bg-[#f3dfcf] px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#843f24]">{spanish ? "Resultado final" : "Final result"}</span>}</p><p className="mt-1 text-xs text-[#68736d]">{spanish ? "Tomada" : "Taken"}: {formatTime(photo.capturedAt, spanish)}</p></div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" className={subtleButton} onClick={() => setOpenPhotoId(photo.id)}>{spanish ? "Abrir" : "Open"}</Button>
              <Button size="sm" variant="outline" className={subtleButton} disabled={!!busy} onClick={() => { setEmailPhotoId(photo.id); void exportXlsx(photo.id); }}><Download className="mr-1 h-4 w-4" />XLSX</Button>
              <Button size="sm" variant="outline" className={subtleButton} disabled={!!busy} onClick={() => renamePhoto(photo)}>{spanish ? "Renombrar" : "Rename"}</Button>
              {!photo.isFinal && <Button size="sm" variant="outline" className={subtleButton} disabled={!!busy} onClick={() => markPhotoFinal(photo)}>{spanish ? "Resultado final" : "Mark final"}</Button>}
              <Button size="sm" variant="outline" className="border-[#bd7259]/40 text-[#843f24]" disabled={!!busy} onClick={() => deletePhoto(photo)}>{spanish ? "Eliminar" : "Delete"}</Button>
            </div>
          </li>)}
        </ul>}
      {openPhotoId && <section className="mt-4 overflow-hidden rounded-xl border border-[#d7ddd4] bg-[#fffdf8]" aria-label={spanish ? "Foto del ranking" : "Ranking photo"}>
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e0e4dd] bg-[#f4f6ef] p-4">
          <div><h4 className="font-semibold">{photoQuery.data?.label ?? (spanish ? "Foto del ranking" : "Ranking photo")}</h4>
            {photoQuery.data && <p className="mt-1 text-xs text-[#68736d]">{spanish ? "Tomada" : "Taken"}: {formatTime(photoQuery.data.capturedAt, spanish)}</p>}</div>
          <Button size="sm" variant="outline" className={subtleButton} onClick={() => setOpenPhotoId(null)}>{spanish ? "Cerrar" : "Close"}</Button>
        </header>
        {photoQuery.isLoading ? <div className="workspace-skeleton m-4 h-40 rounded-xl" />
          : photoQuery.isError ? <div className="p-4 space-y-3"><ErrorNotice error={photoQuery.error} spanish={spanish} /><Button variant="outline" className={subtleButton} onClick={() => void photoQuery.refetch()}>{spanish ? "Reintentar" : "Retry"}</Button></div>
            : photoQuery.data && <div className="space-y-4 p-4">{photoQuery.data.data.contests.map(contestPhoto => <section key={contestPhoto.id}>
              <h5 className="mb-2 font-semibold">{contestPhoto.name}</h5><ol className="divide-y divide-[#e6e9e2] overflow-hidden rounded-lg border border-[#dfe4dc]">
                {contestPhoto.rows.map(row => <li key={row.teamKey} className="grid grid-cols-[2rem_minmax(0,1fr)_auto_auto] gap-3 p-3 text-sm"><span className="font-mono">#{row.rank}</span><span>{row.name}</span><span className="font-mono">{row.leads} {spanish ? "leads" : "leads"}</span><span className="font-mono">{row.points} {spanish ? "pts" : "pts"}</span></li>)}
              </ol>
            </section>)}</div>}
      </section>}
    </section>}
    <p className="rounded-xl border border-[#d8d1bd] bg-[#faf6e9] p-3 text-sm text-[#62573d]">{spanish ? "Un punto es una mudanza actualmente Programada/Realizada con inventario. Este concurso no verifica pagos." : "A point is a currently booked/performed move with inventory. This contest does not verify payments."}</p>

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label={spanish ? "Progreso del reto" : "Challenge progress"}>
      <Metric label={spanish ? "Mudanzas del equipo" : "Team moves"} value={report.goal.moves.toLocaleString()} note={report.goal.daysLeft > 0 ? (spanish ? `${report.goal.daysLeft} días restantes` : `${report.goal.daysLeft} days left`) : (spanish ? "Cierre del reto" : "Challenge closed")} />
      <Metric label={spanish ? "Meta base" : "Base goal"} value={report.goal.target.toLocaleString()} note={spanish ? "Mudanzas" : "Moves"} />
      <Metric label={spanish ? "Meta stretch" : "Stretch goal"} value={report.goal.stretch.toLocaleString()} note={report.goal.level === "stretch" ? (spanish ? "Meta stretch alcanzada" : "Stretch goal reached") : report.goal.level === "base" ? (spanish ? "Meta base alcanzada" : "Base goal reached") : (spanish ? "En progreso" : "In progress")} />
      <div className="rounded-xl border border-[#e6c8b1] bg-[#fff4eb] p-4">
        <p className="text-xs font-semibold uppercase tracking-[.1em] text-[#8b4629]">{spanish ? "Liderazgo actual" : "Current leader"}</p>
        <p className="mt-2 font-semibold text-[#713f29]">{winner?.row?.name ?? (spanish ? "Sin ganador elegible todavía" : "No eligible winner yet")}</p>
        <p className="mt-1 text-xs text-[#765b4b]">{winner ? `${winner.contest.name} · ${winner.row?.points} ${spanish ? "puntos" : "points"}` : (spanish ? "Confirma los mínimos y la asignación para determinar elegibilidad." : "Confirm minimums and assignments to determine eligibility.")}</p>
      </div>
    </section>
    <div className="space-y-2">
      <div className="flex justify-between text-xs font-medium text-[#58675e]"><span>{spanish ? "Avance hacia la meta base" : "Progress toward base goal"}</span><span>{report.goal.target > 0 ? Math.min(100, report.goal.moves / report.goal.target * 100).toLocaleString(undefined, { maximumFractionDigits: 1 }) : "0"}%</span></div>
      <progress className="h-3 w-full overflow-hidden rounded-full accent-[#e06a37]" max={Math.max(1, report.goal.target)} value={Math.min(report.goal.moves, report.goal.target)} aria-label={spanish ? "Avance de mudanzas" : "Moves progress"} />
      <div className="flex justify-between text-xs font-medium text-[#58675e]"><span>{spanish ? "Avance hacia la meta ampliada" : "Progress toward stretch goal"}</span><span>{report.goal.moves} / {report.goal.stretch}</span></div>
      <progress className="h-3 w-full overflow-hidden rounded-full accent-[#e06a37]" max={Math.max(1, report.goal.stretch)} value={Math.min(report.goal.moves, report.goal.stretch)} aria-label={spanish ? "Avance meta ampliada" : "Stretch goal progress"} />
      <div className="flex flex-wrap gap-3 text-sm">{report.contests.map(c => <p key={c.id} className="rounded-lg bg-[#fff4eb] px-3 py-2 text-[#843f24]">{c.name}: {report.goal.level === "inactive" ? (spanish ? "por activar " : "not yet active ") : report.goal.level === "stretch" ? (spanish ? "premio ampliado " : "stretch prize ") : (spanish ? "premio activo " : "active prize ")}{new Intl.NumberFormat(spanish ? "es-MX" : "en-US", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(report.goal.level === "stretch" ? c.settings.stretchPrize : c.settings.prize)}</p>)}</div>
    </div>

    <section className={`${basePanel} overflow-hidden`}>
      <header className="flex flex-col gap-3 border-b border-[#e0e4dd] bg-[#f4f6ef] p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex items-center gap-3"><span className="rounded-lg bg-[#e4ebe1] p-2 text-[#486052]"><Trophy className="h-5 w-5" /></span><div><h3 className="font-semibold">{spanish ? "Clasificación de equipos" : "Team standings"}</h3><p className="mt-1 text-xs text-[#6a766e]">{spanish ? "Empates comparten posición. Los mínimos pendientes se muestran por confirmar." : "Ties share a rank. Pending minimums remain unconfirmed."}</p></div></div>
        <PlatformSelect aria-label={spanish ? "Ranking de competencia" : "Competition ranking"} value={rankingContest} onChange={e => setRankingContest(e.target.value as ContestId)} className={inputClass}>
          <option value="branches">{spanish ? "Sucursales" : "Branches"}</option><option value="call_center">Call center</option>
        </PlatformSelect>
        {currentUserRow && <Button variant="outline" size="sm" className={subtleButton} onClick={() => {
          setRankingContest(report.contests.find(c => c.rows.some(r => r === currentUserRow))!.id);
          requestAnimationFrame(() => { const node = rowRefs.current[currentUserRow.teamKey]; node?.scrollIntoView({ behavior: "smooth", block: "center" }); node?.focus({ preventScroll: true }); });
        }}><ArrowDown className="mr-2 h-4 w-4" />{spanish ? "Encontrar mi posición" : "Find my position"}</Button>}
      </header>
      <div className="space-y-5 p-4 sm:p-5">
        {report.contests.filter(item => item.id === rankingContest).map(item => <section key={item.id} aria-label={item.name}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">{item.name}</h4><span className="text-xs text-[#68736d]">{item.effectiveStart} – {item.effectiveEnd}{item.datesPending ? ` · ${spanish ? "Fechas pendientes" : "Dates pending"}` : ""}</span></div>
          {item.rows.length ? <ol className="divide-y divide-[#e6e9e2] overflow-hidden rounded-xl border border-[#dfe4dc]">
            {item.rows.map(row => {
              const mine = row.userIds.includes(view.viewerId);
              const canOpen = detailAllowed(row);
              return <li key={row.teamKey} ref={node => { rowRefs.current[row.teamKey] = node; }} tabIndex={-1}
                className={`grid grid-cols-[2.3rem_minmax(0,1fr)] gap-x-3 gap-y-2 p-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#a55a37] sm:grid-cols-[2.3rem_minmax(0,1fr)_repeat(4,minmax(4rem,.45fr))] ${mine ? "bg-[#fff4eb]" : "bg-[#fffdf8]"}`}>
                <span className="font-mono text-sm font-semibold text-[#53685c]">{row.rank == null ? "—" : `#${row.rank}`}</span>
                <button type="button" disabled={!canOpen} onClick={() => { setSelectedDetails(row); setSelectedContestId(item.id); }} className={`min-w-0 text-left text-sm ${canOpen ? "hover:underline" : "cursor-default"} ${mine ? "font-semibold text-[#843f24]" : "text-[#34483e]"}`}>
                  {row.name}{mine && <span className="ml-2 inline-flex rounded-full bg-[#f3dfcf] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">{spanish ? "Tú / Tu sucursal" : "You / Your branch"}</span>}
                  {row.winner && row.eligible && <span className="ml-2 text-xs font-semibold text-[#8b4629]">{spanish ? "Ganador" : "Winner"}</span>}
                </button>
                <span className="col-span-2 flex justify-between text-xs sm:col-span-1 sm:block"><span>{spanish ? "Leads" : "Leads"} </span><strong className="font-mono">{row.leads}</strong></span>
                <span className="flex justify-between text-xs sm:block"><span>{spanish ? "Puntos" : "Points"} </span><strong className="font-mono">{row.points}</strong></span>
                <span className="flex justify-between text-xs sm:block"><span>{spanish ? "Conversión" : "Conversion"} </span><strong className="font-mono">{row.conversion.toFixed(1)}%</strong></span>
                <span className="flex justify-between text-xs sm:block"><span>{spanish ? "Cambio vs. última foto" : "Change vs. latest photo"} </span><strong className="font-mono">{row.change == null ? "—" : row.change > 0 ? `↑ ${row.change}` : row.change < 0 ? `↓ ${-row.change}` : "="}</strong></span>
                <div className="col-span-2 flex flex-wrap gap-x-3 text-[11px] text-[#68736d] sm:col-span-6">
                  <span>{row.eligibilityPending ? (spanish ? "Por confirmar" : "Pending") : row.eligible ? (spanish ? "Elegible" : "Eligible") : (spanish ? "No elegible" : "Not eligible")}</span>
                  {row.missingLeads > 0 && <span>{spanish ? `Faltan ${row.missingLeads} leads` : `${row.missingLeads} leads short`}</span>}
                  {row.missingPoints > 0 && <span>{spanish ? `Faltan ${row.missingPoints} puntos` : `${row.missingPoints} points short`}</span>}
                  {!canOpen && <span>{spanish ? "Detalles restringidos" : "Details restricted"}</span>}
                </div>
              </li>;
            })}
          </ol> : <p className="rounded-lg bg-[#f8f8f2] p-4 text-sm text-[#6a766e]">{spanish ? "Aún no hay posiciones disponibles." : "No standings are available yet."}</p>}
        </section>)}
      </div>
      <p className="flex items-start gap-2 border-t border-[#e0e4dd] p-4 text-xs leading-5 text-[#6a766e]"><CircleHelp className="mt-0.5 h-4 w-4 shrink-0" />{spanish ? "Solo abre los detalles de tu propia fila o de las filas permitidas por tu rol. Las posiciones se basan en evidencia del reporte." : "Details open only for your own row or rows allowed by your role. Standings reflect report evidence."}</p>
    </section>

    {selectedDetails && <section className={`${basePanel} overflow-hidden`} aria-label={spanish ? "Detalle de leads" : "Lead detail"}>
      <header className="flex items-center justify-between gap-3 border-b border-[#e0e4dd] bg-[#f4f6ef] p-4"><div><h3 className="font-semibold">{selectedDetails.name} · {spanish ? "Leads permitidos" : "Permitted leads"}</h3><p className="text-xs text-[#68736d]">{spanish ? "Solo datos de referencia y etapa; no se muestran datos del cliente." : "Reference and stage only; customer fields are not shown."}</p></div><Button variant="outline" className={subtleButton} onClick={() => setSelectedDetails(null)}>{spanish ? "Cerrar" : "Close"}</Button></header>
      {detailItems.length ? <div className="divide-y divide-[#e6e9e2]">{detailItems.map(detail => <article key={detail.id} className="grid gap-2 p-4 sm:grid-cols-[minmax(8rem,.5fr)_minmax(0,1fr)_auto]">
        <div><p className="font-mono text-sm font-semibold">{detail.reference}</p><p className="mt-1 text-xs text-[#68736d]">{detail.generatorName}</p></div>
        <div className="text-xs leading-5 text-[#536158]"><p>{spanish ? "Enviado" : "Submitted"}: {formatTime(detail.submittedAt, spanish)} · {spanish ? "Programado" : "Programmed"}: {formatTime(detail.programmedAt, spanish)}</p><p>{spanish ? "Etapa" : "Stage"}: {detail.stage} · {detail.inventory ? (spanish ? "Incluye inventario" : "Includes inventory") : (spanish ? "Sin inventario" : "No inventory")}</p><p>{spanish ? detail.reason : detail.reasonEn}</p></div>
        <div className="flex flex-wrap items-center gap-2 text-xs"><span className={`rounded-full px-2 py-1 ${detail.lead ? "bg-[#e4ebe1] text-[#385444]" : "bg-[#f1e7df] text-[#79533e]"}`}>{detail.lead ? (spanish ? "Lead" : "Lead") : (spanish ? "Sin lead" : "No lead")}</span><span className="rounded-full bg-[#f3dfcf] px-2 py-1 text-[#843f24]">{detail.point ? (spanish ? "Punto" : "Point") : (spanish ? "Sin punto" : "No point")}</span>
          {view.canManage && <Button size="sm" variant="outline" className="border-[#cbd4cb]" disabled={!!busy} onClick={() => {
            const reason = window.prompt(spanish ? "Motivo para excluir/reincluir este lead:" : "Reason to exclude/include this lead:");
            if (reason?.trim()) void run(`override-${detail.id}`, () => contestRequest("/overrides", { method: "POST", body: JSON.stringify({ contestId: detail.contestId, leadId: detail.id, excluded: !detail.reason.startsWith("Excluido:"), reason: reason.trim() }) }));
          }}>{detail.reason.startsWith("Excluido:") ? (spanish ? "Reincluir" : "Include") : (spanish ? "Excluir" : "Exclude")}</Button>}</div>
      </article>)}</div> : <p className="p-4 text-sm text-[#68736d]">{spanish ? "No hay detalles visibles para esta fila." : "No details are available for this row."}</p>}
    </section>}

    {view.canManage && <section className={`${basePanel} p-4 sm:p-5`}>
      <div className="mb-4 flex items-center gap-3"><span className="rounded-lg bg-[#e4ebe1] p-2 text-[#486052]"><CalendarDays className="h-5 w-5" /></span><div><h3 className="font-semibold">{spanish ? "Administrar el reto" : "Manage challenge"}</h3><p className="mt-1 text-xs text-[#68736d]">{spanish ? "Los cambios de competencia se guardan por versión." : "Competition changes are saved against their version."}</p></div></div>
      <div className="space-y-4">
        {report.contests.map(item => <SettingsEditor key={item.id} contest={item} onSave={saveSettings} busy={busy === `settings-${item.id}`} spanish={spanish} />)}
      </div>
    </section>}

    {view.canManage && <section className={`${basePanel} p-4 sm:p-5`}>
      <div className="flex items-start gap-3"><span className="rounded-lg bg-[#e4ebe1] p-2 text-[#486052]"><Users className="h-5 w-5" /></span><div><h3 className="font-semibold">{spanish ? "Personas y equipos" : "People & teams"}</h3><p className="mt-1 text-xs leading-5 text-[#68736d]">{spanish ? "Revisa coincidencias, managers, cuentas sin asignar y equipos." : "Review matches, managers, unassigned accounts and teams."}</p></div></div>
      <div className="mt-4">
        <div className="rounded-xl border border-[#dfe4dc] bg-[#f8f8f2] p-4">
          <h4 className="font-semibold">{spanish ? "Asignar / corregir integrante" : "Assign / correct participant"}</h4>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>{spanish ? "Usuario / email" : "User / email"}
              <PlatformSelect value={rosterUser} searchable aria-label={spanish ? "Seleccionar cuenta" : "Select account"} className={`${inputClass} w-full`} onChange={event => {
                const value = event.target.value; setRosterUser(value);
                setMultipleConfirm(false); setMultipleReason("");
                const p = participants.find(item => item.id === value);
                if (p) {
                  const normalizedName = p.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
                  setRosterEmail(p.email);
                  if (normalizedName === "pablo cardenas") {
                    setRosterTeam("branch-6"); setRosterName("Anzures - Polanco"); setRosterContest("branches"); setRosterKind("competitor");
                  } else if (p.teamKey.toLowerCase() === "sanantonio") {
                    setRosterTeam("branch-7"); setRosterName("Periférico San Antonio"); setRosterContest("branches"); setRosterKind("competitor");
                  } else if (!p.teamKey || p.kind === "unassigned" || /unmatched|unresolved|pending/i.test(p.matchStatus)) {
                    const emailKey = p.email.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
                    setRosterTeam(`pending-${emailKey}`); setRosterName(`${p.name} · Pendiente`); setRosterContest("branches"); setRosterKind("competitor");
                  } else {
                    setRosterTeam(p.teamKey); setRosterName(p.teamName); setRosterContest(p.contestId); setRosterKind(p.kind);
                  }
                } else {
                  const u = view.unassigned.find(item => item.userId === value);
                  if (u) {
                    const emailKey = u.email.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
                    setRosterTeam(`pending-${emailKey}`); setRosterName(`${u.name} · Pendiente`); setRosterContest("branches"); setRosterKind("competitor"); setRosterEmail(u.email);
                  }
                }
              }}>
                <option value="">{spanish ? "Selecciona una cuenta" : "Select an account"}</option>
                {participants.map(p => <option value={p.id} key={`p-${p.id}`}>{p.name} · {p.email} · {p.kind}</option>)}
                {view.unassigned.map(u => <option value={u.userId} key={`u-${u.userId}`}>{u.name} · {u.email} · {spanish ? "sin asignar" : "unassigned"}</option>)}
              </PlatformSelect>
            </label>
            <label className={labelClass}>{spanish ? "Competencia" : "Competition"}<PlatformSelect disabled={isPablo || rosterTeam.startsWith("pending-")} value={rosterContest} className={`${inputClass} w-full`} onChange={event => setRosterContest(event.target.value as ContestId)}>{report.contests.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</PlatformSelect></label>
            <label className={labelClass}>{spanish ? "Equipo (clave)" : "Team (key)"}<input disabled={isPablo} className={inputClass} value={rosterTeam} onChange={event => setRosterTeam(event.target.value)} /></label>
            <label className={labelClass}>{spanish ? "Nombre del equipo" : "Team name"}<input disabled={isPablo} className={inputClass} value={rosterName} onChange={event => setRosterName(event.target.value)} /></label>
            <label className={labelClass}>{spanish ? "Tipo" : "Kind"}<PlatformSelect value={rosterKind} className={`${inputClass} w-full`} onChange={event => setRosterKind(event.target.value as Participant["kind"])}><option value="competitor">{spanish ? "Competidor" : "Competitor"}</option><option value="manager">Manager</option><option value="unassigned">{spanish ? "Sin asignar" : "Unassigned"}</option></PlatformSelect></label>
            {!rosterUser && <label className={labelClass}>{spanish ? "Correo" : "Email"}<input className={inputClass} type="email" value={rosterEmail} onChange={event => setRosterEmail(event.target.value)} /></label>}
          </div>
          {view.unmatched.length > 0 && <div className="mt-3 rounded-lg border border-[#e6c8b1] bg-[#fff4eb] p-3"><p className="text-xs font-semibold text-[#8b4629]">{spanish ? `Cuentas sin coincidencia (${view.unmatched.length})` : `Unmatched accounts (${view.unmatched.length})`}</p><ul className="mt-1 space-y-1 text-xs text-[#765b4b]">{view.unmatched.map(person => <li key={person.id}>{person.name} · {person.email} · {person.matchStatus}</li>)}</ul></div>}
          <div className="mt-3 space-y-2 rounded-lg border border-[#e6c8b1] bg-[#fff4eb] p-3">
            <label className="flex items-start gap-2 text-xs leading-5 text-[#765b4b]"><input type="checkbox" disabled={!isOwner} checked={multipleConfirm} onChange={event => setMultipleConfirm(event.target.checked)} className="mt-1 accent-[#d96d3b]" /><span>{spanish ? "Confirmo que esta cuenta puede pertenecer a dos sucursales. Solo el propietario puede confirmar." : "I confirm this account can belong to two branches. Owner confirmation is required."}{!isOwner && <span className="block">{spanish ? "Tu cuenta no puede confirmar esta excepción." : "Your account cannot confirm this exception."}</span>}</span></label>
            {multipleConfirm && <label className={labelClass}>{spanish ? "Motivo obligatorio" : "Required reason"}<input className={inputClass} value={multipleReason} onChange={event => setMultipleReason(event.target.value)} /></label>}
          </div>
          <Button className="mt-3 bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={!!busy || !rosterUser || !rosterHasUser || !rosterTeam || !rosterName || (multipleConfirm && (!multipleReason.trim() || !isOwner))}
            onClick={() => {
              const existing = participants.find(p => p.id === rosterUser);
              const matchedUnassigned = view.unassigned.find(user => user.email === existing?.email);
              const payload = { userId: existing?.userId ?? matchedUnassigned?.userId ?? (existing ? "" : rosterUser), email: existing?.email ?? rosterEmail, teamKey: isPablo ? "branch-6" : rosterTeam, teamName: isPablo ? "Anzures - Polanco" : rosterName, kind: rosterKind, ...(multipleConfirm ? { confirmMultiple: true, reason: multipleReason.trim() } : {}) };
              if (existing && !multipleConfirm) void run("participant", () => contestRequest(`/participants/${encodeURIComponent(existing.id)}`, { method: "PUT", body: JSON.stringify(payload) }));
              else void run("participant", () => contestRequest("/participants", { method: "POST", body: JSON.stringify({ contestId: rosterContest, ...payload }) }));
            }}>{spanish ? "Guardar asignación" : "Save assignment"}</Button>
        </div>
      </div>
    </section>}

    {view.canManage && <section id="contest-email" className={`${basePanel} p-4 sm:p-5`}>
      <h3 className="font-semibold">{spanish ? "Preparar comunicación" : "Prepare email"}</h3>
      <p className="mt-1 text-xs leading-5 text-[#68736d]">{spanish ? "La vista previa queda ligada a una foto, competencia, destinatarios y CC. Cambiar cualquiera invalida la vista previa; enviar siempre requiere confirmación explícita." : "The preview is bound to a photo, competition, recipients and CC. Any change invalidates the preview; sending always requires explicit confirmation."}</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className={labelClass}>{spanish ? "Foto para correo y Excel" : "Photo for email and Excel"}
          <PlatformSelect value={emailPhotoId} aria-label={spanish ? "Elegir foto" : "Choose photo"} className={`${inputClass} w-full sm:min-w-64`}
            onChange={event => { setEmailPhotoId(event.target.value); setSelectedParticipants([]); setPreview(null); setSelectedMessage(""); }}>
            <option value="">{spanish ? "Selecciona una foto" : "Choose a photo"}</option>
            {snapshotOptions.map(photo => <option key={photo.id} value={photo.id}>{photo.label}{photo.isFinal ? ` · ${spanish ? "Resultado final" : "Final result"}` : ""}</option>)}
          </PlatformSelect>
        </label>
        <Button variant="outline" className={subtleButton} disabled={!emailPhotoId || !!busy} onClick={() => void exportXlsx()}><Download className="mr-2 h-4 w-4" />XLSX</Button>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>{spanish ? "Competencia" : "Competition"}<PlatformSelect value={emailContest} className={`${inputClass} w-full`} onChange={event => { setEmailContest(event.target.value as ContestId); setSelectedParticipants([]); setPreview(null); }}><option value="branches">{spanish ? "Sucursales" : "Branches"}</option><option value="call_center">Call center</option></PlatformSelect></label>
        <label className={labelClass}>{spanish ? "CC opcional (separados por coma)" : "Optional CC (comma-separated)"}<input className={inputClass} value={cc} onChange={event => { setCc(event.target.value); setPreview(null); }} /></label>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={includeAll} onChange={event => { setIncludeAll(event.target.checked); setPreview(null); }} className="accent-[#d96d3b]" />{spanish ? "Todos los destinatarios" : "All recipients"}</label>
      {!includeAll && <div className="mt-2 max-h-48 space-y-1 overflow-auto rounded-lg border border-[#dfe4dc] p-3">
        {emailPhotoQuery.isError && <ErrorNotice error={emailPhotoQuery.error} spanish={spanish} />}
        {emailPhotoQuery.data?.data.participants.filter(p => p.contestId === emailContest && p.kind === "competitor" && p.userId).map(p => <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedParticipants.includes(p.id)} onChange={event => { setSelectedParticipants(old => event.target.checked ? [...old, p.id] : old.filter(id => id !== p.id)); setPreview(null); }} className="accent-[#d96d3b]" />{p.name} · {p.email}</label>)}
      </div>}
      <Button className="mt-3 bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={!!busy || !emailPhotoId || (!includeAll && selectedParticipants.length === 0)} onClick={createPreview}>{spanish ? "Generar vista previa" : "Generate preview"}</Button>
      {preview && <div className="mt-4 space-y-3 border-t border-[#e0e4dd] pt-4">
        <p role={preview.readiness.ready ? "status" : "alert"} className={`rounded-lg p-3 text-sm ${preview.readiness.ready ? "bg-[#e4ebe1] text-[#385444]" : "bg-[#faf6e9] text-[#62573d]"}`}>
          {preview.readiness.ready ? (spanish ? "Listo para enviar después de confirmar." : "Ready to send after confirmation.") : (preview.readiness.reason || (spanish ? "El remitente aún no está listo. Puedes copiar el contenido." : "Sender is not ready. You can copy the content."))}
          {!preview.readiness.ready && <span className="block mt-1">{spanish ? "Revisa la configuración de envío; la vista previa y copia siguen disponibles." : "Review sender configuration; preview and copy remain available."}</span>}
        </p>
        <p className="text-xs text-[#68736d]">{spanish ? "Vista previa expira" : "Preview expires"}: {formatTime(preview.expiresAt, spanish)}</p>
        {preview.messages.map(message => <article key={message.recipientId} className="rounded-xl border border-[#dfe4dc] bg-[#f8f8f2] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-medium">{message.name} · {message.email}</p><p className="text-xs text-[#68736d]">{spanish ? "Asunto" : "Subject"}: {message.subject}</p></div><Button size="sm" variant="outline" className={subtleButton} onClick={() => void copyMessage(message)}>{selectedMessage === message.recipientId ? <Check className="mr-2 h-4 w-4" /> : null}{spanish ? "Copiar asunto y texto" : "Copy subject & text"}</Button></div>
          <iframe title={`${spanish ? "Vista previa de correo para" : "Email preview for"} ${message.name}`} sandbox="" srcDoc={message.html} className="mt-3 h-56 w-full rounded-lg border border-[#dfe4dc] bg-white" />
          <details className="mt-2"><summary className="cursor-pointer text-xs font-semibold text-[#526158]">{spanish ? "Ver texto sin formato" : "View plain text"}</summary><pre className="mt-2 whitespace-pre-wrap rounded-lg bg-[#fffdf8] p-3 text-xs">{message.text}</pre></details>
        </article>)}
        {preview.readiness.ready && <Button className="bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={!!busy || sendResult.length > 0} onClick={sendEmails}>{spanish ? "Enviar correos" : "Send emails"}</Button>}
        {sendResult.length > 0 && <div role="status" className="rounded-lg bg-[#e4ebe1] p-3 text-sm"><p className="font-semibold">{spanish ? "Resultado de envío" : "Send results"}</p>{sendResult.map(item => <p key={item}>{item}</p>)}</div>}
      </div>}
    </section>}

    {!view.canManage && <p className="rounded-xl border border-[#d7ddd4] bg-[#f8f8f2] p-4 text-xs leading-5 text-[#68736d]">{spanish ? "Los controles de administración y comunicación están disponibles solo para roles con permiso de gestión." : "Management and email controls are available only to roles with management permission."}</p>}
  </main>;
}
