import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCurrentIdentity, type CurrentIdentity } from "@/hooks/useAuth";
import { refreshAfterDeletion } from "@/lib/adminDeletion";
import type { DeletionKind, DeletionMode, DeletionPreview } from "@shared/adminDeletion";
import { DeletionDependencies } from "./DeletionDependencies";
import { AccountIdentity } from "@/components/AccountIdentity";

type SuperAdminDeleteProps = {
  kind: DeletionKind;
  id: string;
  onDeleted?: () => void;
  compact?: boolean;
};

type Capabilities = { canDelete: boolean; reason: string };
// Captured once at the explicit confirmation click: later field edits (which
// the dialog also prevents while pending) can never change the submitted payload.
type DeletionPayload = { previewToken: string; confirmation: string; reason: string; mode?: DeletionMode; testNoRealMoney?: boolean; productionAcknowledged?: boolean };

const previewKey = (kind: DeletionKind, id: string, scope: string) => ["admin-deletion-preview", kind, id, scope];
const identityScope = (sessionId: string | null, data?: CurrentIdentity) => JSON.stringify([
  sessionId, data?.user?.id, data?.isImpersonated, data?.operatorAccess,
  data?.user?.activePlatformRole, data?.user?.platformRoles, data?.user?.effectivePermissions,
]);

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(typeof body.code === "string" ? body.code : "request-failed");
  }
  return response.json() as Promise<T>;
}

export function SuperAdminDelete(props: SuperAdminDeleteProps) {
  const identity = useCurrentIdentity();
  const qc = useQueryClient();
  const scope = identityScope(identity.sessionId, identity.data);
  if (!identity.isSuccess || !identity.data?.user || identity.data.isImpersonated) return null;
  return <ScopedDelete key={`${scope}:${props.kind}:${props.id}`} {...props} scope={scope}
    scopeIsCurrent={() => scope === identityScope(identity.sessionId, qc.getQueryData<CurrentIdentity>(identity.queryKey))} />;
}

function ScopedDelete({ kind, id, onDeleted, compact = false, scope, scopeIsCurrent }: SuperAdminDeleteProps & { scope: string; scopeIsCurrent: () => boolean }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(() => !compact && new URLSearchParams(window.location.search).get("deletionPreview") === id);
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<DeletionMode>("ordinary");
  const [testNoRealMoney, setTestNoRealMoney] = useState(false);
  const [productionAcknowledged, setProductionAcknowledged] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const submitting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const capabilities = useQuery<Capabilities>({
    queryKey: ["admin-deletion-capabilities", scope],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/deletion-capabilities", { credentials: "include", signal });
      const data = await readJson<Capabilities>(response);
      if (typeof data.canDelete !== "boolean" || typeof data.reason !== "string") throw new Error("invalid-capabilities");
      return data;
    },
    retry: false,
  });
  const preview = useQuery<DeletionPreview>({
    queryKey: [...previewKey(kind, id, scope), mode],
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/deletions/${encodeURIComponent(kind)}/${encodeURIComponent(id)}${mode === "ordinary" ? "" : "?mode=production_test"}`, { credentials: "include", signal });
      const data = await readJson<DeletionPreview>(response);
      if (data.kind !== kind || data.id !== id || !Array.isArray(data.blockers) ||
        !Array.isArray(data.linkedQuotes) || !Array.isArray(data.linkedCompanies) ||
         !Array.isArray(data.affected) || typeof data.confirmationText !== "string" || !data.confirmationText.trim() ||
        typeof data.canDelete !== "boolean" || typeof data.previewToken !== "string" ||
        typeof data.retainedAudit !== "boolean" || (data.mode || "ordinary") !== mode) throw new Error("invalid-preview");
      return data;
    },
    enabled: open && capabilities.data?.canDelete === true,
    staleTime: 0,
    retry: false,
  });
  useEffect(() => {
    setConfirmation("");
    setReason("");
    setTestNoRealMoney(false);
    setProductionAcknowledged(false);
  }, [preview.dataUpdatedAt, mode]);
  const deletion = useMutation({
    mutationFn: async (payload: DeletionPayload) => {
      if (!payload.previewToken || !payload.confirmation.trim() || !payload.reason.trim()) {
        throw new Error("invalid-confirmation");
      }
      const response = await fetch(`/api/admin/deletions/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await readJson<{ deleted: boolean; kind: DeletionKind; id: string }>(response);
      if (result.deleted !== true || result.kind !== kind || result.id !== id) throw new Error("invalid-delete-result");
      return result;
    },
    retry: false,
    onSuccess: async () => {
      if (!scopeIsCurrent()) return;
      if (mounted.current) {
        toast.success(es ? "El registro se eliminó" : "Record deleted");
        setOpen(false);
        setConfirmation("");
        setReason("");
        onDeleted?.();
      }
      queryClient.removeQueries({ queryKey: previewKey(kind, id, scope) });
      await refreshAfterDeletion(queryClient, kind, id);
    },
    onError: () => {
      if (!mounted.current) return;
      setNeedsRefresh(true);
      toast.error(es ? "No se pudo eliminar. Actualiza la vista previa antes de intentarlo de nuevo." : "Deletion failed. Refresh the preview before trying again.");
    },
    onSettled: () => { submitting.current = false; },
  });

  if (capabilities.isError || capabilities.data?.reason === "unavailable") {
    return <Button className="max-w-full whitespace-normal" variant="outline" size="sm" onClick={() => capabilities.refetch()}>{es ? "Eliminación no disponible · Reintentar" : "Deletion unavailable · Retry"}</Button>;
  }
  if (capabilities.data?.canDelete !== true) {
    if (capabilities.data?.reason && /schema|table|not.?ready/i.test(capabilities.data.reason)) {
      return <span className="text-xs text-muted-foreground">{es ? "La función de eliminación no está disponible todavía." : "Deletion is not available yet."}</span>;
    }
    return null;
  }

  const closeDialog = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setConfirmation("");
      setReason("");
      setNeedsRefresh(false);
    }
  };
  const translatedBlocker = (code: string) => {
    const known: Record<string, [string, string]> = {
      QUOTE_HISTORY_RETENTION_NOT_READY: ["La protección que conserva el historial de la cotización todavía no está instalada en la base de datos.",
        "The safeguard that keeps this quote's history is not installed in the database yet."],
      TEST_CLEANUP_GUARDS_NOT_READY: ["La protección de eliminación de pruebas requiere una instalación de base de datos aprobada. Republicar por sí solo no la instala.",
        "Test cleanup requires an approved database safeguard installation. Republish alone does not install it."],
      TEST_CLEANUP_SCHEMA_MISSING: ["Falta preparar una tabla o columna de evidencia. No es un registro que debas borrar.", "A required evidence table or column needs setup. This is not a record you should delete."],
      TOKU_TRANSACTION_BLOCKS_DELETION: ["Hay una transacción Toku. No se puede eliminar, aunque esté reembolsada.", "A Toku transaction exists. Deletion is prohibited, even after a refund."],
      PROVIDER_OUTCOME_REQUIRES_REVIEW: ["Hay un vínculo externo o una operación del proveedor que requiere revisión.", "An external link or provider operation requires review."],
      PENDING_PROVIDER_EVIDENCE: ["Hay eventos o conciliaciones pendientes del proveedor; no se puede descartar movimiento de dinero.", "Pending provider events or reconciliation mean money movement cannot be ruled out."],
      REAL_OR_UNCERTAIN_PAYMENT: ["Hay evidencia de pago real o sin aclarar; la atestación no la puede borrar.", "Real or uncertain payment evidence cannot be erased by attestation."],
      UNREVIEWED_FINANCE_EVIDENCE: ["Hay evidencia financiera no reconocida como prueba manual.", "Financial evidence is not recognized as generated manual test evidence."],
      EXTERNAL_PAYMENT_BINDING: ["Hay una referencia de cobro externo que requiere revisión; no se asume que esté sin usar.", "An external payment binding requires review; it is not assumed unused."],
      UNREVIEWED_TEST_REFERENCE: ["Esta relación no tiene una política de eliminación aprobada.", "This relationship has no approved cleanup policy."],
      TEST_OWNERSHIP_CONFLICT: ["El registro también hace referencia a otra oportunidad. Se conserva.", "The record also references another opportunity and must remain."],
      REAL_SERVICE_EVIDENCE: ["Hay evidencia de preparación o ejecución real del servicio.", "Real service preparation or execution evidence exists."],
      PERFORMED_OR_CANCELLED_SERVICE: ["Un servicio realizado o una cancelación requiere revisión, no eliminación de prueba.", "A performed service or cancellation requires review, not test deletion."],
      LINKED_QUOTES: ["Revisa las cotizaciones vinculadas; elimina por separado solo las elegibles. Conserva el historial protegido.", "Review linked quotes; separately delete only eligible ones. Retain protected history."],
      OWNED_COMPANIES: ["Primero elimina o reasigna las empresas de este usuario.", "Delete or reassign this user's companies first."],
      SELF_DELETION_DENIED: ["No puedes eliminar tu propia cuenta.", "You cannot delete your own account."],
      SUPERADMIN_PROTECTED: ["Las cuentas superadmin están protegidas.", "Superadmin accounts are protected."],
      INITIAL_ADMIN_PROTECTED: ["La cuenta inicial de administración está protegida.", "The initial administrator account is protected."],
      FINANCIAL_OR_OPERATIONAL_HISTORY: ["Este registro tiene historial financiero u operativo protegido.", "This record has protected financial or operational history."],
      RELATED_RECORDS: ["Hay registros relacionados protegidos. Revisa las dependencias indicadas.", "Protected related records exist. Review the listed dependencies."],
      DELIVERY_REQUIRES_REVIEW: ["Hay una entrega en curso o pendiente de revisión. No se puede eliminar aún.", "A delivery is in progress or requires review. Deletion is blocked for now."],
      linked_quotes: ["Hay cotizaciones vinculadas. Revísalas antes de eliminar.", "Linked quotes exist. Review them before deleting."],
      quotes_exist: ["Hay cotizaciones vinculadas. Revísalas antes de eliminar.", "Linked quotes exist. Review them before deleting."],
      active_memberships: ["Hay membresías activas que impiden la eliminación.", "Active memberships prevent deletion."],
      protected_record: ["Este registro está protegido y no se puede eliminar.", "This record is protected and cannot be deleted."],
    };
    return known[code]?.[es ? 0 : 1] || (es ? "La eliminación está bloqueada por una relación o regla de seguridad." : "Deletion is blocked by a relationship or safety rule.");
  };
  const name = kind === "quotes" ? (es ? "cotización" : "quote") : kind === "users" ? (es ? "usuario" : "user") : (es ? "empresa" : "company");
  const failureCode = deletion.error instanceof Error ? deletion.error.message : "";
  const knownFailures: Record<string, [string, string]> = {
    REFRESH_PREVIEW: ["El registro o sus relaciones cambiaron, o la vista previa venció. Actualiza la vista previa y revisa de nuevo antes de confirmar.",
      "The record or its relationships changed, or the preview expired. Refresh and review the preview before confirming again."],
    DELETION_BLOCKED: ["Este registro tiene restricciones que impiden eliminarlo. Actualiza la vista previa y revisa los bloqueos.",
      "Restrictions prevent this record from being deleted. Refresh the preview and review its blockers."],
    DELETION_PROTECTED_HISTORY: ["La base de datos protege el historial de esta cotización. No se completó la eliminación. Actualiza la vista previa y revisa sus restricciones.",
      "The database protects this quote's history. Deletion was not completed. Refresh the preview and review its restrictions."],
    DELETION_DATABASE_GUARD: ["Una protección de la base de datos bloqueó la operación. Requiere revisión; actualizar la vista previa no garantiza que se pueda eliminar.",
      "A database safeguard blocked this operation. Review is required; refreshing the preview does not guarantee deletion is allowed."],
    SUPERADMIN_REQUIRED: ["Tu sesión ya no tiene autorización de superadmin para esta operación. Revisa el perfil activo antes de continuar.",
      "Your session no longer has superadmin authorization for this operation. Review your active profile before continuing."],
    DELETION_IN_PROGRESS: ["Ya hay una eliminación en curso para este registro. Revisa el resultado antes de volver a confirmar.",
      "Deletion is already in progress for this record. Review the outcome before confirming again."],
  };
  const failureMessage = (kind !== "users" && knownFailures[failureCode]?.[es ? 0 : 1]) || (kind === "users"
    ? (es ? "No se confirmó la eliminación. El resultado puede requerir revisión, incluso de la cuenta de acceso. Actualiza la vista previa antes de volver a confirmar."
      : "Deletion was not confirmed. The outcome may require review, including the sign-in account. Refresh the preview before confirming again.")
    : (es ? "No se confirmó la eliminación de este registro. El resultado puede requerir revisión. Actualiza la vista previa antes de volver a confirmar."
      : "Deletion of this record was not confirmed. The outcome may require review. Refresh the preview before confirming again."));
  const refreshPreview = async () => {
    setConfirmation("");
    setReason("");
    const result = await preview.refetch();
    if (result.isSuccess && mounted.current) {
      setNeedsRefresh(false);
      setConfirmation("");
      deletion.reset();
    }
  };
  const canConfirm = !preview.isError && capabilities.isSuccess && !capabilities.isFetching && !!preview.data?.canDelete && !!preview.data.previewToken && !needsRefresh &&
    confirmation === preview.data.confirmationText && reason.trim().length >= 3 &&
    reason.length <= 240 && !deletion.isPending && !preview.isFetching &&
    (mode === "ordinary" || (preview.data.mode === "production_test" && testNoRealMoney && productionAcknowledged));
  // Drafting the confirmation is independent of eligibility; only submission
  // depends on it. Fields lock solely while a confirmed request is in flight.
  const fieldsLocked = deletion.isPending;
  const blockerCodes = preview.data?.blockers.map(blocker => blocker.code) ?? [];
  const schemaPrerequisite = blockerCodes.includes("QUOTE_HISTORY_RETENTION_NOT_READY");
  const recordRestrictions = blockerCodes.some(code => code !== "QUOTE_HISTORY_RETENTION_NOT_READY");
  const blockedNoticeId = `delete-blocked-${kind}-${id}`;
  const submit = () => {
    if (!canConfirm || submitting.current || !preview.data) return;
    submitting.current = true;
    deletion.mutate({ previewToken: preview.data.previewToken, confirmation, reason: reason.trim(),
      ...(mode === "production_test" ? { mode, testNoRealMoney, productionAcknowledged } : {}) });
  };

  return <>
    <Button
      type="button"
      size={compact ? "icon" : "sm"}
      variant="outline"
      className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
      aria-label={es ? `Eliminar ${name} permanentemente` : `Permanently delete ${name}`}
      title={es ? "Eliminación permanente — solo superadministración" : "Permanent deletion — superadmin only"}
      onClick={() => { setConfirmation(""); setNeedsRefresh(false); setOpen(true); void preview.refetch(); }}
    >
      <Trash2 className="h-4 w-4" />
      {!compact && <span className="ml-2">{es ? "Eliminar permanentemente" : "Delete permanently"}</span>}
    </Button>

    <Dialog open={open} onOpenChange={value => { if (!deletion.isPending) closeDialog(value); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] min-w-0 overflow-y-auto sm:max-w-xl [overflow-wrap:anywhere] [&_*]:min-w-0 [&_button]:h-auto [&_button]:whitespace-normal [&_button]:py-2 [&_a]:whitespace-normal">
        <DialogHeader>
          <DialogTitle className="pr-10 text-destructive">
            <AlertTriangle className="mr-2 inline-block h-5 w-5 align-middle" />
            <span>{es ? `Eliminar ${name} permanentemente` : `Permanently delete ${name}`}</span>
          </DialogTitle>
          <DialogDescription>
            {es
              ? "Acción irreversible. Revisa las relaciones y los registros afectados antes de continuar."
              : "This cannot be undone. Review linked records and affected data before continuing."}
          </DialogDescription>
        </DialogHeader>
        {kind === "quotes" && <fieldset disabled={fieldsLocked} className="space-y-2 rounded-md border p-3 text-sm">
          <legend className="px-1 font-medium">{es ? "Tipo de eliminación" : "Cleanup mode"}</legend>
          <label className="flex items-start gap-2"><input type="radio" name={`cleanup-mode-${id}`} checked={mode === "ordinary"}
            onChange={() => { setMode("ordinary"); setNeedsRefresh(false); deletion.reset(); }} />
            {es ? "Eliminación ordinaria" : "Ordinary cleanup"}</label>
          <label className="flex items-start gap-2"><input type="radio" name={`cleanup-mode-${id}`} checked={mode === "production_test"}
            onChange={() => { setMode("production_test"); setNeedsRefresh(false); deletion.reset(); }} />
            {es ? "Eliminar prueba de producción" : "Delete production test"}</label>
          {mode === "production_test" && <p role="alert" className="text-destructive">{es
            ? "Solo pruebas, nunca operaciones reales. Se eliminarán la oportunidad y sus registros de prueba exclusivamente propios. La actividad, el folio y la auditoría permanecerán. Un pago, reembolso, factura o servicio real impide eliminar."
            : "Tests only, never real business. The opportunity and its exclusively owned test records will be permanently deleted. Activity, folio and audit remain. A real payment, refund, invoice or performed service blocks deletion."}</p>}
        </fieldset>}

        {preview.isLoading ? (
          <div className="space-y-3 py-3" role="status">
            <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-20 animate-pulse rounded bg-muted" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
          </div>
        ) : preview.isError || !preview.data ? (
          <div className="space-y-3 rounded-md border p-4" role="alert">
            <p className="text-sm">{es ? "No se pudo cargar la vista previa de eliminación." : "Could not load the deletion preview."}</p>
            <Button type="button" variant="outline" size="sm" onClick={refreshPreview} disabled={preview.isFetching}>
              <RefreshCw className="mr-2 h-4 w-4" />{es ? "Actualizar vista previa" : "Refresh preview"}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {preview.data.recovery && <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              {es
                ? "Advertencia: se detectó una eliminación interrumpida anteriormente. Esta operación reanudará ese proceso pendiente."
                : "Recovery warning: a previous deletion was interrupted. This operation will resume that pending deletion."}
            </div>}
            {needsRefresh && <p role="alert" className="text-sm text-destructive">{failureMessage}</p>}
            <div className="rounded-md border bg-muted/30 p-3">
              {kind === "users" && preview.data.account ? <AccountIdentity account={preview.data.account} /> : <p className="font-medium break-words">{preview.data.label || id}</p>}
              <p className="mt-1 text-xs text-muted-foreground">{es ? "Identificador" : "Record ID"}: {preview.data.id}</p>
            </div>
            {kind !== "quotes" && <p className="text-sm">{es
              ? "Orden: revisa y elimina por separado cotizaciones elegibles; resuelve los bloqueos restantes; transfiere la propiedad o elimina una empresa propia elegible antes de eliminar su propietario. Una membresía ordinaria no exige eliminar su empresa. Vuelve, actualiza y confirma cada registro por separado."
              : "Order: review and separately delete eligible quotes; resolve remaining blockers; transfer ownership or delete an eligible owned business before deleting its owner. Ordinary membership does not require deleting its business. Return, refresh and explicitly confirm each record separately."}</p>}
            {preview.data.businessClassification === "both" && <p className="rounded-md border p-3 text-sm">{es
              ? "Cliente y Mover son capacidades de una sola empresa. La eliminación afecta ambas capacidades y su perfil de Mover vinculado."
              : "Client and Mover are capabilities of one business. Deletion affects both capabilities and its linked Mover profile."}</p>}

            {preview.data.blockers.length > 0 && <section className="space-y-2">
              <h3 className="text-sm font-semibold">{es ? "No se puede eliminar" : "Deletion blocked"}</h3>
              <ul className="space-y-1 text-sm text-destructive">
                {preview.data.blockers.map((blocker, index) => <li key={`${blocker.code}-${index}`}>
                  {translatedBlocker(blocker.code)}{blocker.table ? ` · ${blocker.table}` : ""}{blocker.detail ? ` · ${blocker.detail}` : ""}{blocker.count != null ? ` (${blocker.count})` : ""}
                </li>)}
              </ul>
            </section>}

            {preview.data.dependencies && <DeletionDependencies dependencies={preview.data.dependencies}
              origin={`/admin/dashboard/${kind}/${id}`} es={es} />}

            {!preview.data.dependencies && preview.data.linkedQuotes.length > 0 && <section className="space-y-2">
              <h3 className="text-sm font-semibold">{es ? "Cotizaciones vinculadas — revísalas primero" : "Linked quotes — review these first"}</h3>
              <ul className="space-y-1 text-sm">
                {preview.data.linkedQuotes.map(quote => <li key={quote.id}>
                  <a className="inline-flex items-center gap-1 text-primary underline underline-offset-2" href={`/admin/dashboard/quotes/${encodeURIComponent(quote.id)}?cleanupReturn=${encodeURIComponent(`/admin/dashboard/${kind}/${id}`)}`}>
                    {quote.reference || quote.id}<ExternalLink className="h-3 w-3" />
                  </a>
                </li>)}
              </ul>
            </section>}

            {!preview.data.dependencies && preview.data.linkedCompanies.length > 0 && <section className="space-y-2">
              <h3 className="text-sm font-semibold">{es ? "Empresas vinculadas" : "Linked companies"}</h3>
              <ul className="space-y-1 text-sm">
                {preview.data.linkedCompanies.map(company => <li key={company.id}>
                  <a className="inline-flex items-center gap-1 text-primary underline underline-offset-2" href={company.href}>
                    {company.name || company.id}<ExternalLink className="h-3 w-3" />
                  </a>
                </li>)}
              </ul>
            </section>}

            {!preview.data.dependencies && <section className="space-y-2">
              <h3 className="text-sm font-semibold">{es ? "Registros afectados" : "Affected records"}</h3>
              {preview.data.affected.length ? <ul className="divide-y rounded-md border text-sm">
                {preview.data.affected.map((entry, index) => <li key={`${entry.table}-${index}`} className="flex flex-wrap justify-between gap-3 px-3 py-2">
                  <span>{entry.table}</span>
                  <span className="shrink-0 text-muted-foreground">{entry.count} · {entry.action === "unlink" ? (es ? "desvincular" : "unlink") : (es ? "eliminar" : "delete")}</span>
                </li>)}
              </ul> : <p className="text-sm text-muted-foreground">{es ? "No se reportan registros relacionados." : "No related records reported."}</p>}
            </section>}

            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
              <p className="font-semibold text-destructive">{es ? "Esta acción es irreversible." : "This action is irreversible."}</p>
              <p className="mt-1">{preview.data.retainedAudit
                ? (es ? "El registro de auditoría se conservará." : "The audit record will be retained.")
                : (es ? "No se conservará el registro de auditoría asociado." : "The associated audit record will not be retained.")}</p>
              {preview.data.removesSignInAccount && <p className="mt-1">{es
                ? "Se eliminará la cuenta de acceso; la persona podrá registrarse de nuevo después."
                : "The sign-in account will be removed; the person can register again afterward."}</p>}
            </div>

            {!preview.data.canDelete && <div id={blockedNoticeId} data-testid="deletion-blocked-reason"
              className="space-y-2 rounded-md border border-destructive/40 p-3 text-sm text-destructive">
              <p className="font-semibold">{es
                ? "La eliminación está bloqueada en esta vista previa. Puedes escribir la confirmación y el motivo, pero no se podrá eliminar mientras exista el bloqueo."
                : "Deletion is blocked in this preview. You can type the confirmation and reason, but deletion stays unavailable while the restriction remains."}</p>
              {schemaPrerequisite && <p data-blocker-kind="schema-prerequisite">{es
                ? "Requisito de base de datos: la app instala esta protección automáticamente al iniciar. Si este aviso sigue apareciendo después de publicar, la instalación no se completó (revisa los registros del servidor); escribir aquí o actualizar la vista previa no lo resuelve."
                : "Database prerequisite: the app installs this safeguard automatically when it starts. If this notice remains after publishing, the installation did not complete (check the server logs); typing here or refreshing the preview does not resolve it."}</p>}
              {recordRestrictions && <p data-blocker-kind="record-restrictions">{es
                ? "Registros relacionados o protegidos: revisa los bloqueos indicados arriba. Después de resolverlos por separado, actualiza la vista previa y confirma de nuevo."
                : "Related or protected records: review the restrictions listed above. After resolving them separately, refresh the preview and confirm again."}</p>}
            </div>}

            <div className="space-y-2">
              {mode === "production_test" && <fieldset disabled={fieldsLocked} className="space-y-3 rounded-md border border-destructive/40 p-3 text-sm">
                <label className="flex items-start gap-2"><input type="checkbox" checked={productionAcknowledged}
                  onChange={e => setProductionAcknowledged(e.target.checked)} />{es
                  ? `Entiendo que eliminar ${preview.data.label} en producción es irreversible.`
                  : `I understand deleting ${preview.data.label} in production is irreversible.`}</label>
                <label className="flex items-start gap-2"><input type="checkbox" checked={testNoRealMoney}
                  onChange={e => setTestNoRealMoney(e.target.checked)} />{es
                  ? `Atestiguo que ${preview.data.label} es una prueba, sin dinero real recibido o reembolsado, factura fiscal ni servicio realizado.`
                  : `I attest ${preview.data.label} is a test with no real money received or refunded, tax invoice or performed service.`}</label>
              </fieldset>}
              <Label htmlFor={`delete-confirm-${kind}-${id}`}>{es
                ? <>Escribe <span className="font-mono break-words">{preview.data.confirmationText}</span> para confirmar</>
                : <>Type <span className="font-mono break-words">{preview.data.confirmationText}</span> to confirm</>}</Label>
              <Input id={`delete-confirm-${kind}-${id}`} value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off"
                disabled={fieldsLocked} aria-describedby={preview.data.canDelete ? undefined : blockedNoticeId} />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`delete-reason-${kind}-${id}`}>{es ? "Motivo obligatorio para auditoría" : "Reason required for the audit record"}</Label>
              <Textarea id={`delete-reason-${kind}-${id}`} value={reason} onChange={event => setReason(event.target.value)} rows={3}
                disabled={fieldsLocked} aria-describedby={preview.data.canDelete ? undefined : blockedNoticeId} placeholder={es ? "Describe por qué se elimina este registro…" : "Explain why this record is being deleted…"} />
            </div>
          </div>
        )}

        <DialogFooter className="flex-wrap items-stretch gap-2 sm:gap-2 [&_button]:max-w-full [&_svg]:shrink-0">
          <Button type="button" variant="outline" disabled={deletion.isPending} onClick={() => closeDialog(false)}>{es ? "Cancelar" : "Cancel"}</Button>
          {preview.data && <Button type="button" variant="outline" onClick={refreshPreview} disabled={preview.isFetching || deletion.isPending}>
            <RefreshCw className="mr-2 h-4 w-4" /><span className="min-w-0 [overflow-wrap:anywhere]">{es ? "Actualizar vista previa" : "Refresh preview"}</span>
          </Button>}
          <Button
            type="button"
            variant="destructive"
            disabled={!canConfirm}
            aria-describedby={preview.data && !preview.data.canDelete ? blockedNoticeId : undefined}
            onClick={submit}
          >
            <Trash2 className="mr-2 h-4 w-4" /><span className="min-w-0 [overflow-wrap:anywhere]">{deletion.isPending ? (es ? "Eliminando…" : "Deleting…") : mode === "production_test" ? (es ? "Eliminar prueba" : "Delete test") : (es ? "Eliminar definitivamente" : "Delete permanently")}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

export default SuperAdminDelete;
