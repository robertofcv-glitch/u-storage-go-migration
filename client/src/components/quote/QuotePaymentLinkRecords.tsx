import { useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PlatformSelect } from "@/components/ui/platform-select";
import { apiRequest } from "@/lib/queryClient";
import { recordedLinkExpired, type PaymentLinkRecord, type PaymentLinkRecordInput } from "@shared/quotePaymentLinkRecord";

export function QuotePaymentLinkRecords({ quoteId, lang, onUseLink }: {
  quoteId: string; lang: "es" | "en"; onUseLink?: (url: string) => void;
}) {
  const es = lang === "es", id = useId(), client = useQueryClient();
  const url = `/api/admin/quotes/${quoteId}/payment-link-records`;
  const initial = { provider: "toku", url: "", reference: "", linkCreatedOn: "", linkExpiresOn: "", state: "reference", notes: "" } as const;
  const [draft, setDraft] = useState<Omit<PaymentLinkRecordInput, "key">>(initial);
  const [notice, setNotice] = useState("");
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const records = useQuery<{ records: PaymentLinkRecord[]; canManage: boolean }>({
    queryKey: [url], queryFn: async () => (await apiRequest("GET", url)).json(), retry: false,
  });
  const save = useMutation({
    mutationFn: async () => {
      const payload = { ...draft, url: draft.url.trim(), linkCreatedOn: draft.linkCreatedOn || undefined,
        linkExpiresOn: draft.linkExpiresOn || undefined };
      const signature = JSON.stringify(payload);
      if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
      return (await apiRequest("POST", url, { ...payload, key: attempt.current!.key })).json();
    },
    onSuccess: async () => {
      setDraft(initial); attempt.current = null;
      setNotice(es ? "Referencia archivada. No se envió ni se creó ningún cobro." : "Reference archived. Nothing was sent and no charge was created.");
      await client.invalidateQueries({ queryKey: [url] });
    },
    onError: (error: Error) => setNotice(error.message),
  });
  const change = (patch: Partial<typeof draft>) => { setDraft(value => ({ ...value, ...patch })); setNotice(""); };
  return <details className="rounded-lg border p-3 text-sm" data-testid="quote-payment-link-records">
    <summary className="cursor-pointer font-semibold">{es ? "Archivo de enlaces de pago" : "Payment link archive"}</summary>
    <div className="mt-3 space-y-3">
      <p>{es
        ? "Conserva enlaces TOKU o de otro proveedor, anteriores o vencidos, aunque esta cotización nunca se envíe. Guardarlos no crea un cobro, no envía mensajes, no reactiva el enlace ni acredita pago o servicio realizado. Las fechas del enlace son referencias declaradas; el registro se guarda con la fecha actual."
        : "Keep older or expired TOKU or other provider links, even if this quotation is never sent. Saving does not create a charge, send messages, reactivate links or verify payment or service execution. Link dates are declared references; the record is saved with the current timestamp."}</p>
      {records.isLoading && <p role="status">{es ? "Cargando referencias…" : "Loading references…"}</p>}
      {records.isError && <div role="alert"><p>{es ? "No se pudieron cargar las referencias." : "Could not load references."}</p>
        <Button type="button" variant="outline" onClick={() => records.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div>}
      {(records.data?.records || []).map(record => <article key={record.id} className="space-y-1 rounded border p-3">
        <p className="font-medium">{record.provider === "toku" ? "TOKU" : es ? "Otro proveedor" : "Other provider"} · {recordedLinkExpired(record) ? es ? "Vencido · solo archivo" : "Expired · archive only" : es ? "Referencia no verificada" : "Unverified reference"}</p>
        <a className="break-all underline" href={record.url} target="_blank" rel="noopener noreferrer">{es ? "Consultar referencia" : "View reference"}</a>
        {record.reference && <p>{record.reference}</p>}
        {record.linkCreatedOn && <p>{es ? "Creación del enlace" : "Link created"}: {record.linkCreatedOn}</p>}
        {record.linkExpiresOn && <p>{es ? "Vencimiento declarado" : "Declared expiry"}: {record.linkExpiresOn}</p>}
        {record.notes && <p className="whitespace-pre-wrap">{record.notes}</p>}
        <p className="text-xs text-muted-foreground">{es ? "Registrado" : "Recorded"}: {new Date(record.recordedAt).toLocaleString()} · {record.actorName || "—"}</p>
        {records.data?.canManage && onUseLink && !recordedLinkExpired(record) && <Button type="button" variant="outline" onClick={() => {
          onUseLink(record.url); setNotice(es ? "Enlace copiado a la preparación. Verifica destinatario, importe, moneda y vigencia antes de preparar el envío." : "Link copied to preparation. Verify recipient, amount, currency and validity before preparing the send.");
        }}>{es ? "Usar en envío" : "Use for sending"}</Button>}
      </article>)}
      {records.data?.canManage && <fieldset disabled={save.isPending} className="space-y-2 border-t pt-3">
        <Label htmlFor={`${id}-provider`}>{es ? "Proveedor de referencia" : "Reference provider"}</Label>
        <PlatformSelect id={`${id}-provider`} value={draft.provider} onChange={e => change({ provider: e.target.value as "toku" | "other" })}>
          <option value="toku">TOKU</option><option value="other">{es ? "Otro proveedor" : "Other provider"}</option>
        </PlatformSelect>
        <Label htmlFor={`${id}-url`}>{es ? "Enlace existente" : "Existing link"}</Label>
        <Input id={`${id}-url`} type="url" value={draft.url} onChange={e => change({ url: e.target.value })} />
        <Label htmlFor={`${id}-reference`}>{es ? "Referencia externa (opcional)" : "External reference (optional)"}</Label>
        <Input id={`${id}-reference`} value={draft.reference || ""} onChange={e => change({ reference: e.target.value })} />
        <Label htmlFor={`${id}-created`}>{es ? "Creación del enlace (opcional)" : "Link creation date (optional)"}</Label>
        <Input id={`${id}-created`} type="date" value={draft.linkCreatedOn || ""} onChange={e => change({ linkCreatedOn: e.target.value })} />
        <Label htmlFor={`${id}-expires`}>{es ? "Vencimiento del enlace (opcional)" : "Link expiry date (optional)"}</Label>
        <Input id={`${id}-expires`} type="date" value={draft.linkExpiresOn || ""} onChange={e => change({ linkExpiresOn: e.target.value })} />
        <Label htmlFor={`${id}-state`}>{es ? "Estado de referencia" : "Reference status"}</Label>
        <PlatformSelect id={`${id}-state`} value={draft.state} onChange={e => change({ state: e.target.value as "reference" | "expired" })}>
          <option value="reference">{es ? "No verificado" : "Unverified"}</option><option value="expired">{es ? "Vencido · solo archivo" : "Expired · archive only"}</option>
        </PlatformSelect>
        <Label htmlFor={`${id}-notes`}>{es ? "Notas (opcional)" : "Notes (optional)"}</Label>
        <Textarea id={`${id}-notes`} value={draft.notes || ""} onChange={e => change({ notes: e.target.value })} />
        <Button type="button" disabled={!draft.url.trim() || save.isPending} onClick={() => { setNotice(""); save.mutate(); }}>
          {save.isPending ? es ? "Guardando…" : "Saving…" : es ? "Guardar referencia" : "Save reference"}</Button>
      </fieldset>}
      {notice && <p role={save.isError ? "alert" : "status"}>{notice}</p>}
    </div>
  </details>;
}
