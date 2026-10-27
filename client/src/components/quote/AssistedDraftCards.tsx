import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SuperAdminDelete } from "@/components/admin/SuperAdminDelete";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from "@/components/ui/alert-dialog";

export type AssistedDraftCard = {
  id: string; quoteNumber?: string | null; customerName?: string; customerEmail?: string; customerPhone?: string;
  contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null;
  status?: string; createdBy?: { fullName?: string; email?: string }; creator?: { fullName?: string | null; email?: string | null };
  followUpOwner?: { fullName?: string | null; email?: string | null } | null;
  discard?: { allowed: boolean };
  quoteOrigin?: string | null;
};

export type AssistedDiscardCapability = {
  allowed: boolean; available: boolean; reason?: string | null; checkedAt?: string;
  diagnostics?: {
    targetFingerprint: string; schemaReady: boolean; writable: boolean;
    operationApproved: boolean; blockers: string[];
  };
};

export function AssistedDraftCards({ drafts, discard, spanish, open, limit = 6, checking = false, recheck,
  assisted = true, discardBasePath = "/api/admin/assisted-quotes/drafts" }: {
  drafts: AssistedDraftCard[]; discard?: AssistedDiscardCapability; spanish: boolean; open: (id: string) => void; limit?: number | null;
  checking?: boolean; recheck?: () => void;
  assisted?: boolean; discardBasePath?: string;
}) {
  const queries = useQueryClient();
  const [selected, setSelected] = useState<AssistedDraftCard | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const label = (draft: AssistedDraftCard) => draft.customerName || draft.contactName || draft.customerEmail || draft.contactEmail || draft.customerPhone || draft.contactPhone || (spanish ? "Prospecto" : "Lead");
  const discardDraft = async () => {
    if (!selected || pending.current) return;
    pending.current = true; setBusy(true); setError(""); setSuccess(false);
    try {
      const response = await fetch(`${discardBasePath}/${encodeURIComponent(selected.id)}/discard`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.code || "discard_failed");
      }
      // Keep the confirmed result out of all active caches immediately, even
      // when the subsequent refresh fails. The full list replenishes preview #6.
      for (const key of ["/api/admin/assisted-quotes/drafts", "/api/admin/quotes/assisted/drafts"])
        queries.setQueriesData({ queryKey: [key] }, (old: any) =>
          old ? { ...old, drafts: old.drafts?.filter((d: AssistedDraftCard) => d.id !== selected.id) } : old);
      queries.setQueryData(["/api/admin/quotes"], (old: any) => Array.isArray(old)
        ? old.filter((d: AssistedDraftCard) => d.id !== selected.id)
        : old ? { ...old, quotes: old.quotes?.filter((d: AssistedDraftCard) => d.id !== selected.id) } : old);
      setSelected(null); setSuccess(true);
      await Promise.all([
        queries.invalidateQueries({ queryKey: ["/api/admin/assisted-quotes/drafts"] }),
        queries.invalidateQueries({ queryKey: ["/api/admin/quotes/assisted/drafts"] }),
        queries.invalidateQueries({ queryKey: ["/api/admin/quotes"], exact: true }),
        queries.invalidateQueries({ queryKey: ["/api/admin/quotes/sales-attribution"], exact: true }),
        queries.invalidateQueries({ queryKey: ["/api/admin/analytics"], exact: true }),
        queries.invalidateQueries({ queryKey: ["/api/client/quotes"], exact: true }),
        queries.invalidateQueries({ queryKey: ["/api/client/dashboard"], exact: true }),
      ]);
    } catch (failure) {
      // An old enabled capability is not authority after a failed mutation.
      // Refresh the list; the server remains authoritative on every retry.
      void queries.invalidateQueries({ queryKey: ["/api/admin/assisted-quotes/drafts"] });
      void queries.invalidateQueries({ queryKey: ["/api/admin/quotes/assisted/drafts"] });
      void queries.invalidateQueries({ queryKey: ["/api/admin/quotes/drafts/discard-capability"] });
      const code = failure instanceof Error ? failure.message : "";
      setError(code === "ASSISTED_DISCARD_FORBIDDEN"
        ? (spanish ? "Solo el creador original o un superadministrador puede descartar esta cotización." : "Only the original creator or a superadmin may discard this quote.")
        : code === "ASSISTED_DISCARD_UNAVAILABLE"
          ? (spanish ? "Descartar no está disponible por las protecciones o la autorización de escritura. Nada cambió; pide a un administrador verificar la activación." : "Discard is unavailable because of write safeguards or write approval. Nothing changed; ask an administrator to verify activation.")
          : code === "DRAFT_NOT_DISCARDABLE"
            ? (spanish ? "Esta cotización tiene evidencia de envío o compromisos de pago, reserva u operación y no se puede descartar. No cambió." : "This quote has submission evidence or payment, booking or operational commitments and cannot be discarded. Nothing changed.")
          : (spanish ? "No se pudo descartar la cotización. Reintenta o recarga Cotizaciones para verificar su estado." : "Could not discard the quote. Retry or reload Quotes to check its status."));
    } finally { pending.current = false; setBusy(false); }
  };
  return <>
    {recheck && <Button type="button" variant="outline" size="sm" className="mb-3" disabled={checking || busy} onClick={recheck}>
      {checking ? (spanish ? "Verificando disponibilidad…" : "Checking availability…") : (spanish ? "Volver a verificar disponibilidad" : "Recheck availability")}
    </Button>}
    {discard?.diagnostics && <details className="mb-3 break-words text-xs text-muted-foreground">
      <summary className="cursor-pointer">{spanish ? "Detalles de disponibilidad" : "Availability details"}</summary>
      <dl className="mt-2 space-y-1">
        <div><dt className="inline">{spanish ? "Verificado: " : "Checked: "}</dt><dd className="inline">{discard.checkedAt}</dd></div>
        <div><dt className="inline">{spanish ? "Referencia del destino: " : "Target reference: "}</dt><dd className="inline font-mono">{discard.diagnostics.targetFingerprint}</dd></div>
        {([
          [spanish ? "Protecciones" : "Safeguards", discard.diagnostics.schemaReady],
          [spanish ? "Conexión de escritura" : "Write connection", discard.diagnostics.writable],
          [spanish ? "Autorización de la operación" : "Operation approval", discard.diagnostics.operationApproved],
        ] as const).map(([title, ready]) => <div key={title}><dt className="inline">{title}: </dt><dd className="inline">{ready ? (spanish ? "Lista" : "Ready") : (spanish ? "No disponible" : "Unavailable")}</dd></div>)}
        {discard.diagnostics.blockers.length > 0 && <div><dt>{spanish ? "Protecciones pendientes:" : "Missing safeguards:"}</dt><dd><ul className="list-inside list-disc">{discard.diagnostics.blockers.map(blocker => <li key={blocker} className="font-mono">{blocker}</li>)}</ul></dd></div>}
      </dl>
    </details>}
    {success && <p role="status" className="mb-3 text-sm">{spanish ? "Cotización descartada. Su historial se conserva." : "Quote discarded. Its history is retained."}</p>}
    {drafts.some(d => d.discard?.allowed) && !discard?.available && <p role="status" className="mb-3 text-sm">{
      discard?.reason === "approval_required"
        ? (spanish ? "Tienes permiso para descartar tus cotizaciones iniciadas, pero falta la autorización de escritura para esta función. Pide a un administrador verificar la activación." : "You have permission to discard your Started quotes, but write approval for this feature is missing. Ask an administrator to verify activation.")
        : discard?.reason === "schema_unavailable"
          ? (spanish ? "Tu permiso para descartar está reconocido, pero faltan las protecciones de la base de datos en este sitio. Esto también bloquea a los superadministradores. Ninguna cotización cambió." : "Your discard permission is recognized, but this site's database safeguards are missing. This also blocks superadmins. No quote was changed.")
        : discard?.reason === "writer_unavailable"
          ? (spanish ? "Tu permiso para descartar está reconocido, pero la conexión de escritura para descartar no está disponible. Ninguna cotización cambió." : "Your discard permission is recognized, but the discard write connection is unavailable. No quote was changed.")
        : (spanish ? "Descartar no está disponible. Pide a un administrador verificar la actualización y las protecciones de escritura." : "Discard is unavailable. Ask an administrator to check the update and write safeguards.")
    }</p>}
    {!drafts.length ? <p className="text-sm text-muted-foreground">{spanish ? "No hay cotizaciones iniciadas disponibles para tu cuenta." : "There are no Started quotes available for your account."}</p> :
      <div className="grid gap-2 md:grid-cols-2">{(limit == null ? drafts : drafts.slice(0, limit)).map(draft =>
        <div key={draft.id} data-testid={`${assisted ? "assisted" : "partial"}-draft-${draft.id}`} className="min-w-0 rounded-lg border bg-white p-3">
          <div className="flex items-start justify-between gap-2"><strong className="break-words">{label(draft)}</strong><div className="flex shrink-0 flex-col items-end gap-1"><Badge className="bg-[#4e2069]">{spanish ? "Iniciada" : "Started"}</Badge><span className="text-xs text-muted-foreground">{assisted ? (spanish ? "Origen · Asistida" : "Source · Assisted") : draft.quoteOrigin === "public" ? (spanish ? "Origen · Pública" : "Source · Public") : (spanish ? "Origen · Cliente / otro" : "Source · Customer / other")}</span></div></div>
          <p className="break-words text-xs text-muted-foreground">{spanish ? "Creador" : "Creator"}: {draft.createdBy?.fullName || draft.creator?.fullName || draft.createdBy?.email || draft.creator?.email || (assisted ? (spanish ? "Equipo de ventas" : "Sales team") : (spanish ? "Cliente / origen público" : "Customer / public intake"))} · {spanish ? "Seguimiento" : "Follow-up"}: {draft.followUpOwner?.fullName || draft.followUpOwner?.email || "—"}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => open(draft.id)}>{assisted || ["public", "assisted"].includes(draft.quoteOrigin || "") ? (spanish ? "Continuar cotización" : "Continue quote") : (spanish ? "Ver detalle" : "View details")}</Button>
            <SuperAdminDelete kind="quotes" id={draft.id} compact />
            {draft.discard?.allowed && <Button type="button" variant="ghost" disabled={!discard?.available || busy || checking} onClick={() => { setSelected(draft); setError(""); }} className="text-destructive">{spanish ? "Descartar cotización" : "Discard quote"}</Button>}
          </div>
        </div>)}</div>}
    <AlertDialog open={!!selected} onOpenChange={value => { if (!value && !pending.current) setSelected(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{spanish ? "¿Descartar cotización iniciada?" : "Discard Started quote?"}</AlertDialogTitle>
          <AlertDialogDescription>{selected && `${label(selected)} · ${selected.quoteNumber || selected.id.slice(0, 8)}. `}{spanish ? "Saldrá de los pendientes y no podrá continuarse. Se conservarán el cliente, inventario e historial. Esto no elimina ni cancela una cotización enviada." : "It will leave pending work and cannot be resumed. Customer, inventory and history will be retained. This does not delete or cancel a submitted quote."}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{spanish ? "Conservar cotización" : "Keep quote"}</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={busy || checking || !discard?.available} onClick={discardDraft}>{busy ? (spanish ? "Descartando…" : "Discarding…") : (spanish ? "Descartar cotización" : "Discard quote")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
