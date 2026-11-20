import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { QuotePaymentReconciliation } from "./QuotePaymentReconciliation";
import { reopeningGuidance, type ReopenReadiness } from "@shared/quoteReopening";

async function request(path: string, body?: unknown) {
  const response = await fetch(path, { credentials: "include", cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  if (!response.ok) throw Object.assign(new Error("Reopening request failed"), { status: response.status });
  return response.json();
}

/** Readiness is advisory; the versioned command rechecks every safeguard under lock. */
export function QuoteReopeningDialog({ quoteId, lang, onClose, refresh, onOpenFinance }: {
  quoteId: string; lang: "es" | "en"; onClose: () => void; refresh: () => Promise<unknown>;
  onOpenFinance?: () => void;
}) {
  const es = lang === "es";
  const client = useQueryClient();
  const path = `/api/admin/quotes/${quoteId}`;
  const readiness = useQuery<ReopenReadiness>({
    queryKey: [`${path}/reopening-readiness`], queryFn: () => request(`${path}/reopening-readiness`),
    staleTime: 0, retry: false,
  });
  const [identity, setIdentity] = useState<{ version: number; offerRevisionId: string | null } | null>(null);
  const [stale, setStale] = useState(false);
  const [evidence, setEvidence] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const lock = useRef(false);
  const keys = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!identity && readiness.data && !readiness.isFetching && !readiness.isError)
      setIdentity({ version: readiness.data.version, offerRevisionId: readiness.data.offerRevisionId });
  }, [identity, readiness.data, readiness.isFetching, readiness.isError]);
  const changed = stale || !!identity && !!readiness.data &&
    (identity.version !== readiness.data.version || identity.offerRevisionId !== readiness.data.offerRevisionId);
  const failure = async (cause: unknown) => {
    const status = (cause as { status?: number }).status;
    setError(status === 401 || status === 403
      ? es ? "No tienes autorización. Revisa tu acceso antes de reintentar." : "Not authorized. Check your access before retrying."
      : status === 409
      ? es ? "La cotización o su evidencia cambió. Actualiza los requisitos antes de reintentar." : "The quote or its evidence changed. Refresh requirements before retrying."
      : es ? "No se pudo completar la acción. Verifica los requisitos y reintenta; si continúa, contacta soporte." : "The action could not be completed. Check requirements and retry; if it continues, contact support.");
    if (status === 409) setStale(true);
    await readiness.refetch();
  };
  const reconcile = useMutation({
    mutationFn: ({ offerId, text }: { offerId: string; text: string }) =>
      request(`${path}/final-offers/${offerId}/deactivate`, { evidence: text, expectedVersion: identity!.version }),
    onSuccess: async (_data, input) => {
      setError("");
      setEvidence(values => ({ ...values, [input.offerId]: "" }));
      await Promise.all([
        readiness.refetch(),
        client.invalidateQueries({ predicate: query => String(query.queryKey[0]).startsWith(path) &&
          query.queryKey[0] !== `${path}/reopening-readiness` }),
      ]);
    },
    onError: failure,
  });
  const reopen = useMutation({
    mutationFn: () => {
      if (!identity || changed || !readiness.data?.ready) throw new Error("Not ready");
      const signature = `${identity.version}:${identity.offerRevisionId}`;
      const key = keys.current[signature] || (keys.current[signature] = crypto.randomUUID());
      return request(`${path}/commercial`, { command: "reopen", expectedVersion: identity.version,
        expectedOfferRevisionId: identity.offerRevisionId,
        ...(identity.offerRevisionId ? { offerRevisionId: identity.offerRevisionId } : {}),
        key, reason: "Commercial follow-up: price or payment-link revision requested." });
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ predicate: query => String(query.queryKey[0]).startsWith(path) }),
        client.invalidateQueries({ queryKey: ["/api/admin/quotes"] }),
        refresh(),
      ]);
      onClose();
    },
    onError: failure,
  });
  const pending = reconcile.isPending || reopen.isPending;
  const blocked = pending || readiness.isFetching || readiness.isError || !identity || changed;
  const run = (action: () => void) => {
    if (lock.current || blocked) return;
    lock.current = true;
    setError("");
    action();
  };
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto" data-testid="reopening-dialog">
      <DialogHeader>
        <DialogTitle>{es ? "Volver a revisión" : "Return to review"}</DialogTitle>
        <DialogDescription>{es
          ? "La misma cotización volverá a En revisión. Conserva su número, ofertas anteriores, PDF e historial. Esta acción no envía mensajes."
          : "The same quote returns to review. Its number, previous offers, PDFs and history are preserved. This action sends no messages."}</DialogDescription>
      </DialogHeader>
      {readiness.isFetching && <p role="status">{es ? "Verificando requisitos…" : "Checking requirements…"}</p>}
      {readiness.isError && <p role="alert">{es ? "No se pudieron verificar los requisitos. Reintenta; no se puede autorizar el regreso con evidencia no disponible." : "Requirements could not be verified. Retry; unavailable evidence cannot authorize a return."}</p>}
      {!readiness.isError && readiness.data?.holds.map((hold, index) => <div key={`${hold.code}:${hold.offerId || index}`} className="space-y-2 rounded border border-amber-300 p-3 text-sm">
        {hold.version != null && <p className="font-semibold">{es ? "Oferta" : "Offer"} v{hold.version}</p>}
        <p>{reopeningGuidance(hold.code, lang)}</p>
        {hold.code === "external" && hold.canReconcile && hold.offerId && <QuotePaymentReconciliation
          lang={lang} idSuffix={hold.offerId} evidence={evidence[hold.offerId] || ""}
          onChange={text => setEvidence(values => ({ ...values, [hold.offerId!]: text }))}
          disabled={blocked} pending={pending}
          onSave={() => run(() => reconcile.mutate({ offerId: hold.offerId!, text: evidence[hold.offerId!].trim() },
            { onSettled: () => { lock.current = false; } }))} />}
      </div>)}
      {changed && <p role="alert">{es ? "La versión cambió. Actualiza los requisitos para revisar la cotización vigente." : "The version changed. Refresh requirements to review the current quote."}</p>}
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      {onOpenFinance && readiness.data?.holds.some(hold => ["managed", "delivery", "funds"].includes(hold.code)) &&
        <Button variant="outline" disabled={pending} onClick={() => { onClose(); onOpenFinance(); }}>
          {es ? "Ofertas y pagos" : "Offers & payments"}
        </Button>}
      <Button variant="outline" disabled={pending || readiness.isFetching} onClick={async () => {
        setError(""); setStale(false); setIdentity(null); await readiness.refetch();
      }}>{es ? "Actualizar requisitos" : "Refresh requirements"}</Button>
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={onClose}>{es ? "Cancelar" : "Cancel"}</Button>
        <Button disabled={blocked || !readiness.data?.ready} onClick={() => run(() => reopen.mutate(undefined,
          { onSettled: () => { lock.current = false; } }))}>
          {reopen.isPending ? es ? "Guardando…" : "Saving…" : es ? "Confirmar regreso" : "Confirm return"}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
