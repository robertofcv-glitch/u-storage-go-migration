import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { AlertCircle, Check, CheckCircle2, LockKeyhole, RefreshCw, ShieldCheck, X } from "lucide-react";
import { EMAIL_INBOX_API, InboxConnection, jsonRequest, MailboxStatus, SwitchPreview } from "./types";
import { dateLabel } from "./types";

type Props = {
  status: MailboxStatus | undefined;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  generalReleaseConfirmed: boolean;
  onGeneralRelease: (generation: number) => void;
};

export function MailboxSettings({ status, onClose, onSuccess, onError, generalReleaseConfirmed, onGeneralRelease }: Props) {
  const previewPaused = status?.reason === "production_only_paused";
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const locale = es ? "es-MX" : "en-US";
  const queryClient = useQueryClient();
  const [connectionId, setConnectionId] = useState("");
  const [cutoff, setCutoff] = useState("");
  const [labelId, setLabelId] = useState("");
  const [affectedBindingsText, setAffectedBindingsText] = useState("");
  const [sharingEvidence, setSharingEvidence] = useState("");
  const [bindingIsolationVerified, setBindingIsolationVerified] = useState(false);
  const [preview, setPreview] = useState<SwitchPreview | null>(null);
  const [impactApproved, setImpactApproved] = useState(false);
  const [approvalConfirmed, setApprovalConfirmed] = useState(false);
  const [readEnabled, setReadEnabled] = useState(false);
  const [sendEnabled, setSendEnabled] = useState(false);
  const [controlledRecipient, setControlledRecipient] = useState("");
  const [transactionalPolicy, setTransactionalPolicy] = useState<"pause" | "allow">("pause");
  const [releaseEvidence, setReleaseEvidence] = useState("");
  const [releaseApproved, setReleaseApproved] = useState(false);
  const initializedGeneration = useRef<number | null | undefined>(undefined);

  useEffect(() => {
    if (!status) return;
    if (initializedGeneration.current === undefined || initializedGeneration.current !== status.generation) {
      initializedGeneration.current = status.generation;
      setReadEnabled(status.readEnabled);
      setSendEnabled(status.sendEnabled);
      setControlledRecipient(status.controlledRecipient || "");
      setTransactionalPolicy(status.transactionalPolicy);
    }
  }, [status]);

  const connectionsQuery = useQuery<{ connections: InboxConnection[]; sharingScopeVerified: false }>({
    queryKey: [EMAIL_INBOX_API, "connections"],
    queryFn: () => jsonRequest(`${EMAIL_INBOX_API}/connections`),
    enabled: !!status?.ownerCanConfigure && !previewPaused,
  });

  const action = useMutation({
    mutationFn: ({ endpoint, body = {} }: { endpoint: string; body?: unknown }) => jsonRequest(`${EMAIL_INBOX_API}/${endpoint}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API, "status"] });
      queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API, "tickets"] });
      if (variables.endpoint === "switch") setPreview(null);
      onSuccess(es ? "Estado del buzón actualizado" : "Mailbox status updated");
    },
    onError: (error: Error) => onError(error.message),
  });

  const previewMutation = useMutation({
    mutationFn: () => {
      let affectedBindings: Array<{ app: string; environment: string }>;
      try {
        if (!affectedBindingsText.trim()) throw new Error();
        affectedBindings = affectedBindingsText.split("\n").map((line) => {
          const [app, environment] = line.split(",").map((part) => part.trim());
          if (!app || !environment) throw new Error();
          return { app, environment };
        });
      } catch { throw new Error(es ? "Agrega vínculos revisados, uno por línea: aplicación,entorno." : "Add reviewed bindings, one per line: app,environment."); }
      if (!cutoff || !sharingEvidence.trim() || !bindingIsolationVerified) {
        throw new Error(es ? "El corte, la evidencia revisada y la confirmación del aislamiento son obligatorios." : "A cutoff, reviewed sharing evidence, and binding-isolation confirmation are required.");
      }
      return jsonRequest<SwitchPreview>(`${EMAIL_INBOX_API}/switch-preview`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId, cutoff: new Date(cutoff).toISOString(), labelId: labelId || undefined,
          affectedBindings, sharingEvidence: sharingEvidence.trim(), bindingIsolationVerified,
        }),
      });
    },
    onSuccess: (data) => { setPreview(data); setImpactApproved(false); onError(""); },
    onError: (error: Error) => onError(error.message),
  });

  const releaseMutation = useMutation({
    mutationFn: () => {
      if (status?.generation == null || !status.roundTripVerified) throw new Error(es ? "Completa primero la prueba controlada." : "Complete the controlled round-trip first.");
      if (releaseEvidence.trim().length < 30 || releaseEvidence.trim().length > 2000) throw new Error(es ? "La evidencia debe tener entre 30 y 2.000 caracteres." : "Evidence must be 30–2,000 characters.");
      if (!releaseApproved) throw new Error(es ? "Confirma la aprobación explícita." : "Confirm the explicit approval.");
      return jsonRequest<MailboxStatus>(`${EMAIL_INBOX_API}/release`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ generation: status.generation, evidence: releaseEvidence.trim(), releaseApproved: true }),
      });
    },
    onSuccess: (updatedStatus) => {
      setReleaseEvidence("");
      setReleaseApproved(false);
      if (updatedStatus.generation != null) onGeneralRelease(updatedStatus.generation);
      queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API, "status"] });
      onSuccess(es ? "Liberación de destinatarios generales confirmada por el servidor" : "General recipient release confirmed by the server");
    },
    onError: (error: Error) => onError(error.message),
  });

  const activationReady = status?.generation != null;
  if (previewPaused) return <Card><CardContent className="space-y-3 p-4">
    <p role="status">{es ? "La bandeja y sus ajustes están disponibles solo en producción. Esta vista previa no consulta Gmail." : "The inbox and its settings are available only in production. This preview does not query Gmail."}</p>
    <Button variant="outline" onClick={onClose}>{es ? "Cerrar configuración" : "Close settings"}</Button>
  </CardContent></Card>;
  return <Card className="border-primary/20">
    <CardContent className="space-y-5 p-4 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div><h3 className="font-semibold">{es ? "Configuración y comprobaciones" : "Setup & checks"}</h3><p className="text-sm text-muted-foreground">{es ? "Solo el propietario puede cambiar la conexión o activar capacidades." : "Only the owner can change the connection or activate capabilities."}</p></div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={es ? "Cerrar configuración" : "Close settings"}><X className="h-4 w-4" /></Button>
      </div>
      <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
        <div className="rounded-lg border p-4">
          <div className="mb-3 flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" /><h4 className="font-semibold">{es ? "Lista de Google" : "Google checklist"}</h4></div>
          <ul className="space-y-2 text-sm text-muted-foreground">
            {(es ? ["Usuario Workspace con licencia y Gmail habilitado: hola-go@u-storagelogistics.com (no grupo ni alias)", "Identidad U-Storage Go; From y Reply-To usan el correo principal", "Recuperación bajo control de la empresa y verificación en dos pasos", "Revisar la política OAuth de Workspace; autorizar como el NUEVO usuario del buzón", "Comprobar MX, SPF y DKIM; revisar todos los remitentes antes de modificar DMARC", "Cada empleado usa su cuenta de la app; delegar Gmail no autoriza el API", "No compartir contraseña, cambiar DNS ni reenviar todo a un grupo", "Verificar aplicaciones y entornos afectados antes de cambiar vínculos", "Definir etiqueta y corte nuevo; no importar historial", "Verificar identidad sin enviar; aprobar recepción y prueba controlada por separado"] : ["Licensed Workspace Gmail user: hola-go@u-storagelogistics.com (not a group or alias)", "U-Storage Go identity; From and Reply-To use the primary address", "Company-controlled recovery and two-step verification", "Review Workspace OAuth policy; authorize as the NEW mailbox user", "Check MX, SPF and DKIM; review all legitimate senders before changing DMARC", "Staff use their own app accounts; Gmail delegation does not authorize the API", "Do not share passwords, modify DNS, or forward everything to a group", "Review every affected app and environment before binding changes", "Set a label and fresh cutoff; never import history", "Verify identity without sending; approve intake and controlled testing separately"]).map((entry) => <li key={entry} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />{entry}</li>)}
          </ul>
          <p className="mt-3 rounded-md bg-muted p-2 text-xs">{es ? "Los avisos transaccionales siguen separados: la política actual es" : "Transactional notices remain separate; current policy is"} <strong>{status?.transactionalPolicy === "allow" ? (es ? "permitir" : "allow") : (es ? "pausar" : "pause")}</strong>.</p>
        </div>
        <div className="space-y-4 rounded-lg border p-4">
          {!status?.ownerCanConfigure ? <div className="flex gap-2 text-sm text-muted-foreground"><LockKeyhole className="h-4 w-4 shrink-0" />{es ? "Controles de propietario bloqueados. El personal de comunicaciones puede seguir atendiendo conversaciones." : "Owner controls are locked. Communications staff can continue handling conversations."}</div> : <>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ endpoint: "sync" })}><RefreshCw className="mr-2 h-4 w-4" />{es ? "Sincronizar ahora" : "Sync now"}</Button>
              <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ endpoint: "verify" })}><ShieldCheck className="mr-2 h-4 w-4" />{es ? "Verificar identidad y lectura" : "Verify identity & read"}</Button>
              <Button size="sm" variant="destructive" disabled={action.isPending} onClick={() => action.mutate({ endpoint: "pause" })}>{es ? "Pausar buzón" : "Pause mailbox"}</Button>
            </div>

            <section className="space-y-3 border-t pt-3">
              <div><h4 className="text-sm font-semibold">{es ? "Cambiar conexión con vista previa" : "Switch connection with impact preview"}</h4>
                <p className="mt-1 text-xs text-muted-foreground">{es ? "La autorización o desconexión no se hace desde esta aplicación. Autoriza el NUEVO conector mediante el flujo admitido por Google; inspecciona primero todos los vínculos de aplicación y entorno afectados." : "Authorization or disconnection is not performed through this app API. Authorize the NEW connector through Google's supported flow; inspect every affected app and environment binding first."}</p>
                <p className="mt-1 text-xs text-muted-foreground">{es ? "No selecciones de nuevo la conexión antigua. El alcance compartido no está verificado; aporta evidencia revisada por el propietario." : "Do not select the old connection again. Sharing scope is not verified; provide owner-reviewed evidence."}</p>
              </div>
              <div><Label>{es ? "Conector nuevo autorizado" : "New authorized connector"}</Label>
                {connectionsQuery.isLoading ? <div className="workspace-skeleton h-9 animate-pulse" /> : connectionsQuery.isError ? <Button size="sm" variant="outline" onClick={() => void connectionsQuery.refetch()}>{es ? "Error al cargar · reintentar" : "Could not load · retry"}</Button> :
                  <Select value={connectionId} onValueChange={setConnectionId}><SelectTrigger><SelectValue placeholder={es ? "Elige un conector nuevo" : "Choose a new connector"} /></SelectTrigger><SelectContent>{(connectionsQuery.data?.connections ?? []).map((connection) => <SelectItem key={connection.id} value={connection.id}>{connection.name}</SelectItem>)}</SelectContent></Select>}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div><Label htmlFor="mail-cutoff">{es ? "Corte de importación" : "Import cutoff"}</Label><Input id="mail-cutoff" type="datetime-local" value={cutoff} onChange={(event) => setCutoff(event.target.value)} /></div>
                <div><Label htmlFor="mail-label">{es ? "Etiqueta de Gmail (opcional)" : "Gmail label (optional)"}</Label><Input id="mail-label" value={labelId} onChange={(event) => setLabelId(event.target.value)} placeholder="INBOX" /></div>
              </div>
              <div><Label htmlFor="affected-bindings">{es ? "Vínculos afectados (aplicación,entorno por línea)" : "Affected bindings (app,environment per line)"}</Label><Textarea id="affected-bindings" rows={2} value={affectedBindingsText} onChange={(event) => setAffectedBindingsText(event.target.value)} placeholder={es ? "Agrega cada vínculo revisado" : "Enter each reviewed binding"} /></div>
              <div><Label htmlFor="sharing-evidence">{es ? "Evidencia revisada por propietario" : "Owner-reviewed sharing evidence"}</Label><Textarea id="sharing-evidence" rows={2} value={sharingEvidence} onChange={(event) => setSharingEvidence(event.target.value)} placeholder={es ? "Describe evidencia concreta, no credenciales." : "Describe concrete evidence, not credentials."} /></div>
              <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={bindingIsolationVerified} onChange={(event) => setBindingIsolationVerified(event.target.checked)} /><span>{es ? "Confirmo que revisé el aislamiento de cada vínculo de aplicación y entorno." : "I confirm I reviewed isolation for every app and environment binding."}</span></label>
              <Button size="sm" variant="outline" disabled={!connectionId || !bindingIsolationVerified || previewMutation.isPending} onClick={() => previewMutation.mutate()}>{previewMutation.isPending ? (es ? "Preparando..." : "Preparing...") : (es ? "Generar vista previa" : "Generate preview")}</Button>
            </section>
            {preview && <div className="space-y-3 rounded-lg border border-amber-700/25 bg-amber-700/[.04] p-3">
              <div><p className="font-semibold">{es ? "Vista previa de impacto" : "Impact preview"}</p><p className="text-xs text-muted-foreground">{preview.address} · {preview.environment} · cutoff {dateLabel(preview.cutoff, locale, true)}</p></div>
              <div className="flex flex-wrap gap-2">{preview.oldOperations.map((operation) => <Badge key={operation.state} variant="outline">{operation.state}: {operation.count}</Badge>)}</div>
              <p className="text-xs">{es ? "Vínculos afectados" : "Affected bindings"}: {preview.affectedBindings.map((binding) => `${binding.app} · ${binding.environment}`).join(", ")}</p>
              <p className="text-xs">{es ? "Aislamiento de vínculos confirmado" : "Binding isolation confirmed"}: {preview.bindingIsolationVerified ? (es ? "Sí" : "Yes") : (es ? "No" : "No")}</p>
              <p className="text-xs">{es ? "Reversión" : "Rollback"}: {preview.rollback}</p>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={impactApproved} onChange={(event) => setImpactApproved(event.target.checked)} /><span>{es ? "Revisé el resumen y apruebo este impacto. La conexión quedará pausada." : "I reviewed and approve this impact. The mailbox will remain paused."}</span></label>
              <Button size="sm" disabled={!impactApproved || action.isPending} onClick={() => action.mutate({ endpoint: "switch", body: { previewId: preview.id, digest: preview.digest, impactApproved: true } })}>{es ? "Aplicar cambio pausado" : "Apply paused switch"}</Button>
            </div>}

            <section className="space-y-3 border-t pt-3">
              <div><h4 className="text-sm font-semibold">{es ? "Activación explícita" : "Explicit activation"}</h4><p className="text-xs text-muted-foreground">{es ? "Solo después de aprobación separada del propietario. Nunca se activa automáticamente." : "Only after separate owner approval. Never activates automatically."}</p></div>
              <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                <label className="flex items-center gap-2"><Switch checked={readEnabled} onCheckedChange={setReadEnabled} disabled={!activationReady} />{es ? "Lectura habilitada" : "Enable read"}</label>
                <label className="flex items-center gap-2"><Switch checked={sendEnabled} onCheckedChange={setSendEnabled} disabled={!activationReady} />{es ? "Envío habilitado" : "Enable send"}</label>
              </div>
              <Select value={transactionalPolicy} onValueChange={(value: "pause" | "allow") => setTransactionalPolicy(value)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="pause">{es ? "Pausar avisos transaccionales" : "Pause transactional notices"}</SelectItem><SelectItem value="allow">{es ? "Permitir avisos transaccionales" : "Allow transactional notices"}</SelectItem></SelectContent></Select>
              {sendEnabled && !status?.generalReleaseApproved && <div><Label htmlFor="controlled-recipient">{es ? "Único destinatario controlado para prueba" : "Single controlled recipient for test"}</Label><Input id="controlled-recipient" type="email" value={controlledRecipient} onChange={(event) => setControlledRecipient(event.target.value)} /></div>}
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={approvalConfirmed} onChange={(event) => setApprovalConfirmed(event.target.checked)} /><span>{es ? "Confirmo que existe aprobación separada del propietario para esta activación." : "I confirm separate owner approval exists for this activation."}</span></label>
              <Button size="sm" disabled={!approvalConfirmed || action.isPending || !activationReady || (sendEnabled && !controlledRecipient && !status?.generalReleaseApproved)} onClick={() => {
                if (status?.generation == null) return;
                action.mutate({ endpoint: "activation", body: {
                  generation: status.generation, readEnabled, sendEnabled, transactionalPolicy,
                  ...(controlledRecipient ? { controlledRecipient } : {}), approvalConfirmed: true,
                } });
                setApprovalConfirmed(false);
              }}>{es ? "Guardar activación" : "Save activation"}</Button>
            </section>

            <section className="space-y-3 border-t pt-3">
              <div><h4 className="text-sm font-semibold">{es ? "Liberación de destinatarios generales" : "General recipient release"}</h4>
                <p className="text-xs text-muted-foreground">{generalReleaseConfirmed ? (es ? "Destinatarios generales aprobados para esta generación del buzón." : "General recipients approved for this mailbox generation.") : (es ? "La liberación requiere una prueba controlada en el mismo ticket y evidencia de recepción externa y enrutamiento." : "Release requires a controlled round-trip on the same ticket plus external receipt and reply-routing evidence.")}</p>
              </div>
              {generalReleaseConfirmed && <p className="rounded-md bg-emerald-700/[.07] p-2 text-xs text-emerald-900">{es ? "El servidor conserva la aprobación de liberación general." : "General release approval is persisted on the server."}</p>}
              {generalReleaseConfirmed ? null : !status?.roundTripVerified || !status.controlledRecipient
                ? <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">{es ? "Bloqueado hasta registrar aceptación automática, respuesta recibida del cliente y aceptación de respuesta humana en el mismo ticket. Esto no prueba recepción externa." : "Locked until automated acceptance, a received customer reply and human reply acceptance are recorded on the same ticket. These records do not prove external receipt."}</p>
                : <div className="space-y-2">
                  <p className="text-xs">{es ? "Destinatario de la prueba" : "Round-trip recipient"}: <strong>{status.controlledRecipient}</strong></p>
                  <div><Label htmlFor="release-evidence">{es ? "Evidencia de recepción externa y enrutamiento (30–2.000 caracteres)" : "Evidence of external receipt and reply routing (30–2,000 characters)"}</Label><Textarea id="release-evidence" minLength={30} maxLength={2000} rows={3} value={releaseEvidence} onChange={(event) => setReleaseEvidence(event.target.value)} /></div>
                  <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={releaseApproved} onChange={(event) => setReleaseApproved(event.target.checked)} /><span>{es ? "Confirmo que revisé la evidencia y apruebo liberar destinatarios generales." : "I reviewed the evidence and explicitly approve general recipient release."}</span></label>
                  <Button size="sm" disabled={!status.ownerCanConfigure || releaseMutation.isPending || releaseEvidence.trim().length < 30 || !releaseApproved} onClick={() => releaseMutation.mutate()}>{releaseMutation.isPending ? (es ? "Verificando..." : "Verifying...") : (es ? "Solicitar liberación general" : "Request general release")}</Button>
                </div>}
            </section>
          </>}
        </div>
      </div>
    </CardContent>
  </Card>;
}
