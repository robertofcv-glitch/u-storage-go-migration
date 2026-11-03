import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, Download, FileUp, Upload, X } from "lucide-react";
import { MAX_INVITATION_IMPORT_BYTES, parsePlatformInvitationCsv, type InvitationImportRow } from "@shared/platformInvitationImport";
import { PLATFORM_INVITATION_CSV_TEMPLATE, platformInvitationImportGuide } from "@shared/platformInvitationImportDownloads";
import { platformRoleLabel } from "@shared/platformAdmin";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

interface PlatformRole { slug: string; name: string }
interface SavedInvitation { id: string; version: number }
type RowState = { kind: "saved"; id: string; version: number } | { kind: "failed" | "uncertain" | "sent" | "sendFailed" | "sendUncertain"; message: string };
interface Props {
  roles: PlatformRole[];
  existingEmails: string[];
  disabled: boolean;
  deliveryReady: boolean;
  onRefresh: () => Promise<void>;
  sessionScope: string;
}

const errorText = (code: string, es: boolean) => ({
  NAME_INVALID: es ? "Nombre no válido" : "Invalid name",
  EMAIL_INVALID: es ? "Correo no válido" : "Invalid email",
  STAFF_EMAIL_NOT_ALLOWED: es ? "No se permite este correo de personal" : "Staff email is not allowed",
  ROLE_NOT_ASSIGNABLE: es ? "Rol no asignable" : "Role cannot be assigned",
  DUPLICATE_EMAIL: es ? "Correo duplicado en el archivo" : "Duplicate email in file",
  PENDING_INVITATION_EXISTS: es ? "Ya existe una invitación pendiente" : "A pending invitation already exists",
} as Record<string, string>)[code] || code;
const parseErrorText = (code: string, es: boolean) => ({
  EMPTY: es ? "El archivo está vacío." : "The file is empty.",
  TOO_LARGE: es ? "El archivo supera el límite de 256 KiB." : "The file exceeds the 256 KiB limit.",
  TOO_MANY_ROWS: es ? "El archivo supera el límite de 100 filas." : "The file exceeds the 100-row limit.",
  INVALID_CSV: es ? "No se pudo leer el formato CSV." : "The CSV format could not be read.",
  INVALID_HEADERS: es ? "Se requieren los encabezados fullName, email y roleSlug." : "Headers must be fullName, email, and roleSlug.",
} as Record<string, string>)[code] || (es ? "No se pudo leer el archivo." : "Could not read the file.");

/** Browser-local download only; never touches import state or invitation APIs. */
function downloadText(content: string, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  try { anchor.click(); } finally {
    anchor.remove();
    // Allow the browser to begin consuming the object URL before releasing it.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function PlatformInvitationImport({ roles, existingEmails, disabled, deliveryReady, onRefresh, sessionScope }: Props) {
  const { i18n } = useTranslation();
  const es = (i18n.resolvedLanguage || i18n.language).toLowerCase().startsWith("es");
  const [open, setOpen] = useState(false);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<InvitationImportRow[]>([]);
  const [parseError, setParseError] = useState("");
  const [states, setStates] = useState<Record<number, RowState>>({});
  const [batch, setBatch] = useState<"idle" | "saving" | "sending">("idle");
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState("");
  const [reading, setReading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const busy = useRef(false);
  const context = useRef(sessionScope);
  const previousContext = useRef(sessionScope);
  const readyRef = useRef(deliveryReady);
  const manageRef = useRef(!disabled);
  context.current = sessionScope;
  readyRef.current = deliveryReady;
  manageRef.current = !disabled;
  const canContinue = (ticket: number, scope: string) => mounted.current && generation.current === ticket && context.current === scope;

  const reset = () => {
    generation.current += 1;
    busy.current = false;
    setBatch("idle");
    setRows([]);
    setStates({});
    setFileName("");
    setParseError("");
    setNotice("");
    setConfirmed(false);
    setReading(false);
    if (inputRef.current) inputRef.current.value = "";
  };
  useLayoutEffect(() => {
    if (previousContext.current !== sessionScope) {
      previousContext.current = sessionScope;
      reset();
      setOpen(false);
    }
  }, [sessionScope]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; generation.current += 1; busy.current = false; };
  }, []);

  const chooseFile = async (file?: File) => {
    const ticket = ++generation.current;
    const scope = sessionScope;
    setRows([]);
    setStates({});
    setNotice("");
    setConfirmed(false);
    setParseError("");
    setReading(false);
    setFileName(file?.name || "");
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setParseError(es ? "Selecciona un archivo .csv." : "Choose a .csv file.");
      return;
    }
    if (file.size > MAX_INVITATION_IMPORT_BYTES) {
      setParseError(parseErrorText("TOO_LARGE", es));
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      if (!canContinue(ticket, scope)) return;
      const parsed = parsePlatformInvitationCsv(text, roles.map(role => role.slug), existingEmails);
      if (parsed.error) setParseError(parseErrorText(parsed.error, es));
      else setRows(parsed.rows);
      setReading(false);
    } catch {
      if (canContinue(ticket, scope)) {
        setReading(false);
        setParseError(es ? "No se pudo leer el archivo." : "Could not read the file.");
      }
    }
  };

  const validRows = rows.filter(row => row.errors.length === 0);
  const savedRows = rows.flatMap(row => {
    const state = states[row.line];
    return state?.kind === "saved" ? [{ row, state }] : [];
  });
  const saveDrafts = async () => {
    if (busy.current || disabled || !validRows.length) return;
    const ticket = generation.current;
    const scope = sessionScope;
    busy.current = true;
    setBatch("saving");
    setNotice("");
    try {
      for (const row of validRows) {
        if (!canContinue(ticket, scope)) return;
        if (!manageRef.current) break;
        try {
          const response = await apiRequest("POST", "/api/admin/platform-invitations", {
            fullName: row.fullName, email: row.email, roleSlug: row.roleSlug,
          });
          const payload = await response.json() as { invitation?: SavedInvitation };
          if (!canContinue(ticket, scope)) return;
          const invitation = payload.invitation;
          if (!invitation?.id || typeof invitation.version !== "number") {
            setStates(prev => ({ ...prev, [row.line]: { kind: "uncertain", message: es ? "Respuesta incompleta; actualiza el historial antes de continuar." : "Incomplete response; refresh history before continuing." } }));
          } else {
            setStates(prev => ({ ...prev, [row.line]: { kind: "saved", id: invitation.id, version: invitation.version } }));
          }
        } catch (error) {
          if (!canContinue(ticket, scope)) return;
          const status = Number((error as Error)?.message?.slice(0, 3));
          if (status === 401 || status === 403) {
            setStates(prev => ({ ...prev, [row.line]: { kind: "failed", message: es ? "Sesión o permiso no disponible; el lote se detuvo." : "Session or permission unavailable; batch stopped." } }));
            break;
          }
          const uncertain = !Number.isFinite(status) || status >= 500;
          setStates(prev => ({ ...prev, [row.line]: {
            kind: uncertain ? "uncertain" : "failed",
            message: uncertain
              ? (es ? "No se confirmó el resultado. Actualiza el historial; no reintentes esta fila desde la importación." : "Outcome could not be confirmed. Refresh history; do not retry this row from import.")
              : (es ? "El servidor rechazó esta fila." : "The server rejected this row."),
          } }));
        }
      }
      if (canContinue(ticket, scope)) {
        setNotice(es ? "Guardado terminado. Los borradores no se enviaron." : "Save finished. Drafts were not sent.");
        try { await onRefresh(); } catch {
          if (canContinue(ticket, scope)) setNotice(es ? "No se pudo actualizar el historial; actualízalo manualmente." : "History could not refresh; refresh it manually.");
        }
      }
    } finally {
      if (canContinue(ticket, scope)) { busy.current = false; setBatch("idle"); }
    }
  };

  const sendSaved = async () => {
    if (busy.current || disabled || !confirmed || !deliveryReady || !savedRows.length) return;
    const ticket = generation.current;
    const scope = sessionScope;
    busy.current = true;
    setBatch("sending");
    setNotice("");
    try {
      let halted = false;
      for (const { row, state } of savedRows) {
        if (!canContinue(ticket, scope)) return;
        if (!manageRef.current || !readyRef.current) {
          halted = true;
          setNotice(es ? "El envío se detuvo porque cambió el permiso o la disponibilidad. Los borradores restantes siguen sin enviar." : "Sending stopped because permission or readiness changed. Remaining drafts were not sent.");
          break;
        }
        try {
          const response = await apiRequest("POST", `/api/admin/platform-invitations/${encodeURIComponent(state.id)}/send`, { version: state.version });
          const payload = await response.json() as { invitation?: { deliveryStatus?: string } };
          if (!canContinue(ticket, scope)) return;
          const delivery = payload.invitation?.deliveryStatus || "unknown";
          const deliveryLabel = ({
            provider_accepted: es ? "Proveedor aceptó la solicitud; no confirma entrega." : "Provider accepted the request; delivery is not confirmed.",
            queued: es ? "Solicitud en cola; no confirma entrega." : "Request queued; delivery is not confirmed.",
            uncertain: es ? "Resultado incierto; revisa el historial. No reintentes desde la importación." : "Outcome uncertain; check history. Do not retry from import.",
            blocked: es ? "Envío bloqueado; revisa el historial." : "Send blocked; check history.",
            failed: es ? "Envío fallido; revisa el historial." : "Send failed; check history.",
            not_sent: es ? "No se envió; revisa el historial." : "Not sent; check history.",
          } as Record<string, string>)[delivery] || (es ? "Estado actualizado; consulta el historial." : "Status updated; check history.");
          setStates(prev => ({ ...prev, [row.line]: {
            kind: delivery === "uncertain" ? "sendUncertain" : "sent",
            message: deliveryLabel,
          } }));
        } catch (error) {
          if (!canContinue(ticket, scope)) return;
          const status = Number((error as Error)?.message?.slice(0, 3));
          if (status === 401 || status === 403) {
            setStates(prev => ({ ...prev, [row.line]: { kind: "sendFailed", message: es ? "Sesión o permiso no disponible; el lote se detuvo." : "Session or permission unavailable; batch stopped." } }));
            break;
          }
          const uncertain = !Number.isFinite(status) || status >= 500;
          setStates(prev => ({ ...prev, [row.line]: {
            kind: uncertain ? "sendUncertain" : "sendFailed",
            message: uncertain
              ? (es ? "Resultado incierto; revisa el historial. No reintentes desde la importación." : "Outcome uncertain; check history. Do not retry from import.")
              : (es ? "El servidor rechazó la solicitud de envío." : "The server rejected the send request."),
          } }));
        }
      }
      if (canContinue(ticket, scope)) {
        try {
          await onRefresh();
          if (canContinue(ticket, scope) && !halted) setNotice(es ? "Lote de envío terminado. Consulta el historial para confirmar el estado." : "Send batch finished. Check history to confirm status.");
        } catch {
          if (canContinue(ticket, scope)) setNotice(es ? "Revisa el historial: no se pudo actualizar automáticamente." : "Check history: automatic refresh failed.");
        }
      }
    } finally {
      if (canContinue(ticket, scope)) { busy.current = false; setBatch("idle"); }
    }
  };

  return <>
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)} disabled={disabled || !roles.length}>
      <FileUp className="mr-2 h-4 w-4" />{es ? "Importar CSV" : "Import CSV"}
    </Button>
    <Dialog open={open} onOpenChange={next => { if (!next && busy.current) return; setOpen(next); if (!next) reset(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{es ? "Importar invitaciones" : "Import invitations"}</DialogTitle>
          <DialogDescription>{es ? "Revisa un CSV antes de crear borradores. Importar nunca envía correos ni crea cuentas." : "Review a CSV before creating drafts. Import never sends email or creates accounts."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-lg border border-dashed p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <Label htmlFor="platform-invitation-csv">{es ? "Archivo CSV · máximo 256 KiB y 100 filas" : "CSV file · maximum 256 KiB and 100 rows"}</Label>
              <p className="mt-1 text-xs text-muted-foreground">fullName,email,roleSlug</p>
              <p className="mt-2 text-xs text-muted-foreground">{es ? "Llena la plantilla en blanco antes de subirla. Guarda como CSV UTF-8, separado por comas (.csv), no como libro de Excel. La guía explica las comillas y los roles." : "Fill the blank template before uploading. Save as comma-separated CSV UTF-8 (.csv), not an Excel workbook. The guide explains quoting and roles."}</p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => downloadText(PLATFORM_INVITATION_CSV_TEMPLATE, es ? "plantilla-invitaciones.csv" : "invitation-template.csv", "text/csv")}>
                  <Download aria-hidden="true" className="mr-2 h-4 w-4 shrink-0" />{es ? "Descargar plantilla CSV" : "Download CSV template"}
                </Button>
                <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => downloadText(platformInvitationImportGuide(roles, es ? "es" : "en"), es ? "guia-invitaciones.md" : "invitation-guide.md", "text/markdown")}>
                  <Download aria-hidden="true" className="mr-2 h-4 w-4 shrink-0" />{es ? "Descargar instrucciones (.md)" : "Download instructions (.md)"}
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">{es ? "Valores disponibles para roleSlug:" : "Available roleSlug values:"}</p>
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                {roles.map(role => <li key={role.slug}>{platformRoleLabel(role, i18n.language)}: <code className="break-all">{role.slug}</code></li>)}
              </ul>
              {fileName && <p className="mt-1 truncate text-sm">{fileName}</p>}
          {reading && <p role="status" aria-live="polite" className="mt-1 text-xs text-muted-foreground">{es ? "Leyendo archivo…" : "Reading file…"}</p>}
            </div>
            <input ref={inputRef} id="platform-invitation-csv" type="file" accept=".csv,text/csv" className="block w-full max-w-xs text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-foreground" disabled={batch !== "idle"} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void chooseFile(file); }} />
          </div>
          {parseError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{parseError}</p>}
          {rows.length > 0 && <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <p>{es ? `${rows.length} filas · ${validRows.length} válidas` : `${rows.length} rows · ${validRows.length} valid`}</p>
              <p className="text-xs text-muted-foreground">{es ? "Los roles disponibles se validan de nuevo en el servidor." : "Available roles are revalidated by the server."}</p>
            </div>
            <div className="max-h-[38dvh] overflow-auto rounded-lg border" role="region" aria-label={es ? "Filas importadas" : "Imported rows"} tabIndex={0}>
              <div className="divide-y">
                {rows.map(row => {
                  const role = roles.find(item => item.slug === row.roleSlug);
                  const state = states[row.line];
                  return <article key={row.line} className="grid gap-2 p-3 text-sm sm:grid-cols-[3rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-start">
                    <span className="font-mono text-xs text-muted-foreground">{es ? "Fila" : "Row"} {row.line}</span>
                    <span className="min-w-0 break-words font-medium">{row.fullName || "—"}</span>
                    <span className="min-w-0 break-all text-muted-foreground">{row.email || "—"}</span>
                    <div className="min-w-0">
                      <span>{role ? platformRoleLabel(role, i18n.language) : row.roleSlug || "—"}</span>
                      {row.errors.length > 0 && <p className="mt-1 flex items-start gap-1 text-xs text-destructive"><AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />{row.errors.map(code => errorText(code, es)).join(" · ")}</p>}
                      {state && <p role="status" className={`mt-1 text-xs ${state.kind.includes("Uncertain") || state.kind === "uncertain" ? "text-amber-800" : "text-muted-foreground"}`}>{state.kind === "saved" ? (es ? `Borrador guardado · ${state.id}` : `Draft saved · ${state.id}`) : state.message}</p>}
                    </div>
                  </article>;
                })}
              </div>
            </div>
            {savedRows.length > 0 && <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
              <p className="text-sm font-medium">{es ? `${savedRows.length} borradores guardados` : `${savedRows.length} drafts saved`}</p>
              <div className="flex items-start gap-2">
                <Checkbox id="platform-import-send-confirm" checked={confirmed} disabled={batch !== "idle"} onCheckedChange={value => setConfirmed(value === true)} />
                <Label htmlFor="platform-import-send-confirm" className="text-sm leading-5">{es ? "Confirmo enviar solo estos borradores guardados." : "I confirm sending only these saved drafts."}</Label>
              </div>
              {!deliveryReady && <p className="text-xs text-muted-foreground">{es ? "El envío está pausado; puedes usar el panel individual cuando esté listo." : "Sending is paused; use the individual invitation panel when ready."}</p>}
            </div>}
          </>}
          {notice && <p role="status" aria-live="polite" className="rounded-md bg-muted/50 p-3 text-sm">{notice}</p>}
        </div>
        <DialogFooter className="flex-col sm:flex-row">
          <Button type="button" variant="outline" onClick={() => { setOpen(false); reset(); }} disabled={batch !== "idle"}><X className="mr-2 h-4 w-4" />{es ? "Cerrar" : "Close"}</Button>
          <Button type="button" variant="outline" onClick={() => void saveDrafts()} disabled={disabled || batch !== "idle" || validRows.length === 0 || Object.keys(states).length > 0}>
            <Upload className="mr-2 h-4 w-4" />{batch === "saving" ? (es ? "Guardando…" : "Saving…") : (es ? "Guardar borradores válidos" : "Save valid drafts")}
          </Button>
          {savedRows.length > 0 && <Button type="button" onClick={() => void sendSaved()} disabled={disabled || batch !== "idle" || !confirmed || !deliveryReady || savedRows.length === 0 || Object.values(states).some(state => state.kind === "sent" || state.kind === "sendFailed" || state.kind === "sendUncertain")}>
            {batch === "sending" ? (es ? "Enviando…" : "Sending…") : (es ? `Enviar ${savedRows.length} borradores guardados` : `Send ${savedRows.length} saved drafts`)}
          </Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
