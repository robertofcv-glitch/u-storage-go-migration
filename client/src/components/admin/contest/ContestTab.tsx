import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowDown, CalendarDays, Check, Download, RefreshCw, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PlatformSelect } from "@/components/ui/platform-select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useContest, contestRequest, contestScopeKey } from "@/hooks/useContest";
import type { Contest, ContestData, ContestDetail, ContestEmailPreview, ContestId, ContestSettings, Participant, Standing } from "@shared/contest";
import { DEFAULT_CONTEST_INTRO, isAnzuresOnlyParticipant } from "@shared/contest";
import { getContestBranches, normalizeContestBranchName } from "@shared/contestBranches";
import type { ContestBranch } from "@shared/contestBranches";
import { ContestRankings } from "./ContestRankings";

type PhotoMeta = { id: string; label: string; cutAt: string; capturedAt: string; isFinal: boolean };
type ContestPhoto = PhotoMeta & { data: ContestData };
type GenericEmailRecipients = { recipients: Array<{ id: string; name: string; email: string }>; warnings: string[] };

const basePanel = "rounded-2xl border border-[#d7ddd4] bg-[#fffdf8]";
const labelClass = "grid min-w-0 gap-1 text-xs font-medium text-[#657269]";
const inputClass = "h-10 min-w-0 rounded-lg border border-[#cbd4cb] bg-[#fffdf8] px-3 text-sm text-[#293d34] outline-none focus-visible:ring-2 focus-visible:ring-[#a55a37]";
const subtleButton = "border-[#cbd4cb] bg-[#fffdf8] text-[#31463b]";
const fieldNumber = (value: number | null) => value == null ? "" : String(value);
const callCenterTeamNames: Record<string, string> = {
  fcervantes: "F. Cervantes",
  ggarcia: "G. García",
  aaguilar: "A. Aguilar",
  manager: "Call center",
};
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
  const info = err?.messageFromServer || (err?.status === 503 || err?.reason === "schema_or_access_required"
    ? (spanish ? "Se requiere revisar el esquema o el acceso. No mostramos información antigua como si fuera actual." : "Schema or access review is required. Previous data is not presented as current.")
    : err?.status === 403
      ? (spanish ? "Verifica los permisos de tu rol activo. Tus cambios locales se conservaron." : "Check your active-role permissions. Your local edits were preserved.")
      : (spanish ? "Intenta de nuevo. Tus cambios locales se conservaron." : "Please retry. Your local edits were preserved."));
  return <section role="alert" className="rounded-xl border border-[#bd7259]/40 bg-[#fff4ef] p-4 text-sm text-[#743c2b]">
    <h3 className="font-semibold">{title}</h3><p className="mt-1 leading-5">{info}</p>
    {err?.supportReference && <p className="mt-2 break-all text-xs">{spanish ? "Referencia de soporte" : "Support reference"}: {err.supportReference}</p>}
  </section>;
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
    (settings.individualPrize == null || (Number.isFinite(settings.individualPrize) && settings.individualPrize >= 0)) &&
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
    ...(contest.id === "branches" ? [{ key: "individualPrize" as const, label: spanish ? "Premio opcional individual ($)" : "Optional individual prize ($)", type: "number" as const, nullable: true }] : []),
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

type ContestTabMode = "leaderboard" | "configuration";

export default function ContestTab({ mode = "leaderboard" }: { mode?: ContestTabMode }) {
  const { i18n } = useTranslation();
  const spanish = i18n.language.startsWith("es");
  const isConfiguration = mode === "configuration";
  const queryClient = useQueryClient();
  const [openPhotoId, setOpenPhotoId] = useState<string | null>(null);
  const [photoPendingDelete, setPhotoPendingDelete] = useState<PhotoMeta | null>(null);
  const [emailPhotoId, setEmailPhotoId] = useState("");
  const contest = useContest();
  const view = contest.view;
  const snapshotOptions = ([...(view?.snapshots ?? [])] as PhotoMeta[])
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt));
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState<unknown>(null);
  const [selectedDetails, setSelectedDetails] = useState<Standing | null>(null);
  const [selectedContestId, setSelectedContestId] = useState<ContestId | null>(null);
  const [selectedRowOption, setSelectedRowOption] = useState("");
  const [selectedParticipants, setSelectedParticipants] = useState<string[]>([]);
  const [includeAll, setIncludeAll] = useState(true);
  const [includeGeneric, setIncludeGeneric] = useState(true);
  const [selectedGenericRecipients, setSelectedGenericRecipients] = useState<string[]>([]);
  const [cc, setCc] = useState("");
  const [preview, setPreview] = useState<ContestEmailPreview | null>(null);
  const [selectedMessage, setSelectedMessage] = useState("");
  const [copiedMessage, setCopiedMessage] = useState("");
  const [sendResult, setSendResult] = useState<string[]>([]);
  const [testEmails, setTestEmails] = useState("");
  const [testResult, setTestResult] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [intro, setIntro] = useState(DEFAULT_CONTEST_INTRO);
  const [previewWidth, setPreviewWidth] = useState<"desktop" | "phone">("desktop");
  const [confirmSend, setConfirmSend] = useState(false);
  const previewRef = useRef<ContestEmailPreview | null>(null);
  const photoHistoryRef = useRef<HTMLDetailsElement | null>(null);
  const publishPreview = (next: ContestEmailPreview | null) => {
    previewRef.current = next;
    setPreview(next);
  };
  const clearEmailPreview = () => { publishPreview(null); setCopiedMessage(""); };
  const emailContentLocked = ["email-preview", "email-test", "email-send"].includes(busy);
  const [multipleConfirm, setMultipleConfirm] = useState(false);
  const [multipleReason, setMultipleReason] = useState("");
  const [additionalBranchKey, setAdditionalBranchKey] = useState("");
  const [localBranchCatalog, setLocalBranchCatalog] = useState<ContestBranch[]>([]);
  const [branchName, setBranchName] = useState("");
  const [branchError, setBranchError] = useState<unknown>(null);
  const [branchFeedback, setBranchFeedback] = useState("");
  const [preferredBranchKey, setPreferredBranchKey] = useState("");
  const [rosterFeedback, setRosterFeedback] = useState("");
  const [rosterUser, setRosterUser] = useState("");
  const [rosterTeam, setRosterTeam] = useState("");
  const [rosterContest, setRosterContest] = useState<ContestId>("branches");
  const [emailContest, setEmailContest] = useState<ContestId>("branches");
  const [rosterKind, setRosterKind] = useState<Participant["kind"]>("competitor");
  const [assignedSearch, setAssignedSearch] = useState("");
  const [unassignedSearch, setUnassignedSearch] = useState("");
  const photoQuery = useQuery<ContestPhoto>({
    queryKey: [...contestScopeKey(contest.identityScope), "photo", openPhotoId],
    enabled: isConfiguration && !!openPhotoId && !!view?.canManage,
    queryFn: ({ signal }) => contestRequest<ContestPhoto>(`/snapshots/${encodeURIComponent(openPhotoId!)}`, { signal }),
    staleTime: 0, gcTime: 0, retry: false, refetchOnMount: "always",
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const emailPhotoQuery = useQuery<ContestPhoto>({
    queryKey: [...contestScopeKey(contest.identityScope), "email-photo", emailPhotoId],
    enabled: isConfiguration && !!emailPhotoId && !!view?.canManage,
    queryFn: ({ signal }) => contestRequest<ContestPhoto>(`/snapshots/${encodeURIComponent(emailPhotoId)}`, { signal }),
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const genericRecipientsQuery = useQuery<GenericEmailRecipients>({
    queryKey: [...contestScopeKey(contest.identityScope), "emails", "recipients", emailPhotoId],
    enabled: isConfiguration && !!emailPhotoId && emailContest === "branches" && !!view?.canManage,
    queryFn: ({ signal }) => contestRequest<GenericEmailRecipients>(`/emails/recipients?snapshotId=${encodeURIComponent(emailPhotoId)}`, { signal }),
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  useEffect(() => {
    clearEmailPreview(); setOpenPhotoId(null); setEmailPhotoId(""); setSelectedDetails(null); setSelectedContestId(null); setSelectedRowOption("");
    setRosterUser(""); setRosterTeam(""); setRosterContest("branches"); setPreferredBranchKey(""); setLocalBranchCatalog([]);
    setBranchName(""); setBranchError(null); setBranchFeedback(""); setRosterFeedback("");
    setSendResult([]); setTestResult([]); setTestEmails(""); setSubject(""); setIntro(DEFAULT_CONTEST_INTRO);
    setSelectedParticipants([]); setSelectedGenericRecipients([]);
    setSelectedMessage(""); setConfirmSend(false); setActionError(null);
  }, [contest.identityScope]);
  const invalidate = () => {
    clearEmailPreview();
    setSelectedMessage("");
    setSendResult([]);
    void queryClient.invalidateQueries({ queryKey: contestScopeKey(contest.identityScope) });
  };
  const run = async (key: string, action: () => Promise<unknown>, refresh = true) => {
    if (busy) return;
    setBusy(key); setActionError(null);
    try { await action(); if (refresh) invalidate(); }
    catch (error) { setActionError(error); }
    finally { setBusy(""); }
  };
  const participants = (view?.report?.participants ?? []).filter(p => p.kind !== "admin");
  const branchSettings = view?.report?.contests.find(item => item.id === "branches")?.settings;
  const serverBranchCatalog = getContestBranches(branchSettings, participants);
  const branchCatalog: ContestBranch[] = [
    ...serverBranchCatalog,
    ...localBranchCatalog.filter(branch => !serverBranchCatalog.some(item => item.key === branch.key)),
  ];
  const branchNameByKey = new Map(branchCatalog.map(branch => [branch.key, branch.name]));
  const selectedParticipant = rosterUser.startsWith("participant:")
    ? participants.find(person => person.id === rosterUser.slice("participant:".length))
    : undefined;
  const selectedUnassigned = rosterUser.startsWith("unassigned:")
    ? view?.unassigned.find(person => person.userId === rosterUser.slice("unassigned:".length))
    : undefined;
  const selectedAccount = selectedParticipant ?? selectedUnassigned;
  const selectedUserId = selectedParticipant?.userId ?? selectedUnassigned?.userId ?? "";
  const isPablo = isAnzuresOnlyParticipant(selectedAccount?.email, selectedAccount?.name);
  const isPendingParticipant = (person: Participant) =>
    person.kind === "unassigned" || person.matchStatus === "pending_branch" || /^pending[:-]/i.test(person.teamKey);
  const pendingParticipants = participants.filter(person => !!person.userId && isPendingParticipant(person));
  const assignedQuery = assignedSearch.trim().toLowerCase();
  const unassignedQuery = unassignedSearch.trim().toLowerCase();
  const assignedAccounts = participants.filter(person => !!person.userId && !isPendingParticipant(person) &&
    `${person.name} ${person.email} ${person.teamName}`.toLowerCase().includes(assignedQuery));
  const unassignedAccountMap = new Map<string, { userId: string; name: string; email: string; selection: string }>();
  pendingParticipants.forEach(person => {
    if (!unassignedAccountMap.has(person.userId!)) unassignedAccountMap.set(person.userId!, {
      userId: person.userId!, name: person.name, email: person.email, selection: `participant:${person.id}`,
    });
  });
  (view?.unassigned ?? []).forEach(person => {
    if (!unassignedAccountMap.has(person.userId)) {
      const participant = participants.find(item => item.userId === person.userId);
      unassignedAccountMap.set(person.userId, {
        userId: person.userId, name: person.name, email: person.email,
        selection: participant ? `participant:${participant.id}` : `unassigned:${person.userId}`,
      });
    }
  });
  const unassignedAccounts = [...unassignedAccountMap.values()].filter(person =>
    `${person.name} ${person.email}`.toLowerCase().includes(unassignedQuery));
  const selectRosterAccount = (value: string) => {
    setRosterUser(value);
    setUnassignedSearch("");
    setMultipleConfirm(false);
    setMultipleReason("");
    setAdditionalBranchKey("");
    setRosterFeedback("");
    const selectedBranchPreference = preferredBranchKey;
    setPreferredBranchKey("");
    const person = value.startsWith("participant:")
      ? participants.find(item => item.id === value.slice("participant:".length))
      : undefined;
    const account = value.startsWith("unassigned:")
      ? view?.unassigned.find(item => item.userId === value.slice("unassigned:".length))
      : undefined;
    const selected = person ?? account;
    if (!selected) {
      setRosterTeam("");
      setRosterContest("branches");
      setRosterKind("competitor");
      return;
    }
    if (isAnzuresOnlyParticipant(selected.email, selected.name)) {
      setRosterTeam(branchCatalog.find(branch => branch.key === "branch-6")?.key ?? "");
      setRosterContest("branches");
      setRosterKind("competitor");
      return;
    }
    const pendingSelection = !person || isPendingParticipant(person);
    if (pendingSelection && selectedBranchPreference && branchNameByKey.has(selectedBranchPreference)) {
      setRosterContest("branches");
      setRosterTeam(selectedBranchPreference);
      setRosterKind("competitor");
    } else if (person?.contestId === "call_center") {
      setRosterContest("call_center");
      setRosterTeam(person.teamKey);
      setRosterKind(person.kind);
    } else {
      setRosterContest("branches");
      setRosterTeam(person && branchNameByKey.has(person.teamKey) ? person.teamKey : "");
      setRosterKind("competitor");
    }
  };

  const saveSettings = (id: ContestId, version: number, settings: ContestSettings) => {
    const editable: ContestSettings = { ...settings };
    delete editable.ownerId;
    delete editable.branchCatalog;
    return run(`settings-${id}`, () => contestRequest(`/${id}/settings`, { method: "PUT", body: JSON.stringify({ version, settings: editable }) }));
  };
  const copyMessage = async (message: ContestEmailPreview["messages"][number]) => {
    try {
      await navigator.clipboard.writeText(`${message.subject}\n\n${message.text}`);
      setCopiedMessage(message.recipientId);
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
    clearEmailPreview(); setSelectedMessage(""); setActionError(null);
    void run("email-preview", async () => {
      const result = await contestRequest<ContestEmailPreview>("/emails/preview", {
        method: "POST",
        body: JSON.stringify({
          snapshotId: emailPhotoId,
          contestId: emailContest,
          participantIds: includeAll ? "all" : selectedParticipants,
          genericRecipientIds: emailContest === "branches" && includeGeneric
            ? (includeAll ? "all" : selectedGenericRecipients)
            : [],
          cc: cc.split(",").map(email => email.trim()).filter(Boolean),
          subject,
          intro,
        }),
      });
      publishPreview(result);
      setSubject(result.subject);
      setIntro(result.intro);
      setSelectedMessage(result.messages[0]?.recipientId ?? "");
      setTestResult([]);
      setSendResult([]);
      return result;
    }, false);
  };

  const emailPreviewFor = async (photoId: string) => contestRequest<ContestEmailPreview>("/emails/preview", {
    method: "POST",
    body: JSON.stringify({
      snapshotId: photoId,
      contestId: emailContest,
      participantIds: includeAll ? "all" : selectedParticipants,
      genericRecipientIds: emailContest === "branches" && includeGeneric
        ? (includeAll ? "all" : selectedGenericRecipients)
        : [],
      cc: cc.split(",").map(email => email.trim()).filter(Boolean),
      subject,
      intro,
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
      clearEmailPreview();
      void queryClient.invalidateQueries({ queryKey: contestScopeKey(contest.identityScope) });
      if (withEmail) {
        const nextPreview = await emailPreviewFor(photoId);
        publishPreview(nextPreview);
        setSubject(nextPreview.subject);
        setIntro(nextPreview.intro);
        setSelectedMessage(nextPreview.messages[0]?.recipientId ?? "");
        setTestResult([]);
        setSendResult([]);
        window.setTimeout(() => document.getElementById("contest-email")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
      } else {
        window.setTimeout(() => { if (photoHistoryRef.current) photoHistoryRef.current.open = true; }, 0);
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

  const deletePhoto = (photo: PhotoMeta) => setPhotoPendingDelete(photo);

  const confirmDeletePhoto = async () => {
    const photo = photoPendingDelete;
    if (!photo || busy) return;
    setBusy(`delete-${photo.id}`);
    setActionError(null);
    try {
      await contestRequest(`/snapshots/${encodeURIComponent(photo.id)}`, { method: "DELETE" });
      queryClient.removeQueries({ queryKey: [...contestScopeKey(contest.identityScope), "photo", photo.id], exact: true });
      queryClient.removeQueries({ queryKey: [...contestScopeKey(contest.identityScope), "email-photo", photo.id], exact: true });
      queryClient.removeQueries({ queryKey: [...contestScopeKey(contest.identityScope), "emails", "recipients", photo.id], exact: true });
      if (openPhotoId === photo.id) setOpenPhotoId(null);
      if (emailPhotoId === photo.id) { setEmailPhotoId(""); clearEmailPreview(); }
      setPhotoPendingDelete(null);
      invalidate();
    } catch (error) {
      setActionError(error);
    } finally {
      setBusy("");
    }
  };

  const sendEmails = () => {
    if (!preview?.readiness.ready || !preview.testApproved || !preview.previewToken) return;
    void run("email-send", async () => {
      const result = await contestRequest<{ results: Array<{ recipientId: string; status: string; reason?: string }> }>("/emails/send", {
        method: "POST",
        body: JSON.stringify({ previewToken: preview.previewToken, key: crypto.randomUUID(), confirm: true, contentRevision: preview.contentRevision }),
      });
      setSendResult(result.results.map(item => `${preview.messages.find(message => message.recipientId === item.recipientId)?.email ?? item.recipientId}: ${item.status}${item.reason ? ` · ${item.reason}` : ""}`));
      setConfirmSend(false);
      return result;
    }, false);
  };

  const sendTest = () => {
    const message = preview?.messages.find(item => item.recipientId === selectedMessage);
    if (!preview?.previewToken || !message) return;
    const testedToken = preview.previewToken;
    const testedRevision = preview.contentRevision;
    const addresses = testEmails.split(",").map(value => value.trim()).filter(Boolean);
    if (addresses.some(email => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      const messageFromServer = spanish ? "Revisa las direcciones de prueba; sepáralas con comas." : "Check the test email addresses; separate them with commas.";
      setActionError(Object.assign(new Error(messageFromServer), { messageFromServer }));
      return;
    }
    void run("email-test", async () => {
      publishPreview({ ...preview, testApproved: false });
      const result = await contestRequest<{ results: Array<{ email: string; status: string; reason?: string; supportReference?: string }>; testApproved: boolean }>("/emails/test", {
        method: "POST",
        body: JSON.stringify({ previewToken: preview.previewToken, recipientId: message.recipientId, ...(addresses.length ? { testEmails: addresses } : {}), key: crypto.randomUUID() }),
      });
      const current = previewRef.current;
      if (current?.previewToken === testedToken && current.contentRevision === testedRevision) {
        setTestResult(result.results.map(item => `${item.email}: ${item.status}${item.reason ? ` · ${item.reason}` : ""}${item.supportReference ? ` · Referencia de soporte: ${item.supportReference}` : ""}`));
        publishPreview({ ...current, testApproved: result.testApproved });
      }
      return result;
    }, false);
  };

  const createBranch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = branchName.trim();
    if (!name || !normalizeContestBranchName(name) || busy) return;
    setBusy("create-branch");
    setBranchError(null);
    setBranchFeedback("");
    try {
      const result = await contestRequest<{ branch: ContestBranch }>("/branches", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      const branch = result.branch;
      setLocalBranchCatalog(old => old.some(item => item.key === branch.key) ? old : [...old, branch]);
      setPreferredBranchKey(branch.key);
      if (!isPablo) {
        setRosterContest("branches");
        setRosterTeam(branch.key);
        setRosterKind("competitor");
      } else {
        setBranchFeedback(spanish
          ? `Sucursal “${branch.name}” creada. Pablo permanece limitado a Anzures - Polanco.`
          : `Branch “${branch.name}” created. Pablo remains restricted to Anzures - Polanco.`);
      }
      setBranchName("");
      setBranchFeedback(old => old || (spanish
        ? `Sucursal “${branch.name}” creada y seleccionada como destino.`
        : `Branch “${branch.name}” created and selected as the destination.`));
      setRosterFeedback("");
      void queryClient.invalidateQueries({ queryKey: [...contestScopeKey(contest.identityScope), "live"] });
    } catch (error) {
      setBranchError(error);
      const existing = (error as { existingBranch?: ContestBranch } | null)?.existingBranch;
      if (existing) {
        setLocalBranchCatalog(old => old.some(item => item.key === existing.key) ? old : [...old, existing]);
        setPreferredBranchKey(existing.key);
        if (!isPablo) {
          setRosterContest("branches");
          setRosterTeam(existing.key);
          setRosterKind("competitor");
        }
        setBranchFeedback(isPablo
          ? spanish ? `Ese nombre ya existe: ${existing.name}. La restricción de Pablo mantiene Anzures - Polanco como único destino.`
            : `That name already exists: ${existing.name}. Pablo remains restricted to Anzures - Polanco.`
          : spanish ? `Ese nombre ya existe. Se seleccionó la sucursal existente: ${existing.name}.`
            : `That name already exists. The existing branch is selected: ${existing.name}.`);
      }
    } finally {
      setBusy("");
    }
  };

  const saveRosterAssignment = async (asAdditionalBranch = false, destinationTeamKey = rosterTeam) => {
    if (!selectedAccount || !selectedUserId || !destinationTeamKey || busy) return;
    const existing = selectedParticipant;
    const branch = branchCatalog.find(item => item.key === destinationTeamKey);
    const destinationContest: ContestId = asAdditionalBranch ? "branches" : rosterContest;
    const teamName = destinationContest === "branches" ? branch?.name ?? "" : callCenterTeamNames[destinationTeamKey] ?? existing?.teamName ?? destinationTeamKey;
    if (!teamName) return;
    const payload = {
      userId: selectedUserId,
      email: selectedAccount.email,
      teamKey: destinationTeamKey,
      teamName,
      kind: destinationContest === "call_center" && destinationTeamKey === "manager" ? "manager" : destinationContest === "branches" ? "competitor" : rosterKind,
      contestId: destinationContest,
      ...(asAdditionalBranch ? { confirmMultiple: true, reason: multipleReason.trim() } : {}),
    };
    setBusy("participant");
    setActionError(null);
    setRosterFeedback("");
    try {
      if (asAdditionalBranch) {
        await contestRequest("/participants", { method: "POST", body: JSON.stringify(payload) });
      } else if (existing) {
        await contestRequest(`/participants/${encodeURIComponent(existing.id)}`, { method: "PUT", body: JSON.stringify(payload) });
      } else {
        await contestRequest("/participants", { method: "POST", body: JSON.stringify(payload) });
      }
      setRosterFeedback(asAdditionalBranch
        ? (spanish ? `Segunda sucursal agregada: ${teamName}.` : `Second branch added: ${teamName}.`)
        : (spanish ? `${existing && !isPendingParticipant(existing) ? "Asignación movida" : "Cuenta asignada"} a ${teamName}.` : `${existing && !isPendingParticipant(existing) ? "Assignment moved" : "Account assigned"} to ${teamName}.`));
      setRosterUser("");
      setRosterTeam("");
      setMultipleConfirm(false);
      setMultipleReason("");
      setAdditionalBranchKey("");
      void queryClient.invalidateQueries({ queryKey: [...contestScopeKey(contest.identityScope), "live"] });
    } catch (error) {
      setActionError(error);
    } finally {
      setBusy("");
    }
  };

  if (contest.isLoading) return <main className="space-y-4 pb-8" aria-label={spanish ? "Cargando reto" : "Loading contest"}>
    <div className="workspace-skeleton h-36 rounded-2xl" /><div className="workspace-skeleton h-56 rounded-2xl" />
  </main>;
  if (contest.isError) return <main className="space-y-4 pb-8"><ErrorNotice error={contest.error} spanish={spanish} />
    <Button variant="outline" className={subtleButton} onClick={() => void contest.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{spanish ? "Reintentar" : "Retry"}</Button>
  </main>;
  if (!view) return null;
  if (isConfiguration && !view.canManage && (view.initialized || !view.canInitialize)) return <main className="space-y-4 pb-8">
    <section role="alert" className={`${basePanel} p-5 text-sm text-[#536159]`}>
      <h2 className="font-semibold text-[#34483e]">{spanish ? "Acceso no disponible" : "Access unavailable"}</h2>
      <p className="mt-1 leading-6">{spanish ? "Tu permiso actual no permite administrar la configuración del reto. No se muestran datos ni controles privados." : "Your current permission does not allow contest configuration. Private data and controls are not shown."}</p>
    </section>
  </main>;
  if (!view.initialized) return <main className="space-y-5 pb-8 text-[#293d34]">
    <header className={`${basePanel} bg-[#f4f6ef] p-5 sm:p-7`}>
      <p className="text-xs font-semibold uppercase tracking-[.15em] text-[#a55a37]">U-Storage Go · {isConfiguration ? (spanish ? "Administración" : "Superadmin") : "Diciembre"}</p>
      <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{isConfiguration
        ? (spanish ? "Configuración del reto" : "Contest configuration")
        : (spanish ? "Reto de Cierre de Año" : "Year-End Challenge")}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-[#657269]">{spanish ? "Un seguimiento compartido del esfuerzo de sucursales y call center. La evidencia solo aparece cuando está disponible." : "A shared view of branch and call-center effort. Evidence appears only when available."}</p>
      {isConfiguration && view.canInitialize
        ? <Button className="mt-4 bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={!!busy} onClick={() => void run("initialize", () => contestRequest("/initialize", { method: "POST", body: JSON.stringify({}) }))}>{spanish ? "Configurar el reto" : "Initialize challenge"}</Button>
        : !isConfiguration ? <p className="mt-4 text-sm text-[#657269]">{spanish ? "El reto aún no está configurado. Consulta la configuración del reto con un superadministrador." : "The challenge is not configured yet. Ask a superadmin to configure it."}</p>
        : <p className="mt-4 text-sm text-[#657269]">{!view.schemaReady
          ? (spanish ? "Falta instalar las cinco tablas nuevas del concurso. Se requiere aprobación para publicarlas; Resumen y las cotizaciones siguen sin cambios." : "The five new contest tables have not been installed. Production release requires approval; Overview and quotes remain unchanged.")
          : (spanish ? "El reto aún no está configurado. Un administrador autorizado puede inicializarlo." : "The challenge is not configured yet. An authorized administrator can initialize it.")}</p>}
    </header>
    {actionError != null ? <ErrorNotice error={actionError} spanish={spanish} /> : null}
  </main>;

  const report = view.report;
  if (!report) return <main className="space-y-4 pb-8"><ErrorNotice error={new Error("Contest report unavailable")} spanish={spanish} /></main>;
  const detailItems: ContestDetail[] = report.details.filter(item => selectedDetails?.teamKey === item.teamKey && selectedContestId === item.contestId);
  const isOwner = report.contests.some(item => item.settings.ownerId === view.viewerId);
  const detailRows = report.contests.flatMap(item => item.rows.map(row => ({ contestId: item.id, row })));

  return <main className="space-y-5 pb-10 text-[#293d34]">
    <header className={`${basePanel} overflow-hidden bg-[#f4f6ef]`}>
      <div className="grid min-w-0 gap-5 p-5 sm:p-7 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,.9fr)] xl:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.15em] text-[#a55a37]">U-Storage Go · {isConfiguration ? (spanish ? "Superadministración" : "Superadmin") : (spanish ? "Temporada 2026" : "2026 season")}</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{isConfiguration
            ? (spanish ? "Configuración del reto" : "Contest configuration")
            : (spanish ? "Reto de Cierre de Año" : "Year-End Challenge")}</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#657269]">{isConfiguration
            ? (spanish ? "Administra la evidencia, las competencias, las asignaciones y la comunicación del reto." : "Manage contest evidence, competitions, assignments and communication.")
            : (spanish ? "El avance visible para todo el equipo; los detalles de leads solo son visibles según tu acceso." : "Progress for the whole team; lead details are shown only when your access permits.")}</p>
        </div>
        {isConfiguration && view.canManage && <div className="flex flex-wrap gap-2">
          <Button variant="outline" className={subtleButton} disabled={!!busy} onClick={() => takePhoto(false)}><CalendarDays className="mr-2 h-4 w-4" />{spanish ? "Tomar foto" : "Take photo"}</Button>
          <Button className="h-auto max-w-full whitespace-normal bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={!!busy} onClick={() => takePhoto(true)}><ArrowDown className="mr-2 h-4 w-4 shrink-0" />{spanish ? "Tomar foto y enviar al equipo" : "Take photo & email team"}</Button>
          <p className="basis-full text-right text-xs text-[#68736d]">{spanish ? "Abrirá una vista previa; no se envía nada automáticamente." : "This opens a preview; nothing is sent automatically."}</p>
        </div>}
      </div>
      {!isConfiguration && <div className="flex flex-col gap-1 border-t border-[#dfe4dc] bg-[#fffdf8]/70 px-5 py-3 text-xs text-[#647168] sm:flex-row sm:justify-between sm:px-7">
        <p>{spanish ? "Ranking en vivo · Actualizado" : "Live ranking · Updated"}: <strong className="text-[#34483e]">{formatTime(report.asOf, spanish)}</strong> · {spanish ? "Datos capturados" : "Data captured"}: <strong className="text-[#34483e]">{formatTime(report.capturedAt, spanish)}</strong></p>
        <p>{spanish ? "Las fotos guardan el ranking tal como se ve al tomarlas." : "Photos preserve the ranking as it appears when captured."}</p>
      </div>}
    </header>

    {actionError != null ? <ErrorNotice error={actionError} spanish={spanish} /> : null}
    {!isConfiguration && <>
      <ContestRankings report={report} viewerId={view.viewerId} spanish={spanish}
        detailAllowed={row => row.userIds.includes(view.viewerId)}
        onSelectDetails={(row, contestId) => { setSelectedDetails(row); setSelectedContestId(contestId); }} />
      <p className="rounded-xl border border-[#d8d1bd] bg-[#faf6e9] p-3 text-sm text-[#62573d]">{spanish ? "Un punto es una mudanza actualmente Programada/Realizada con inventario. Este concurso no verifica pagos." : "A point is a currently booked/performed move with inventory. This contest does not verify payments."}</p>
    </>}

    {isConfiguration && view.canManage && <details ref={photoHistoryRef} open className={`${basePanel} p-4 sm:p-5`}>
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a55a37]">
        <div><h3 className="font-semibold">{spanish ? "Fotos del ranking" : "Ranking photos"}</h3><p className="mt-1 text-xs leading-5 text-[#68736d]">{spanish ? "Las fotos guardan una evidencia compartible del ranking en vivo. Eliminar oculta la foto sin borrar el historial de correos." : "Photos preserve shareable evidence from the live ranking. Hiding a photo keeps its email history."}</p></div><span className="rounded-full bg-[#e4ebe1] px-3 py-1 text-xs font-semibold text-[#385444]">{snapshotOptions.length}</span>
      </summary>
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
      {openPhotoId && <section className="mt-4 overflow-hidden rounded-xl border border-[#d7ddd4] bg-[#fffdf8]" aria-label={spanish ? "Foto guardada del ranking" : "Saved ranking photo"}>
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e0e4dd] bg-[#f4f6ef] p-4">
          <div><h4 className="font-semibold">{photoQuery.data?.label ?? (spanish ? "Foto del ranking" : "Ranking photo")}</h4>
            <p className="mt-1 text-xs font-semibold text-[#8b4629]">{spanish ? "Foto guardada · no es el ranking en vivo" : "Saved snapshot · not the live ranking"}</p>
            {photoQuery.data && <p className="mt-1 text-xs text-[#68736d]">{spanish ? "Tomada" : "Taken"}: {formatTime(photoQuery.data.capturedAt, spanish)}</p>}</div>
          <Button size="sm" variant="outline" className={subtleButton} onClick={() => setOpenPhotoId(null)}>{spanish ? "Cerrar" : "Close"}</Button>
        </header>
        {photoQuery.isLoading ? <div className="workspace-skeleton m-4 h-40 rounded-xl" />
          : photoQuery.isError ? <div className="p-4 space-y-3"><ErrorNotice error={photoQuery.error} spanish={spanish} /><Button variant="outline" className={subtleButton} onClick={() => void photoQuery.refetch()}>{spanish ? "Reintentar" : "Retry"}</Button></div>
            : photoQuery.data && <div className="p-4">
              <ContestRankings report={photoQuery.data.data} viewerId={view.viewerId} spanish={spanish}
                detailAllowed={() => false} onSelectDetails={() => undefined} />
            </div>}
      </section>}
      <Dialog open={!!photoPendingDelete} onOpenChange={open => { if (!open && !busy) setPhotoPendingDelete(null); }}>
        {photoPendingDelete && <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border-[#d7ddd4] bg-[#fffdf8] text-[#293d34]">
          <DialogHeader>
            <DialogTitle>{spanish ? "Eliminar foto del ranking" : "Delete ranking photo"}</DialogTitle>
            <DialogDescription>{spanish
              ? `¿Eliminar “${photoPendingDelete.label}” de la lista de fotos? Esto solo quita la foto de la lista; conserva el historial de correos y las cotizaciones.`
              : `Remove “${photoPendingDelete.label}” from the snapshot list? This only removes the snapshot from the list; email history and quotes are preserved.`}</DialogDescription>
          </DialogHeader>
          {actionError != null && <ErrorNotice error={actionError} spanish={spanish} />}
          <DialogFooter>
            <Button variant="outline" className={subtleButton} disabled={!!busy} onClick={() => setPhotoPendingDelete(null)}>{spanish ? "Cancelar" : "Cancel"}</Button>
            <Button className="bg-[#a14f36] text-white hover:bg-[#843f2b]" disabled={!!busy} onClick={() => void confirmDeletePhoto()}>
              {busy === `delete-${photoPendingDelete.id}` ? (spanish ? "Eliminando…" : "Deleting…") : (spanish ? "Eliminar foto" : "Delete photo")}
            </Button>
          </DialogFooter>
        </DialogContent>}
      </Dialog>
    </details>}
    {isConfiguration && view.canManage && <section className={`${basePanel} p-4 sm:p-5`}>
      <h3 className="font-semibold">{spanish ? "Revisar exclusiones" : "Review exclusions"}</h3>
      <p className="mt-1 text-xs leading-5 text-[#68736d]">{spanish ? "Elige una competencia y una fila para abrir sus detalles permitidos. Solo se muestra referencia y etapa; no hay datos del cliente." : "Choose a competition and row to open its permitted details. Only reference and stage are shown; customer details are never displayed."}</p>
      <label className={`${labelClass} mt-3 max-w-xl`}>{spanish ? "Competencia y fila" : "Competition and row"}
        <PlatformSelect value={selectedRowOption} aria-label={spanish ? "Elegir competencia y fila" : "Choose competition and row"} className={`${inputClass} w-full`}
          onChange={event => {
            const value = event.target.value;
            setSelectedRowOption(value);
            const [contestId, teamKey] = value.split("::");
            const selected = detailRows.find(item => item.contestId === contestId && item.row.teamKey === teamKey);
            if (selected) {
              setSelectedContestId(selected.contestId);
              setSelectedDetails(selected.row);
            }
          }}>
          <option value="">{spanish ? "Selecciona una fila" : "Select a row"}</option>
          {detailRows.map(({ contestId, row }) => <option key={`${contestId}::${row.teamKey}`} value={`${contestId}::${row.teamKey}`}>
            {report.contests.find(item => item.id === contestId)?.name} · {row.name}
          </option>)}
        </PlatformSelect>
      </label>
    </section>}

    {selectedDetails && (isConfiguration ? view.canManage : selectedDetails.userIds.includes(view.viewerId)) && <section className={`${basePanel} overflow-hidden`} aria-label={spanish ? "Detalle de leads" : "Lead detail"}>
      <header className="flex items-center justify-between gap-3 border-b border-[#e0e4dd] bg-[#f4f6ef] p-4"><div><h3 className="font-semibold">{selectedDetails.name} · {spanish ? "Leads permitidos" : "Permitted leads"}</h3><p className="text-xs text-[#68736d]">{spanish ? "Solo datos de referencia y etapa; no se muestran datos del cliente." : "Reference and stage only; customer fields are not shown."}</p></div><Button variant="outline" className={subtleButton} onClick={() => setSelectedDetails(null)}>{spanish ? "Cerrar" : "Close"}</Button></header>
      {detailItems.length ? <div className="divide-y divide-[#e6e9e2]">{detailItems.map(detail => <article key={detail.id} className="grid gap-2 p-4 sm:grid-cols-[minmax(8rem,.5fr)_minmax(0,1fr)_auto]">
        <div><p className="font-mono text-sm font-semibold">{detail.reference}</p><p className="mt-1 text-xs text-[#68736d]">{detail.generatorName}</p></div>
        <div className="text-xs leading-5 text-[#536158]"><p>{spanish ? "Enviado" : "Submitted"}: {formatTime(detail.submittedAt, spanish)} · {spanish ? "Programado" : "Programmed"}: {formatTime(detail.programmedAt, spanish)}</p><p>{spanish ? "Etapa" : "Stage"}: {detail.stage} · {detail.inventory ? (spanish ? "Incluye inventario" : "Includes inventory") : (spanish ? "Sin inventario" : "No inventory")}</p><p>{spanish ? detail.reason : detail.reasonEn}</p></div>
        <div className="flex flex-wrap items-center gap-2 text-xs"><span className={`rounded-full px-2 py-1 ${detail.lead ? "bg-[#e4ebe1] text-[#385444]" : "bg-[#f1e7df] text-[#79533e]"}`}>{detail.lead ? (spanish ? "Lead" : "Lead") : (spanish ? "Sin lead" : "No lead")}</span><span className="rounded-full bg-[#f3dfcf] px-2 py-1 text-[#843f24]">{detail.point ? (spanish ? "Punto" : "Point") : (spanish ? "Sin punto" : "No point")}</span>
          {isConfiguration && view.canManage && <Button size="sm" variant="outline" className="border-[#cbd4cb]" disabled={!!busy} onClick={() => {
            const reason = window.prompt(spanish ? "Motivo para excluir/reincluir este lead:" : "Reason to exclude/include this lead:");
            if (reason?.trim()) void run(`override-${detail.id}`, () => contestRequest("/overrides", { method: "POST", body: JSON.stringify({ contestId: detail.contestId, leadId: detail.id, excluded: !detail.reason.startsWith("Excluido:"), reason: reason.trim() }) }));
          }}>{detail.reason.startsWith("Excluido:") ? (spanish ? "Reincluir" : "Include") : (spanish ? "Excluir" : "Exclude")}</Button>}</div>
      </article>)}</div> : <p className="p-4 text-sm text-[#68736d]">{spanish ? "No hay detalles visibles para esta fila." : "No details are available for this row."}</p>}
    </section>}

    {isConfiguration && view.canManage && <section className={`${basePanel} p-4 sm:p-5`}>
      <div className="mb-4 flex items-center gap-3"><span className="rounded-lg bg-[#e4ebe1] p-2 text-[#486052]"><CalendarDays className="h-5 w-5" /></span><div><h3 className="font-semibold">{spanish ? "Administrar el reto" : "Manage challenge"}</h3><p className="mt-1 text-xs text-[#68736d]">{spanish ? "Los cambios de competencia se guardan por versión." : "Competition changes are saved against their version."}</p></div></div>
      <div className="space-y-4">
        {report.contests.map(item => <SettingsEditor key={item.id} contest={item} onSave={saveSettings} busy={!!busy} spanish={spanish} />)}
      </div>
    </section>}

    {isConfiguration && view.canManage && <section className={`${basePanel} p-4 sm:p-5`}>
      <div className="flex items-start gap-3"><span className="rounded-lg bg-[#e4ebe1] p-2 text-[#486052]"><Users className="h-5 w-5" /></span><div><h3 className="font-semibold">{spanish ? "Personas y equipos" : "People & teams"}</h3><p className="mt-1 text-xs leading-5 text-[#68736d]">{spanish ? "Asigna las cuentas pendientes a una sucursal o mueve una asignación existente." : "Assign pending accounts to a branch or move an existing assignment."}</p></div></div>
      <form onSubmit={event => void createBranch(event)} className="mt-4 flex flex-col gap-3 rounded-xl border border-[#dfe4dc] bg-[#f8f8f2] p-3 sm:flex-row sm:items-end">
        <label className={`${labelClass} flex-1`}>{spanish ? "Crear sucursal" : "Create branch"}
          <input className={inputClass} value={branchName} disabled={!!busy}
            onChange={event => { setBranchName(event.target.value); setBranchError(null); setBranchFeedback(""); }}
            placeholder={spanish ? "Nombre de sucursal" : "Branch name"} maxLength={100} />
        </label>
        <Button type="submit" className="bg-[#d96d3b] text-white hover:bg-[#bd572d]"
          disabled={!!busy || !branchName.trim() || !normalizeContestBranchName(branchName)}>
          {busy === "create-branch" ? (spanish ? "Creando…" : "Creating…") : (spanish ? "Crear sucursal" : "Create branch")}
        </Button>
      </form>
      {branchFeedback && <p role="status" className="mt-2 rounded-lg border border-[#b9cebd] bg-[#edf5ec] px-3 py-2 text-sm text-[#385444]">{branchFeedback}</p>}
      {branchError != null && !(branchError as { existingBranch?: ContestBranch } | null)?.existingBranch && <div className="mt-2"><ErrorNotice error={branchError} spanish={spanish} /></div>}
      {rosterFeedback && <p role="status" className="mt-2 rounded-lg border border-[#b9cebd] bg-[#edf5ec] px-3 py-2 text-sm text-[#385444]">{rosterFeedback}</p>}
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <section className="rounded-xl border border-[#e6c8b1] bg-[#fff8f1] p-4" aria-label={spanish ? "Cuentas sin asignar" : "Unassigned accounts"}>
          <div className="flex items-start justify-between gap-3"><div><h4 className="font-semibold text-[#70452f]">{spanish ? "Pendientes / sin asignar" : "Pending / unassigned"}</h4><p className="mt-1 text-xs leading-5 text-[#806b5b]">{spanish ? "Las cuentas pendientes se distinguen de las asignaciones activas." : "Pending accounts are kept distinct from active assignments."}</p></div><span className="rounded-full bg-[#f3dfcf] px-2.5 py-1 text-xs font-semibold text-[#843f24]">{unassignedAccounts.length}</span></div>
          <label className={`${labelClass} mt-3`}>{spanish ? "Buscar cuenta" : "Search accounts"}
            <input className={inputClass} disabled={!!busy} value={unassignedSearch} onChange={event => setUnassignedSearch(event.target.value)} placeholder={spanish ? "Nombre o correo" : "Name or email"} />
          </label>
          {unassignedAccounts.length ? <ul className="mt-3 max-h-64 divide-y divide-[#ead8c8] overflow-auto rounded-lg border border-[#ead8c8] bg-[#fffdf8]">
            {unassignedAccounts.map(person => <li key={person.userId} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="min-w-0"><p className="truncate text-sm font-semibold text-[#34483e]">{person.name}</p><p className="break-all text-xs text-[#68736d]">{person.email}</p><span className="mt-1 inline-flex rounded-full bg-[#f3dfcf] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#843f24]">{spanish ? "Pendiente / sin asignar" : "Pending / unassigned"}</span></div>
              <Button size="sm" variant="outline" className={subtleButton} disabled={!!busy} onClick={() => selectRosterAccount(person.selection)}>{spanish ? "Asignar cuenta" : "Assign account"}</Button>
            </li>)}
          </ul> : <p className="mt-3 rounded-lg border border-dashed border-[#d9c6b4] p-3 text-sm text-[#806b5b]">{spanish ? "No hay cuentas pendientes con esta búsqueda." : "No unassigned accounts match this search."}</p>}
        </section>

        <section className="rounded-xl border border-[#dfe4dc] bg-[#f8f8f2] p-4" aria-label={spanish ? "Cuentas asignadas" : "Assigned accounts"}>
          <div className="flex items-start justify-between gap-3"><div><h4 className="font-semibold">{spanish ? "Cuentas asignadas" : "Assigned accounts"}</h4><p className="mt-1 text-xs leading-5 text-[#68736d]">{spanish ? "Selecciona una asignación para revisarla o moverla." : "Select an assignment to review or move it."}</p></div><span className="rounded-full bg-[#e4ebe1] px-2.5 py-1 text-xs font-semibold text-[#385444]">{assignedAccounts.length}</span></div>
          <label className={`${labelClass} mt-3`}>{spanish ? "Buscar cuenta o sucursal" : "Search account or branch"}
            <input className={inputClass} disabled={!!busy} value={assignedSearch} onChange={event => setAssignedSearch(event.target.value)} placeholder={spanish ? "Nombre, correo o sucursal" : "Name, email or branch"} />
          </label>
          {assignedAccounts.length ? <ul className="mt-3 max-h-64 divide-y divide-[#e3e7df] overflow-auto rounded-lg border border-[#dfe4dc] bg-[#fffdf8]">
            {assignedAccounts.map(person => <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="min-w-0"><p className="truncate text-sm font-semibold text-[#34483e]">{person.name}</p><p className="break-all text-xs text-[#68736d]">{person.email}</p><p className="mt-1 text-xs text-[#536158]">{person.contestId === "branches" ? (spanish ? "Sucursal" : "Branch") : "Call center"}: <strong>{person.teamName}</strong><span className="ml-2 rounded-full bg-[#edf0e9] px-2 py-0.5 text-[10px]">{person.matchStatus}</span></p></div>
              <Button size="sm" variant="outline" className={subtleButton} disabled={!!busy} onClick={() => selectRosterAccount(`participant:${person.id}`)}>{spanish ? "Editar asignación" : "Edit assignment"}</Button>
            </li>)}
          </ul> : <p className="mt-3 rounded-lg border border-dashed border-[#cbd4cb] p-3 text-sm text-[#68736d]">{spanish ? "No hay asignaciones que coincidan." : "No assignments match this search."}</p>}
        </section>
      </div>

      {view.unmatched.length > 0 && <details className="mt-4 rounded-lg border border-[#e6c8b1] bg-[#fff4eb] p-3">
        <summary className="cursor-pointer text-xs font-semibold text-[#8b4629]">{spanish ? `Cuentas sin coincidencia (${view.unmatched.length})` : `Unmatched accounts (${view.unmatched.length})`}</summary>
        <ul className="mt-2 space-y-1 text-xs text-[#765b4b]">{view.unmatched.map(person => <li key={person.id}>{person.name} · {person.email} · {person.matchStatus}</li>)}</ul>
      </details>}

      {rosterUser && <section aria-label={spanish ? "Editor de asignación" : "Assignment editor"} className="mt-4 rounded-xl border border-[#dfe4dc] bg-[#fffdf8] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="font-semibold">{selectedParticipant ? (spanish ? "Editar asignación" : "Edit assignment") : (spanish ? "Asignar cuenta" : "Assign account")}</h4><p className="mt-1 text-sm text-[#536158]">{selectedAccount?.name} · {selectedAccount?.email}</p></div>
          <Button size="sm" variant="outline" className={subtleButton} disabled={busy === "participant"} onClick={() => { setRosterUser(""); setRosterTeam(""); setMultipleConfirm(false); setMultipleReason(""); setAdditionalBranchKey(""); }}>{spanish ? "Cerrar editor" : "Close editor"}</Button></div>
        {selectedParticipant && <p className="mt-3 rounded-lg bg-[#f4f6ef] px-3 py-2 text-xs text-[#536158]">{spanish ? "Origen de esta asignación" : "Source assignment"}: <strong>{selectedParticipant.contestId === "branches" ? (spanish ? "Sucursales" : "Branches") : "Call center"} · {selectedParticipant.teamName}</strong>{isPendingParticipant(selectedParticipant) && <span className="ml-2 rounded-full bg-[#f3dfcf] px-2 py-0.5 text-[10px] font-semibold uppercase text-[#843f24]">{spanish ? "Pendiente" : "Pending"}</span>}</p>}
        {!selectedParticipant && selectedAccount && <p className="mt-3 rounded-lg bg-[#fff8f1] px-3 py-2 text-xs text-[#765b4b]">{spanish ? "Origen" : "Source"}: <strong>{spanish ? "Sin asignar" : "Unassigned"}</strong></p>}
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>{spanish ? "Competencia destino" : "Destination competition"}
            <PlatformSelect disabled={busy === "participant" || isPablo} value={rosterContest} className={`${inputClass} w-full`} onChange={event => { setRosterContest(event.target.value as ContestId); setRosterTeam(""); setRosterKind("competitor"); setRosterFeedback(""); }}>
              {report.contests.map(item => <option key={item.id} value={item.id}>{item.id === "branches" ? (spanish ? "Sucursales" : "Branches") : "Call center"}</option>)}
            </PlatformSelect>
          </label>
          <label className={labelClass}>{rosterContest === "branches" ? (spanish ? "Sucursal destino" : "Destination branch") : (spanish ? "Equipo de Call center" : "Call center team")}
            {rosterContest === "branches" ? <>
              <PlatformSelect searchable aria-label={spanish ? "Sucursal destino" : "Destination branch"} disabled={busy === "participant" || isPablo} value={rosterTeam} className={`${inputClass} w-full`} onChange={event => { setRosterTeam(event.target.value); setRosterKind("competitor"); setRosterFeedback(""); }}>
                <option value="">{spanish ? "Selecciona una sucursal" : "Choose a branch"}</option>
                {branchCatalog.map(branch => <option key={branch.key} value={branch.key}>{branch.name}</option>)}
              </PlatformSelect>
            </> : <PlatformSelect searchable aria-label={spanish ? "Equipo de Call center" : "Call center team"} disabled={busy === "participant"} value={rosterTeam} className={`${inputClass} w-full`} onChange={event => { setRosterTeam(event.target.value); setRosterKind(event.target.value === "manager" ? "manager" : "competitor"); }}>
              <option value="">{spanish ? "Selecciona un equipo" : "Choose a team"}</option>
              <option value="fcervantes">F. Cervantes</option><option value="ggarcia">G. García</option><option value="aaguilar">A. Aguilar</option><option value="manager">{spanish ? "Manager · Call center" : "Manager · Call center"}</option>
            </PlatformSelect>}
          </label>
        </div>
        <div className="mt-3 rounded-lg border border-[#dfe4dc] bg-[#f4f6ef] px-3 py-2 text-xs text-[#536158]">
          {spanish ? "Destino" : "Destination"}: <strong>{rosterTeam ? (rosterContest === "branches" ? branchNameByKey.get(rosterTeam) ?? rosterTeam : callCenterTeamNames[rosterTeam] ?? rosterTeam) : (spanish ? "Sin seleccionar" : "Not selected")}</strong>
        </div>
        {(() => {
          const noChange = !!selectedParticipant && !isPendingParticipant(selectedParticipant) &&
            selectedParticipant.contestId === rosterContest && selectedParticipant.teamKey === rosterTeam &&
            selectedParticipant.kind === (rosterContest === "call_center" && rosterTeam === "manager" ? "manager" : rosterKind);
          const isMove = !!selectedParticipant && !isPendingParticipant(selectedParticipant);
          return <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button className="bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={!!busy || !selectedUserId || !rosterTeam || !branchNameByKey.has(rosterTeam) && rosterContest === "branches" || noChange}
              onClick={() => void saveRosterAssignment(false)}>
              {busy === "participant" ? (spanish ? "Guardando…" : "Saving…") : noChange
                ? (spanish ? "Sin cambios" : "No changes")
                : isMove ? (spanish ? "Mover cuenta" : "Move account")
                  : (spanish ? "Asignar cuenta" : "Assign account")}
            </Button>
            {noChange && <p className="text-xs text-[#68736d]">{spanish ? "Elige un destino distinto para mover esta asignación." : "Choose a different destination to move this assignment."}</p>}
          </div>;
        })()}
        {selectedParticipant?.contestId === "branches" && !isPendingParticipant(selectedParticipant) && <details className="mt-4 rounded-xl border border-[#e6c8b1] bg-[#fff8f1] p-3">
          <summary className="cursor-pointer text-sm font-semibold text-[#70452f]">{spanish ? "Agregar una segunda sucursal" : "Add a second branch"}</summary>
          <p className="mt-2 text-xs leading-5 text-[#806b5b]">{spanish ? "Esta excepción agrega una membresía adicional; no mueve ni reemplaza la asignación de origen." : "This exception adds a separate membership; it does not move or replace the source assignment."}</p>
          {!isOwner && <p className="mt-2 text-xs font-medium text-[#843f24]">{spanish ? "Solo el propietario de la competencia puede confirmar esta acción." : "Only the contest owner can confirm this action."}</p>}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>{spanish ? "Segunda sucursal" : "Second branch"}
              <PlatformSelect searchable aria-label={spanish ? "Segunda sucursal" : "Second branch"} disabled={busy === "participant" || !isOwner || isPablo} value={additionalBranchKey} className={`${inputClass} w-full`} onChange={event => setAdditionalBranchKey(event.target.value)}>
                <option value="">{spanish ? "Selecciona otra sucursal" : "Choose another branch"}</option>
                {branchCatalog.filter(branch => branch.key !== selectedParticipant.teamKey).map(branch => <option key={branch.key} value={branch.key}>{branch.name}</option>)}
              </PlatformSelect>
            </label>
            <label className={labelClass}>{spanish ? "Motivo obligatorio" : "Required reason"}
              <input className={inputClass} disabled={busy === "participant" || !isOwner} value={multipleReason} onChange={event => setMultipleReason(event.target.value)} />
            </label>
          </div>
          <label className="mt-3 flex items-start gap-2 text-xs leading-5 text-[#765b4b]">
            <input type="checkbox" disabled={busy === "participant" || !isOwner || !additionalBranchKey || !multipleReason.trim()} checked={multipleConfirm}
              onChange={event => setMultipleConfirm(event.target.checked)} className="mt-1 accent-[#d96d3b]" />
            <span>{spanish ? "Confirmo la membresía adicional y que el motivo anterior es correcto." : "I confirm this additional membership and that the reason above is accurate."}</span>
          </label>
          <Button variant="outline" className="mt-3 border-[#c78d69] bg-[#fffdf8] text-[#70452f] hover:bg-[#fff1e5]"
            disabled={!!busy || !isOwner || !multipleConfirm || !additionalBranchKey || !multipleReason.trim()}
            onClick={() => void saveRosterAssignment(true, additionalBranchKey)}>
            {busy === "participant" ? (spanish ? "Guardando…" : "Saving…") : (spanish ? "Agregar segunda sucursal" : "Add second branch")}
          </Button>
        </details>}
      </section>}
    </section>}

    {isConfiguration && view.canManage && <section id="contest-email" className={`${basePanel} p-4 sm:p-5`}>
      <h3 className="font-semibold">{spanish ? "Preparar comunicación" : "Prepare email"}</h3>
      <p className="mt-1 text-xs leading-5 text-[#68736d]">{spanish ? "La vista previa queda ligada a una foto, competencia, destinatarios y CC. Cambiar el contenido requiere una vista previa y prueba nuevas; inspeccionar otra persona o cambiar el ancho no invalida la prueba." : "The preview is bound to a photo, competition, recipients and CC. Content edits require a new preview and test; inspecting another person or changing width does not."}</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className={labelClass}>{spanish ? "Foto para correo y Excel" : "Photo for email and Excel"}
          <PlatformSelect value={emailPhotoId} aria-label={spanish ? "Elegir foto" : "Choose photo"} className={`${inputClass} w-full sm:min-w-64`}
           onChange={event => { setEmailPhotoId(event.target.value); setSelectedParticipants([]); setSelectedGenericRecipients([]); clearEmailPreview(); setSelectedMessage(""); setTestResult([]); setSendResult([]); }}>
            <option value="">{spanish ? "Selecciona una foto" : "Choose a photo"}</option>
            {snapshotOptions.map(photo => <option key={photo.id} value={photo.id}>{photo.label}{photo.isFinal ? ` · ${spanish ? "Resultado final" : "Final result"}` : ""}</option>)}
          </PlatformSelect>
        </label>
        <Button variant="outline" className={subtleButton} disabled={!emailPhotoId || !!busy} onClick={() => void exportXlsx()}><Download className="mr-2 h-4 w-4" />XLSX</Button>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
         <label className={labelClass}>{spanish ? "Competencia" : "Competition"}<PlatformSelect value={emailContest} className={`${inputClass} w-full`} onChange={event => { setEmailContest(event.target.value as ContestId); setSelectedParticipants([]); setSelectedGenericRecipients([]); clearEmailPreview(); setTestResult([]); }}><option value="branches">{spanish ? "Sucursales" : "Branches"}</option><option value="call_center">Call center</option></PlatformSelect></label>
        <label className={labelClass}>{spanish ? "CC opcional (separados por coma)" : "Optional CC (comma-separated)"}<input className={inputClass} value={cc} onChange={event => { setCc(event.target.value); clearEmailPreview(); setTestResult([]); }} /></label>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={includeAll} onChange={event => { setIncludeAll(event.target.checked); clearEmailPreview(); setTestResult([]); }} className="accent-[#d96d3b]" />{spanish ? "Todos los destinatarios" : "All recipients"}</label>
       {!includeAll && <div className="mt-2 max-h-48 space-y-1 overflow-auto rounded-lg border border-[#dfe4dc] p-3">
        {emailPhotoQuery.isError && <ErrorNotice error={emailPhotoQuery.error} spanish={spanish} />}
        {emailPhotoQuery.data?.data.participants.filter(p => p.contestId === emailContest && p.kind === "competitor" && p.userId).map(p => <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedParticipants.includes(p.id)} onChange={event => { setSelectedParticipants(old => event.target.checked ? [...old, p.id] : old.filter(id => id !== p.id)); clearEmailPreview(); setTestResult([]); }} className="accent-[#d96d3b]" />{p.name} · {p.email}</label>)}
      </div>}
       {emailContest === "branches" && <section className="mt-3 rounded-xl border border-[#dfe4dc] bg-[#f8f8f2] p-3" aria-label={spanish ? "Destinatarios genéricos del equipo" : "Generic staff recipients"}>
         <label className="flex items-start gap-2 text-sm leading-5">
           <input type="checkbox" disabled={emailContentLocked} checked={includeGeneric} onChange={event => { setIncludeGeneric(event.target.checked); clearEmailPreview(); setTestResult([]); setSendResult([]); }} className="mt-1 accent-[#d96d3b]" />
           <span><span className="font-medium">{spanish ? "Incluir resumen para personal general" : "Include general staff summary"}</span>
             <span className="block text-xs text-[#68736d]">{spanish ? "Incluye personal activo sin sucursal clara, cuentas @u-storagelogistics.com y las cuentas identificadas de Jackie y Alfonso Cuétara en @ustorage.com.mx. Excluye Call center. Sin CC en estos resúmenes; no cambia participantes ni puntos." : "Includes active staff without a clear branch, @u-storagelogistics.com accounts, and identified Jackie and Alfonso Cuétara accounts at @ustorage.com.mx. Excludes call center. These summaries have no CC and do not change participants or points."}</span>
           </span>
         </label>
         {genericRecipientsQuery.isLoading ? <div className="workspace-skeleton mt-3 h-12 rounded-lg" aria-label={spanish ? "Cargando destinatarios" : "Loading recipients"} />
           : genericRecipientsQuery.isError ? <div className="mt-3 space-y-2"><ErrorNotice error={genericRecipientsQuery.error} spanish={spanish} /><Button size="sm" variant="outline" className={subtleButton} onClick={() => void genericRecipientsQuery.refetch()}>{spanish ? "Reintentar lista" : "Retry list"}</Button></div>
             : <>
               {genericRecipientsQuery.data?.warnings.map((warning, index) => <p key={`${index}-${warning}`} role="status" className="mt-2 rounded-lg border border-[#e6c8b1] bg-[#fff4eb] p-2 text-xs leading-5 text-[#765b4b]">{warning}</p>)}
               <p className="mt-2 text-xs font-semibold text-[#526158]">{spanish ? `${genericRecipientsQuery.data?.recipients.length ?? 0} destinatarios generales elegibles` : `${genericRecipientsQuery.data?.recipients.length ?? 0} eligible general recipients`}</p>
               {genericRecipientsQuery.data?.recipients.length ? <ul className="mt-2 max-h-40 space-y-1 overflow-auto rounded-lg border border-[#dfe4dc] bg-[#fffdf8] p-2">
                 {genericRecipientsQuery.data.recipients.map(person => <li key={person.id}>
                   {!includeAll
                     ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={emailContentLocked} checked={selectedGenericRecipients.includes(person.id)} onChange={event => { setSelectedGenericRecipients(old => event.target.checked ? [...old, person.id] : old.filter(id => id !== person.id)); clearEmailPreview(); setTestResult([]); setSendResult([]); }} className="accent-[#d96d3b]" />{person.name} · {person.email}</label>
                     : <span className="text-xs text-[#536158]">{person.name} · {person.email}</span>}
                 </li>)}
               </ul> : <p className="mt-2 text-xs text-[#68736d]">{spanish ? "No hay destinatarios generales elegibles para esta foto." : "No eligible general recipients for this photo."}</p>}
               {!includeAll && <p className="mt-2 text-xs text-[#68736d]">{spanish ? "Selecciona destinatarios generales por separado de los competidores." : "Select general recipients separately from competitors."}</p>}
             </>}
       </section>}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>{spanish ? "Asunto compartido" : "Shared subject"}<input disabled={emailContentLocked} maxLength={180} className={inputClass} value={subject} onChange={event => { setSubject(event.target.value); clearEmailPreview(); setTestResult([]); setSendResult([]); }} /></label>
          <label className={labelClass}>{spanish ? "Mensaje para el equipo" : "Team message"}
            <textarea aria-label={spanish ? "Mensaje para el equipo" : "Team message"} disabled={emailContentLocked} maxLength={1500} rows={6} aria-describedby="contest-intro-help" className={`${inputClass} h-auto min-h-32 resize-y py-2 leading-5`} value={intro} onChange={event => { setIntro(event.target.value); clearEmailPreview(); setTestResult([]); setSendResult([]); }} />
            <span className="flex flex-wrap justify-between gap-2 text-xs leading-5 text-[#68736d]">
              <span id="contest-intro-help">{spanish ? "Mensaje contextual editable que aparece antes del ranking en los correos personalizados y generales. Después de editarlo, genera una nueva vista previa y envía una nueva prueba." : "Editable contextual message placed before the rankings in personalized and general emails. After editing, create a new preview and send a new test."}</span>
              <span aria-live="polite" className="shrink-0 font-mono">{intro.length}/1500</span>
            </span>
         </label>
      </div>
       <Button className="mt-3 bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={!!busy || !emailPhotoId || (emailContest === "branches" && includeGeneric && (!genericRecipientsQuery.data || genericRecipientsQuery.isLoading)) || (!includeAll && selectedParticipants.length === 0 && !(emailContest === "branches" && includeGeneric && selectedGenericRecipients.length > 0))} onClick={createPreview}>{spanish ? "Generar vista previa" : "Generate preview"}</Button>
      {preview && <div className="mt-4 space-y-3 border-t border-[#e0e4dd] pt-4">
        <p role={preview.readiness.ready ? "status" : "alert"} className={`rounded-lg p-3 text-sm ${preview.readiness.ready ? "bg-[#e4ebe1] text-[#385444]" : "bg-[#faf6e9] text-[#62573d]"}`}>
          {preview.readiness.ready ? (spanish ? "El remitente está listo; todavía se requiere una prueba exitosa y confirmación." : "Sender is ready; a successful test and explicit confirmation are still required.") : (preview.readiness.reason || (spanish ? "El remitente aún no está listo. Puedes revisar y copiar el contenido." : "Sender is not ready. You can review and copy the content."))}
        </p>
        <p className="text-xs text-[#68736d]">{spanish ? "Vista previa expira" : "Preview expires"}: {formatTime(preview.expiresAt, spanish)}</p>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <label className={labelClass}>{spanish ? "Destinatario para inspeccionar" : "Recipient to inspect"}
            <PlatformSelect value={selectedMessage} aria-label={spanish ? "Destinatario de la vista previa" : "Preview recipient"} className={`${inputClass} w-full`} onChange={event => setSelectedMessage(event.target.value)}>
              {preview.messages.map(message => <option key={message.recipientId} value={message.recipientId}>{message.name} · {message.email}</option>)}
            </PlatformSelect>
          </label>
          <div className="inline-flex rounded-xl border border-[#cbd4cb] bg-[#f4f6ef] p-1" role="group" aria-label={spanish ? "Ancho de vista previa" : "Preview width"}>
            <button type="button" aria-pressed={previewWidth === "desktop"} onClick={() => setPreviewWidth("desktop")} className={`rounded-lg px-3 py-2 text-xs font-semibold ${previewWidth === "desktop" ? "bg-[#405b49] text-white" : "text-[#40564a]"}`}>{spanish ? "Escritorio" : "Desktop"}</button>
            <button type="button" aria-pressed={previewWidth === "phone"} onClick={() => setPreviewWidth("phone")} className={`rounded-lg px-3 py-2 text-xs font-semibold ${previewWidth === "phone" ? "bg-[#405b49] text-white" : "text-[#40564a]"}`}>{spanish ? "Teléfono" : "Phone"}</button>
          </div>
        </div>
        {preview.messages.filter(message => message.recipientId === selectedMessage).map(message => <article key={message.recipientId} className="rounded-xl border border-[#dfe4dc] bg-[#f8f8f2] p-3">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium">{message.name} · {message.email}</p><p className="text-xs text-[#68736d]">{spanish ? "Asunto exacto" : "Exact subject"}: {message.subject}</p><p className="text-xs text-[#68736d]">{spanish ? "CC" : "CC"}: {message.cc.length ? message.cc.join(", ") : (spanish ? "Ninguno" : "None")}</p></div><Button size="sm" variant="outline" className={subtleButton} onClick={() => void copyMessage(message)}>{copiedMessage === message.recipientId ? <Check className="mr-2 h-4 w-4" /> : null}{spanish ? "Copiar asunto y texto" : "Copy subject & text"}</Button></div>
          <div className="mt-3 flex justify-center overflow-auto rounded-lg border border-[#dfe4dc] bg-[#e9ede7] p-2">
            <iframe title={`${spanish ? "Vista previa de correo para" : "Email preview for"} ${message.name}`} sandbox="" srcDoc={message.html}
              className={`h-[520px] max-w-full rounded-lg border border-[#dfe4dc] bg-white ${previewWidth === "phone" ? "w-[375px]" : "w-full"}`} />
          </div>
          <details className="mt-2"><summary className="cursor-pointer text-xs font-semibold text-[#526158]">{spanish ? "Ver texto sin formato" : "View plain text"}</summary><pre className="mt-2 whitespace-pre-wrap rounded-lg bg-[#fffdf8] p-3 text-xs">{message.text}</pre></details>
        </article>)}
        <div className="grid gap-3 rounded-xl border border-[#dfe4dc] bg-[#f8f8f2] p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <label className={labelClass}>{spanish ? "Correos de prueba opcionales (separados por coma)" : "Optional test email addresses (comma-separated)"}
            <input type="text" inputMode="email" autoComplete="off" className={inputClass} value={testEmails} placeholder={preview.testDefaultEmail || (spanish ? "Usar correo verificado del administrador" : "Use verified admin email")} onChange={event => setTestEmails(event.target.value)} />
          </label>
          <Button variant="outline" className={subtleButton} disabled={!!busy || !selectedMessage} onClick={sendTest}>{spanish ? "Enviar prueba" : "Send test"}</Button>
          <p className="text-xs leading-5 text-[#68736d] sm:col-span-2">{testEmails.trim() ? (spanish ? "Solo se enviará a las direcciones de prueba indicadas; nunca a destinatarios ni CC del equipo." : "Only the entered test addresses receive this message—never team recipients or CC.") : (spanish ? `Por defecto, la prueba va solo a ${preview.testDefaultEmail || "tu correo verificado de administrador"}.` : `By default, the test goes only to ${preview.testDefaultEmail || "your verified admin email"}.`)}</p>
        </div>
        {testResult.length > 0 && <div role="status" className="rounded-lg border border-[#d7ddd4] bg-[#e4ebe1] p-3 text-sm">
          <p className="font-semibold">{spanish ? "Resultado de la prueba" : "Test results"}</p>
          {testResult.map(item => <p key={item}>{item}</p>)}
          <p className="mt-1 text-xs">{spanish ? "La aceptación del proveedor no confirma que el mensaje haya llegado a la bandeja de entrada." : "Provider acceptance does not prove the message arrived in the inbox."}</p>
        </div>}
        {sendResult.length > 0 && <div role="status" className="rounded-lg bg-[#e4ebe1] p-3 text-sm"><p className="font-semibold">{spanish ? "Resultado de envío" : "Send results"}</p>{sendResult.map(item => <p key={item}>{item}</p>)}<p className="mt-1 text-xs">{spanish ? "La aceptación del proveedor no confirma que el mensaje haya llegado a la bandeja de entrada." : "Provider acceptance does not prove the message arrived in the inbox."}</p></div>}
      </div>}
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[#e0e4dd] pt-3">
        <Button className="bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={!!busy || !preview?.readiness.ready || !preview.testApproved || sendResult.length > 0} onClick={() => setConfirmSend(true)}>{spanish ? "Enviar al equipo" : "Send to team"}</Button>
        {preview && !preview.testApproved && <p className="text-xs text-[#68736d]">{spanish ? "Envía y aprueba una prueba con este contenido antes de enviar al equipo." : "Send and pass a test with this content before team delivery."}</p>}
      </div>
      <Dialog open={confirmSend && !!preview} onOpenChange={setConfirmSend}>
        {preview && <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-2xl border-[#d7ddd4] bg-[#fffdf8] text-[#293d34]">
          <DialogHeader>
            <DialogTitle>{spanish ? "Confirmar envío al equipo" : "Confirm team email"}</DialogTitle>
            <DialogDescription>{spanish ? `Se enviarán ${preview.messages.length} correos a los destinatarios mostrados. Revisa cada Para y CC; esta acción envía el contenido congelado de la foto.` : `${preview.messages.length} emails will be sent to the recipients shown. Review each To and CC; this sends the exact content frozen in the selected photo.`}</DialogDescription>
          </DialogHeader>
          <ul className="max-h-64 divide-y divide-[#e3e7df] overflow-auto rounded-xl border border-[#dfe4dc]">
            {preview.messages.map(message => <li key={message.recipientId} className="p-3 text-sm"><p className="font-semibold">{message.name} · {message.email}</p><p className="mt-1 text-xs text-[#68736d]">{spanish ? "CC" : "CC"}: {message.cc.length ? message.cc.join(", ") : (spanish ? "Ninguno" : "None")}</p></li>)}
          </ul>
          <DialogFooter>
            <Button variant="outline" className={subtleButton} onClick={() => setConfirmSend(false)}>{spanish ? "Volver" : "Go back"}</Button>
            <Button className="bg-[#d96d3b] text-white hover:bg-[#bd572d]" disabled={!!busy || !preview.testApproved || !preview.readiness.ready} onClick={sendEmails}>{busy === "email-send" ? (spanish ? "Enviando…" : "Sending…") : (spanish ? "Confirmar y enviar" : "Confirm and send")}</Button>
          </DialogFooter>
        </DialogContent>}
      </Dialog>
    </section>}

  </main>;
}
