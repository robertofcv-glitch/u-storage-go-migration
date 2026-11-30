import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { correctionSetupMessages, type CorrectionSetupCode } from "@shared/scheduledCorrectionReadiness";

type Preview = { quoteNumber: string; serviceNumber: string | null; token: string; confirmation: string;
  affected: Array<{ name: string; label: string; disposition: string; count: number }>; blockers: string[] };

export function ScheduledClosureCorrection({ quoteId }: { quoteId: string }) {
  const { user, sessionData } = useAuth();
  if (sessionData?.isImpersonated || user?.activePlatformRole !== "super_admin" || !user.effectivePermissions?.includes("*")) return null;
  return <CorrectionControl key={`${quoteId}:${user.id}:${user.activePlatformRole}`} quoteId={quoteId} />;
}
function CorrectionControl({ quoteId }: { quoteId: string }) {
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [setupCode, setSetupCode] = useState<CorrectionSetupCode | null>(null);
  const [result, setResult] = useState("");
  const request = useRef<AbortController | null>(null);
  const locked = useRef(false);
  useEffect(() => () => { request.current?.abort(); }, []);
  const path = `/api/admin/quotes/${quoteId}/scheduled-correction`;
  const load = async () => {
    if (locked.current) return;
    locked.current = true;
    setOpen(true); setPreview(null); setReason(""); setConfirmation(""); setAcknowledged(false); setError(""); setSetupCode(null); setBusy(true);
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch(path, { credentials: "include", signal: controller.signal, cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        if (data.setupRequired && Object.hasOwn(correctionSetupMessages, data.code)) setSetupCode(data.code);
        throw new Error(data.message || "No se pudo revisar la corrección.");
      }
      if (!controller.signal.aborted) setPreview(data);
    } catch (e: any) { if (!controller.signal.aborted) setError(e.message); }
    finally { if (!controller.signal.aborted) { setBusy(false); locked.current = false; } }
  };
  const execute = async () => {
    if (locked.current || !preview || !reason.trim() || confirmation !== preview.confirmation || !acknowledged) return;
    locked.current = true; setBusy(true); setError("");
    const controller = new AbortController(); request.current = controller;
    try {
      const response = await fetch(path, { method: "POST", credentials: "include", signal: controller.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          token: preview.token, reason: reason.trim(), confirmation, permanentDeletion: true,
        }) });
      const data = await response.json();
      if (!response.ok) {
        if (data.setupRequired && Object.hasOwn(correctionSetupMessages, data.code)) setSetupCode(data.code);
        throw new Error(data.message || "No se pudo aplicar la corrección.");
      }
      if (controller.signal.aborted) return;
      setOpen(false); setPreview(null);
      setResult(`${preview.serviceNumber || "Cierre"} eliminado. La oportunidad regresó a Enviada al cliente. No se realizó ningún reembolso.`);
      // All active operational, queue and metric projections must reread. Never
      // fabricate cache rows or infer sending/payment from the correction.
      await cache.invalidateQueries();
    } catch (e: any) {
      if (!controller.signal.aborted) { setError(`${e.message} Cierra y vuelve a revisar antes de intentar otra vez.`); setPreview(null); }
    } finally { if (!controller.signal.aborted) { locked.current = false; setBusy(false); } }
  };
  return <div className="space-y-2">
    <Button variant="outline" onClick={() => void load()} disabled={busy}>Regresar a Enviada</Button>
    {result && <p role="status" className="text-sm">{result}</p>}
    <Dialog open={open} onOpenChange={value => { if (!busy) { setOpen(value); if (!value) setPreview(null); } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Corregir cierre Programada</DialogTitle>
          <DialogDescription>Esta acción elimina permanentemente el servicio USG. La cotización, las ofertas, el cliente y la auditoría se conservan. No acredita envío, no borra pagos ni realiza reembolsos.</DialogDescription></DialogHeader>
        {busy && <p role="status">Verificando registros…</p>}
        {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
        {setupCode && <div className="space-y-2 text-sm">
          <p>Preparación pendiente · Código: {setupCode}. Esta revisión no instala protecciones ni corrige el servicio.</p>
          <Button variant="outline" disabled={busy} onClick={() => void load()}>Reintentar revisión</Button>
        </div>}
        {preview && <>
          <p className="font-semibold">Cotización: {preview.quoteNumber}<br />Servicio: {preview.serviceNumber || "Sin servicio vinculado"}</p>
          <p className="text-sm">El folio eliminado nunca se reutiliza. Una nueva reserva legítima genera un servicio y un folio nuevos.</p>
          <ul className="space-y-1 text-sm">{preview.affected.filter(t => t.count > 0).map(t =>
            <li key={t.name}>{t.label}: {t.count} · {t.disposition === "delete" ? "eliminar" : t.disposition === "release" ? "liberar y conservar historial" : "conservar"}</li>)}</ul>
          {!!preview.blockers.length && <div role="alert" className="space-y-2 text-sm text-red-800"><p>No se puede corregir:</p>
            <ul>{preview.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul></div>}
          {!preview.blockers.length && <>
            <div className="space-y-1"><Label htmlFor="scheduled-correction-reason">Motivo de la corrección</Label>
              <Textarea id="scheduled-correction-reason" value={reason} onChange={e => setReason(e.target.value)} maxLength={2000} disabled={busy} /></div>
            <div className="space-y-1"><Label htmlFor="scheduled-correction-confirmation">Escribe {preview.confirmation}</Label>
              <Input id="scheduled-correction-confirmation" value={confirmation} onChange={e => setConfirmation(e.target.value)} disabled={busy} autoComplete="off" /></div>
            <label className="flex gap-2 text-sm"><input type="checkbox" checked={acknowledged} disabled={busy} onChange={e => setAcknowledged(e.target.checked)} />
              Confirmo la eliminación permanente del servicio indicado y sus registros operativos exclusivos.</label>
          </>}
        </>}
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
          <Button variant="destructive" disabled={busy || !preview || !!preview.blockers.length || !reason.trim() ||
            confirmation !== preview.confirmation || !acknowledged} onClick={() => void execute()}>Eliminar servicio</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
