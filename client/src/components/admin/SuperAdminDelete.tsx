import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { invalidateOrganizationQueries } from "@/lib/organization";
import type { DeletionKind, DeletionPreview } from "@shared/adminDeletion";

type SuperAdminDeleteProps = {
  kind: DeletionKind;
  id: string;
  onDeleted?: () => void;
  compact?: boolean;
};

type Capabilities = { canDelete: boolean; reason: string };

const capabilityKey = ["admin-deletion-capabilities"];
const previewKey = (kind: DeletionKind, id: string) => ["admin-deletion-preview", kind, id];

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error("request-failed");
  return response.json() as Promise<T>;
}

export function SuperAdminDelete({ kind, id, onDeleted, compact = false }: SuperAdminDeleteProps) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);

  const capabilities = useQuery<Capabilities>({
    queryKey: capabilityKey,
    queryFn: async () => {
      const response = await fetch("/api/admin/deletion-capabilities", { credentials: "include" });
      const data = await readJson<Capabilities>(response);
      if (typeof data.canDelete !== "boolean" || typeof data.reason !== "string") throw new Error("invalid-capabilities");
      return data;
    },
    retry: false,
  });
  const preview = useQuery<DeletionPreview>({
    queryKey: previewKey(kind, id),
    queryFn: async () => {
      const response = await fetch(`/api/admin/deletions/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, { credentials: "include" });
      return readJson<DeletionPreview>(response);
    },
    enabled: open && capabilities.data?.canDelete === true,
    retry: false,
  });
  const deletion = useMutation({
    mutationFn: async () => {
      if (!preview.data?.canDelete || !preview.data.previewToken || !confirmation.trim() || !reason.trim()) {
        throw new Error("invalid-confirmation");
      }
      const response = await fetch(`/api/admin/deletions/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ previewToken: preview.data.previewToken, confirmation, reason: reason.trim() }),
      });
      const result = await readJson<{ deleted: boolean; kind: DeletionKind; id: string }>(response);
      if (result.deleted !== true || result.kind !== kind || result.id !== id) throw new Error("invalid-delete-result");
      return result;
    },
    retry: false,
    onSuccess: () => {
      toast.success(es ? "El registro se eliminó" : "Record deleted");
      setOpen(false);
      setConfirmation("");
      setReason("");
      queryClient.removeQueries({ queryKey: previewKey(kind, id) });
      queryClient.invalidateQueries({ queryKey: ["admin-quotes"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes"] });
      invalidateOrganizationQueries(queryClient);
      onDeleted?.();
    },
    onError: () => {
      setNeedsRefresh(true);
      toast.error(es ? "No se pudo eliminar. Actualiza la vista previa antes de intentarlo de nuevo." : "Deletion failed. Refresh the preview before trying again.");
    },
  });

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
      LINKED_QUOTES: ["Primero elimina las cotizaciones vinculadas que aparecen abajo.", "Delete the linked quotes shown below first."],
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
  const refreshPreview = async () => {
    const result = await preview.refetch();
    if (result.isSuccess) {
      setNeedsRefresh(false);
      setConfirmation("");
      deletion.reset();
    }
  };
  const canConfirm = !!preview.data?.canDelete && !!preview.data.previewToken && !needsRefresh &&
    confirmation === preview.data.confirmationText && reason.trim().length >= 3 &&
    reason.length <= 240 && !deletion.isPending && !preview.isFetching;

  return <>
    <Button
      type="button"
      size={compact ? "icon" : "sm"}
      variant="outline"
      className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
      aria-label={es ? `Eliminar ${name}` : `Delete ${name}`}
      title={es ? "Eliminación permanente — solo superadministración" : "Permanent deletion — superadmin only"}
      onClick={() => { setOpen(true); }}
    >
      <Trash2 className="h-4 w-4" />
      {!compact && <span className="ml-2">{es ? "Eliminar permanentemente" : "Delete permanently"}</span>}
    </Button>

    <Dialog open={open} onOpenChange={value => { if (!deletion.isPending) closeDialog(value); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            {es ? `Eliminar ${name} permanentemente` : `Permanently delete ${name}`}
          </DialogTitle>
          <DialogDescription>
            {es
              ? "Acción irreversible. Revisa las relaciones y los registros afectados antes de continuar."
              : "This cannot be undone. Review linked records and affected data before continuing."}
          </DialogDescription>
        </DialogHeader>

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
            <div className="rounded-md border bg-muted/30 p-3">
              <p className="font-medium">{preview.data.label || id}</p>
              <p className="mt-1 text-xs text-muted-foreground">{es ? "Identificador" : "Record ID"}: {preview.data.id}</p>
            </div>

            {preview.data.blockers.length > 0 && <section className="space-y-2">
              <h3 className="text-sm font-semibold">{es ? "No se puede eliminar" : "Deletion blocked"}</h3>
              <ul className="space-y-1 text-sm text-destructive">
                {preview.data.blockers.map((blocker, index) => <li key={`${blocker.code}-${index}`}>
                  {translatedBlocker(blocker.code)}{blocker.count != null ? ` (${blocker.count})` : ""}
                </li>)}
              </ul>
            </section>}

            {preview.data.linkedQuotes.length > 0 && <section className="space-y-2">
              <h3 className="text-sm font-semibold">{es ? "Cotizaciones vinculadas — revísalas primero" : "Linked quotes — review these first"}</h3>
              <ul className="space-y-1 text-sm">
                {preview.data.linkedQuotes.map(quote => <li key={quote.id}>
                  <a className="inline-flex items-center gap-1 text-primary underline underline-offset-2" href={quote.href}>
                    {quote.reference || quote.id}<ExternalLink className="h-3 w-3" />
                  </a>
                </li>)}
              </ul>
            </section>}

            {preview.data.linkedCompanies.length > 0 && <section className="space-y-2">
              <h3 className="text-sm font-semibold">{es ? "Empresas vinculadas" : "Linked companies"}</h3>
              <ul className="space-y-1 text-sm">
                {preview.data.linkedCompanies.map(company => <li key={company.id}>
                  <a className="inline-flex items-center gap-1 text-primary underline underline-offset-2" href={company.href}>
                    {company.name || company.id}<ExternalLink className="h-3 w-3" />
                  </a>
                </li>)}
              </ul>
            </section>}

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{es ? "Registros afectados" : "Affected records"}</h3>
              {preview.data.affected.length ? <ul className="divide-y rounded-md border text-sm">
                {preview.data.affected.map((entry, index) => <li key={`${entry.table}-${index}`} className="flex justify-between gap-3 px-3 py-2">
                  <span>{entry.table}</span>
                  <span className="shrink-0 text-muted-foreground">{entry.count} · {entry.action === "unlink" ? (es ? "desvincular" : "unlink") : (es ? "eliminar" : "delete")}</span>
                </li>)}
              </ul> : <p className="text-sm text-muted-foreground">{es ? "No se reportan registros relacionados." : "No related records reported."}</p>}
            </section>

            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
              <p className="font-semibold text-destructive">{es ? "Esta acción es irreversible." : "This action is irreversible."}</p>
              <p className="mt-1">{preview.data.retainedAudit
                ? (es ? "El registro de auditoría se conservará." : "The audit record will be retained.")
                : (es ? "No se conservará el registro de auditoría asociado." : "The associated audit record will not be retained.")}</p>
              {preview.data.removesSignInAccount && <p className="mt-1">{es
                ? "Se eliminará la cuenta de acceso; la persona podrá registrarse de nuevo después."
                : "The sign-in account will be removed; the person can register again afterward."}</p>}
            </div>

            {!preview.data.canDelete && <p className="text-sm font-medium text-destructive">
              {es ? "La eliminación está bloqueada. Revisa primero las relaciones indicadas." : "Deletion is blocked. Review the linked records above first."}
            </p>}

            <div className="space-y-2">
              <Label htmlFor={`delete-confirm-${kind}-${id}`}>{es
                ? <>Escribe <span className="font-mono">{preview.data.confirmationText}</span> para confirmar</>
                : <>Type <span className="font-mono">{preview.data.confirmationText}</span> to confirm</>}</Label>
              <Input id={`delete-confirm-${kind}-${id}`} value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" disabled={!preview.data.canDelete} />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`delete-reason-${kind}-${id}`}>{es ? "Motivo obligatorio para auditoría" : "Reason required for the audit record"}</Label>
              <Textarea id={`delete-reason-${kind}-${id}`} value={reason} onChange={event => setReason(event.target.value)} rows={3} disabled={!preview.data.canDelete} placeholder={es ? "Describe por qué se elimina este registro…" : "Explain why this record is being deleted…"} />
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={deletion.isPending} onClick={() => closeDialog(false)}>{es ? "Cancelar" : "Cancel"}</Button>
          {preview.data && <Button type="button" variant="outline" onClick={refreshPreview} disabled={preview.isFetching || deletion.isPending}>
            <RefreshCw className="mr-2 h-4 w-4" />{es ? "Actualizar vista previa" : "Refresh preview"}
          </Button>}
          <Button
            type="button"
            variant="destructive"
            disabled={!canConfirm}
            onClick={() => deletion.mutate()}
          >
            <Trash2 className="mr-2 h-4 w-4" />{deletion.isPending ? (es ? "Eliminando…" : "Deleting…") : (es ? "Eliminar definitivamente" : "Delete permanently")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

export default SuperAdminDelete;
